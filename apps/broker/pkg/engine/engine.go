package engine

import (
	"context"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/concurrency"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/customerrors"
)

// VendorConfigSource supplies the administered vendor catalogue. The
// production implementation reads the pool published by the Admin API into
// Redis; tests supply a fake.
type VendorConfigSource interface {
	FetchVendorConfigs(ctx context.Context) ([]*VendorConfig, error)
}

// Engine holds the vendor pool split by data ownership:
//
//   - configs are administered elsewhere and replaced wholesale on refresh.
//     The values are immutable; the engine shares the pointers freely.
//   - runtimes are observed by this broker's own workers and MUST survive a
//     config refresh. They are stored by value, so Get returns a copy and
//     writers use copy-on-write.
//
// Neither map is ever narrowed or scored in place — a selection works on a
// private slice of candidates.
type Engine struct {
	source VendorConfigSource

	configs  *concurrency.SafeMap[string, *VendorConfig]
	runtimes *concurrency.SafeMap[string, VendorRuntime]
}

func NewEngine(source VendorConfigSource) *Engine {
	return &Engine{
		source:   source,
		configs:  concurrency.NewSafeMap[string, *VendorConfig](),
		runtimes: concurrency.NewSafeMap[string, VendorRuntime](),
	}
}

// Initialize loads the vendor catalogue and seeds an empty runtime for each
// vendor. Vendors start with no telemetry, which the scoring pass treats as
// a neutral score rather than as a zero.
func (e *Engine) Initialize(ctx context.Context) error {
	configs, err := e.source.FetchVendorConfigs(ctx)
	if err != nil {
		return customerrors.NewInfrastructureError(
			customerrors.ErrCodeDatabaseFailure,
			"could not load the vendor catalogue",
			err,
		)
	}

	for _, config := range configs {
		e.configs.Set(config.ID, config)
		if _, exists := e.runtimes.Get(config.ID); !exists {
			e.runtimes.Set(config.ID, VendorRuntime{})
		}
	}

	return nil
}

// ObserveLatency records a latency sample for a vendor. Copy-on-write: the
// runtime is fetched by value, updated on the copy, then stored back — no
// reader can ever observe a half-written struct.
func (e *Engine) ObserveLatency(vendorID string, sampleMs float64) {
	runtime, exists := e.runtimes.Get(vendorID)
	if !exists {
		return
	}
	runtime.LatencyMs.Observe(sampleMs)
	e.runtimes.Set(vendorID, runtime)
}

func (e *Engine) ObserveNetworkHops(vendorID string, sample float64) {
	runtime, exists := e.runtimes.Get(vendorID)
	if !exists {
		return
	}
	runtime.NetworkHops.Observe(sample)
	e.runtimes.Set(vendorID, runtime)
}

func (e *Engine) SetOfflineStatus(vendorID string, isOffline bool) {
	runtime, exists := e.runtimes.Get(vendorID)
	if !exists {
		return
	}
	runtime.IsOffline = isOffline
	e.runtimes.Set(vendorID, runtime)
}

// snapshotCandidates builds this request's private working set: the shared
// config pointer plus a COPY of the runtime telemetry.
func (e *Engine) snapshotCandidates() []candidate {
	configs := e.configs.Values()

	candidates := make([]candidate, 0, len(configs))
	for _, config := range configs {
		runtime, _ := e.runtimes.Get(config.ID)
		candidates = append(candidates, candidate{config: config, runtime: runtime})
	}
	return candidates
}

// SelectMostSuitableVendor runs the full pipeline: snapshot, narrow down by
// the request's hard constraints, score the survivors with the weighted sum
// model, and return the highest scorer.
func (e *Engine) SelectMostSuitableVendor(
	ctx context.Context,
	input SelectVendorInput,
) (*VendorConfig, error) {
	if err := input.Weights.Validate(); err != nil {
		return nil, err
	}

	candidates := e.snapshotCandidates()
	if len(candidates) == 0 {
		return nil, newNoVendorAvailableError("the vendor pool is empty")
	}

	candidates = narrowDownByOnlineStatus(candidates)
	candidates = narrowDownByTextualAddressSupport(candidates, input.RequiresTextualAddress)
	candidates = narrowDownByWaypointsNumber(candidates, input.WaypointsCount)
	candidates = narrowDownBySecurityCertificates(candidates, input.RequiredCertificates)
	candidates = narrowDownBySLA(candidates, input.MinimumSLA)

	if len(candidates) == 0 {
		return nil, newNoVendorAvailableError("every vendor was filtered out")
	}

	candidates = applyEffectivePrices(candidates, input.WaypointsCount)
	candidates = calculateVendorGeneralScores(candidates, input.Weights)

	return selectHighestScore(candidates).config, nil
}

// selectHighestScore returns the best-scoring candidate. Ties are broken by
// the lowest vendor ID: map iteration order in Go is randomized, so without
// a deterministic tie-break the same request could route differently on
// every call.
func selectHighestScore(candidates []candidate) candidate {
	best := candidates[0]

	for _, current := range candidates[1:] {
		if current.score > best.score {
			best = current
			continue
		}
		if current.score == best.score && current.config.ID < best.config.ID {
			best = current
		}
	}

	return best
}

// normalizationEpsilon guards the min-max denominator. Exact equality is
// not enough: a denormal spread would still produce +Inf.
const normalizationEpsilon = 1e-9

/*
 * The less the better.
 * Used for values that are a cost in the equation (latency, price, hops...).
 *
 * When every candidate ties on this criterion — which includes the very
 * common case of a single survivor after narrowing — the criterion cannot
 * discriminate, so everyone scores 1 and it becomes a constant offset.
 */
func normalizeCost(value, min, max float64) float64 {
	spread := max - min
	if spread < normalizationEpsilon {
		return 1
	}
	return (max - value) / spread
}

/*
 * The more the better.
 * Used for values that are a benefit in the equation (throughput, SLA...).
 */
func normalizeBenefit(value, min, max float64) float64 {
	spread := max - min
	if spread < normalizationEpsilon {
		return 1
	}
	return (value - min) / spread
}
