// Package policy makes the selection strategy swappable, so the broker can be
// compared against baselines over the same pool and the same workload.
//
// Every policy resolves through the production engine (AD-043) — including the
// baselines. A fixed-provider baseline is the engine over a pool of ONE
// vendor: it serves the request when that vendor survives narrowing and
// reports nothing when it does not. That reuses the real narrowing, which is
// unexported, instead of reimplementing it, and it is what makes the
// comparison between broker and baseline honest rather than approximate.
package policy

import (
	"context"
	"math/rand/v2"
	"sort"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/snapshot"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/customerrors"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

// Decision is one policy's answer for one request.
//
// Served is the measured quantity: it is true only when a vendor actually came
// back. A policy that found nobody is a legitimate outcome to count, which is
// why the error travels alongside the trace instead of aborting the run.
type Decision struct {
	Trace    *engine.SelectionTrace
	Err      error
	VendorID string
	Served   bool
}

type Policy interface {
	Name() string
	Decide(ctx context.Context, input engine.SelectVendorInput) Decision
}

// IsNoVendorAvailable reports whether the selection simply found nobody, as
// opposed to failing.
//
// The distinction decides whether a run continues: "every vendor was filtered
// out" is the result the coverage experiment exists to measure, while invalid
// weights mean the experiment itself is misconfigured and must stop.
func IsNoVendorAvailable(err error) bool {
	return customerrors.IsCode(err, customerrors.ErrCodeNotFound)
}

// staticSource serves a fixed set of already-decoded configs. The configs came
// out of the production decoder in snapshot.Load; narrowing them to a subset
// is not a second decoding path.
type staticSource struct {
	vendors []*engine.VendorConfig
}

func (s staticSource) FetchVendorConfigs(context.Context) ([]*engine.VendorConfig, error) {
	return s.vendors, nil
}

// Engines holds the engine each policy needs: one over the whole pool, and one
// per vendor for the baselines.
type Engines struct {
	Full     *engine.Engine
	ByVendor map[string]*engine.Engine
	VendorID []string
}

// NewEngines builds and seeds every engine a run needs.
//
// Seeding happens after Initialize on purpose: ObserveLatency returns early
// for a vendor with no runtime entry, and Refresh is what creates those
// entries, so seeding first would be discarded in silence.
func NewEngines(ctx context.Context, snap *snapshot.Snapshot) (*Engines, error) {
	build := func(vendors []*engine.VendorConfig) (*engine.Engine, error) {
		selector := engine.NewEngine(staticSource{vendors: vendors}, nil)
		if err := selector.Initialize(ctx); err != nil {
			return nil, err
		}
		snap.Seed(selector)
		return selector, nil
	}

	full, err := build(snap.Vendors())
	if err != nil {
		return nil, err
	}

	byVendor := make(map[string]*engine.Engine, len(snap.Vendors()))
	for _, vendor := range snap.Vendors() {
		single, err := build([]*engine.VendorConfig{vendor})
		if err != nil {
			return nil, err
		}
		byVendor[vendor.ID] = single
	}

	// Sorted, because Go randomizes map iteration and the random policy draws
	// from this slice: an unsorted order would make the same seed pick
	// different vendors on different runs.
	ids := make([]string, 0, len(byVendor))
	for id := range byVendor {
		ids = append(ids, id)
	}
	sort.Strings(ids)

	return &Engines{Full: full, ByVendor: byVendor, VendorID: ids}, nil
}

// decide is the one call every policy shares — broker and baselines alike.
func decide(ctx context.Context, selector *engine.Engine, input engine.SelectVendorInput) Decision {
	vendor, trace, err := selector.SelectMostSuitableVendor(ctx, input)

	decision := Decision{Trace: trace, Err: err}
	if vendor != nil {
		decision.VendorID = vendor.ID
		decision.Served = err == nil
	}

	return decision
}

type brokerPolicy struct {
	selector *engine.Engine
}

func NewBroker(selector *engine.Engine) Policy { return brokerPolicy{selector: selector} }

func (p brokerPolicy) Name() string { return "broker" }

func (p brokerPolicy) Decide(ctx context.Context, input engine.SelectVendorInput) Decision {
	return decide(ctx, p.selector, input)
}

type fixedPolicy struct {
	selector *engine.Engine
	vendorID string
}

// NewFixed is the "always this provider" baseline: the engine over a pool
// holding only that vendor.
func NewFixed(vendorID string, selector *engine.Engine) Policy {
	return fixedPolicy{vendorID: vendorID, selector: selector}
}

func (p fixedPolicy) Name() string { return "fixed:" + p.vendorID }

func (p fixedPolicy) Decide(ctx context.Context, input engine.SelectVendorInput) Decision {
	return decide(ctx, p.selector, input)
}

type randomPolicy struct {
	engines *Engines
	rng     *rand.Rand
}

// NewRandom is the control baseline: it draws a vendor and then asks whether
// that vendor can serve the request. It exists to show that any gain the
// broker shows comes from the DECISION and not merely from the pool having
// more than one vendor in it.
//
// It draws from its own seed, never the workload's, so changing the workload
// cannot change which vendors get drawn.
func NewRandom(engines *Engines, seed int64) Policy {
	return &randomPolicy{engines: engines, rng: rand.New(rand.NewPCG(uint64(seed), 0))}
}

func (p *randomPolicy) Name() string { return "random" }

func (p *randomPolicy) Decide(ctx context.Context, input engine.SelectVendorInput) Decision {
	vendorID := p.engines.VendorID[p.rng.IntN(len(p.engines.VendorID))]
	return decide(ctx, p.engines.ByVendor[vendorID], input)
}
