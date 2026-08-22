package engine

import (
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/concurrency"
)

type Engine struct {
	vendors *concurrency.SafeMap[string, *VendorConfig]
}

func NewEngine() *Engine {
	return &Engine{
		vendors: concurrency.NewSafeMap[string, *VendorConfig](),
	}
}

func (e *Engine) Initialize() {}

func (e *Engine) SelectMostSuitableVendor() {
}

func (e *Engine) fetchAvailableVendors() []*VendorConfig {
	// Here, we will get the data from a Redis store and
	// build the Vendors SafeMap

	return []*VendorConfig{}
}

// TODO: Features? I don't think they will make the cut in time
// func narrowDownByAvailableFeatures() {}

func (e *Engine) calculateVendorGeneralScores() {
	// Here, we run calculateVendorLatencyScores, calculateVendorPriceScores and calculateVendorNetworkHopScores
}

func (e *Engine) calculateVendorPriceScores() {}

func (e *Engine) calculateVendorLatencyScores() {}

func (e *Engine) calculateVendorNetworkHopScores() {}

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

func (e *Engine) routeOperationToFinalVendor() {}

func (e *Engine) checkIfVendorIsRateLimited() {}

func (e *Engine) queueOperation() {}

func (e *Engine) dispatchVendorPoolObserverWorker() {}

func (e *Engine) dispatchAsyncOperationObserverWorker() {}

func (e *Engine) dispatchVendorNetworkMetricsObserverWorker() {}

func (e *Engine) Destroy() {}
