package engine

import "math"

// weightSumTolerance absorbs float representation drift (e.g. three
// weights of 1/3 each) without accepting weights that genuinely miss 1.
const weightSumTolerance = 1e-6

// Weights are the per-criterion coefficients of the weighted sum model.
// They must be non-negative and add up to 1 so the final score stays in
// [0, 1] and remains comparable across requests.
type Weights struct {
	Price       float64
	Latency     float64
	NetworkHops float64
}

func (w Weights) Validate() error {
	for _, weight := range []float64{w.Price, w.Latency, w.NetworkHops} {
		if weight < 0 {
			return newInvalidWeightsError("weights must not be negative")
		}
	}

	sum := w.Price + w.Latency + w.NetworkHops
	if math.Abs(sum-1) > weightSumTolerance {
		return newInvalidWeightsError("weights must sum to 1")
	}
	return nil
}

// SelectVendorInput carries every per-request criterion the engine needs.
// Nothing here is engine state — it is scoped to a single selection.
type SelectVendorInput struct {
	RequiredCertificates   []SecurityCertificate
	Weights                Weights
	WaypointsCount         int64
	MinimumSLA             float64
	RequiresTextualAddress bool
}
