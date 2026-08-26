package engine

import (
	"context"
	"sync/atomic"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/concurrency"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/customerrors"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	oteltrace "go.opentelemetry.io/otel/trace"
)

const engineTracerName = "github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"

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
	tracer oteltrace.Tracer

	// configs holds ONE immutable generation of the administered catalogue.
	// A refresh builds the next generation off to the side and publishes it
	// with a single Store, so no reader ever observes a half-applied
	// catalogue, and a selection that has loaded the pointer keeps working
	// against the generation it took. The map behind the pointer is never
	// written to after the Store.
	configs atomic.Pointer[map[string]*VendorConfig]

	// runtimes stays a by-value SafeMap with copy-on-write: it is telemetry
	// this broker observed, it survives every config generation, and it is
	// written far more often than the catalogue is (AD-013).
	runtimes *concurrency.SafeMap[string, VendorRuntime]
}

// NewEngine accepts a nil tracer: it falls back to the global provider,
// which is a no-op until one is registered. Tests that do not care about
// spans pass nil and pay nothing.
func NewEngine(source VendorConfigSource, tracer oteltrace.Tracer) *Engine {
	if tracer == nil {
		tracer = otel.Tracer(engineTracerName)
	}

	engine := &Engine{
		source:   source,
		tracer:   tracer,
		runtimes: concurrency.NewSafeMap[string, VendorRuntime](),
	}

	// An empty first generation, so every reader can load the pointer without
	// a nil check even before the first refresh.
	empty := map[string]*VendorConfig{}
	engine.configs.Store(&empty)

	return engine
}

// Initialize is the boot-time name for Refresh. There is deliberately only
// one code path: a separate boot path is a path free to drift from the one
// that runs for the rest of the process's life.
func (e *Engine) Initialize(ctx context.Context) error {
	return e.Refresh(ctx)
}

// Refresh replaces the vendor pool with the catalogue the source currently
// serves.
//
// The next generation is built off to the side and published with a single
// Store, so the replacement is wholesale and atomic: a vendor the catalogue
// no longer lists stops being a candidate immediately, and no reader can
// observe a pool that is half old and half new.
//
// The observed runtimes are deliberately left alone. Config is administered
// and replaced; telemetry is observed and preserved (AD-013). A runtime
// orphaned by a deleted vendor is not pruned either — snapshotCandidates
// iterates the generation, so it is unreachable the moment its config is
// gone, and it becomes useful again for free if the provider is
// re-registered under the same id.
//
// On failure the previous generation is left in place: a cache blip must not
// empty the pool.
func (e *Engine) Refresh(ctx context.Context) error {
	configs, err := e.source.FetchVendorConfigs(ctx)
	if err != nil {
		return customerrors.NewInfrastructureError(
			customerrors.ErrCodeDatabaseFailure,
			"could not load the vendor catalogue",
			err,
		)
	}

	generation := make(map[string]*VendorConfig, len(configs))
	for _, config := range configs {
		generation[config.ID] = config

		// Seeded BEFORE the swap, and for every generation: ObserveLatency
		// returns early when the runtime key is missing, so a vendor this
		// refresh introduces would otherwise discard every latency sample it
		// ever produced — silently, and forever. Vendors start with no
		// telemetry, which the scoring pass treats as a neutral score rather
		// than as a zero.
		if _, exists := e.runtimes.Get(config.ID); !exists {
			e.runtimes.Set(config.ID, VendorRuntime{})
		}
	}

	e.configs.Store(&generation)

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

// VendorConfig returns the administered config for a vendor ID. The
// dispatcher uses it to walk the ranking in a SelectionTrace, which carries
// vendor IDs but deliberately not dispatch concerns.
func (e *Engine) VendorConfig(id string) (*VendorConfig, bool) {
	config, exists := (*e.configs.Load())[id]
	return config, exists
}

// snapshotCandidates builds this request's private working set: the shared
// config pointer plus a COPY of the runtime telemetry.
//
// The generation is loaded ONCE. A refresh landing mid-selection publishes a
// different pointer, which this selection never sees — it finishes against
// the catalogue it started on.
func (e *Engine) snapshotCandidates() []candidate {
	configs := *e.configs.Load()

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
//
// The returned SelectionTrace is never nil, including on failure: a request
// that ends with no vendor is exactly when the funnel needs explaining.
func (e *Engine) SelectMostSuitableVendor(
	ctx context.Context,
	input SelectVendorInput,
) (*VendorConfig, *SelectionTrace, error) {
	ctx, span := e.tracer.Start(ctx, "engine.SelectMostSuitableVendor")
	defer span.End()

	trace := &SelectionTrace{Weights: input.Weights}

	fail := func(err error) (*VendorConfig, *SelectionTrace, error) {
		span.RecordError(err)
		span.SetStatus(codes.Error, err.Error())
		return nil, trace, err
	}

	if err := input.Weights.Validate(); err != nil {
		return fail(err)
	}

	candidates := e.snapshotCandidates()
	trace.PoolSize = len(candidates)
	span.SetAttributes(attribute.Int("engine.pool_size", len(candidates)))

	if len(candidates) == 0 {
		return fail(newNoVendorAvailableError("the vendor pool is empty"))
	}

	narrow := func(name FilterName, before []candidate, after []candidate) []candidate {
		trace.recordFilter(name, before, after)

		step := trace.Filters[len(trace.Filters)-1]
		span.AddEvent("engine.filter", oteltrace.WithAttributes(
			attribute.String("filter", string(name)),
			attribute.Int("before", step.Before),
			attribute.Int("after", step.After),
			attribute.StringSlice("eliminated", step.Eliminated),
		))

		return after
	}

	candidates = narrow(FilterOnlineStatus, candidates,
		narrowDownByOnlineStatus(candidates))
	candidates = narrow(FilterTextualAddressSupport, candidates,
		narrowDownByTextualAddressSupport(candidates, input.RequiresTextualAddress))
	candidates = narrow(FilterWaypointsNumber, candidates,
		narrowDownByWaypointsNumber(candidates, input.WaypointsCount))
	candidates = narrow(FilterSecurityCertificates, candidates,
		narrowDownBySecurityCertificates(candidates, input.RequiredCertificates))
	candidates = narrow(FilterSLA, candidates,
		narrowDownBySLA(candidates, input.MinimumSLA))

	span.SetAttributes(attribute.Int("engine.candidates_after_narrowing", len(candidates)))

	if len(candidates) == 0 {
		return fail(newNoVendorAvailableError("every vendor was filtered out"))
	}

	candidates = applyEffectivePrices(candidates, input.WaypointsCount)
	candidates = calculateVendorGeneralScores(candidates, input.Weights)
	trace.recordScores(candidates)

	winner := selectHighestScore(candidates)
	trace.WinnerID = winner.config.ID

	span.SetAttributes(
		attribute.String("engine.winner.vendor_id", winner.config.ID),
		attribute.Float64("engine.winner.score", winner.score),
	)

	return winner.config, trace, nil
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
