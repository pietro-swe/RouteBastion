package optimization

import (
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

// WeightsPayload lets a caller steer the decision for one request. Left out,
// the broker's defaults apply. The values are validated as a whole by
// engine.Weights.Validate (non-negative, summing to 1).
type WeightsPayload struct {
	Price       float64 `json:"price"`
	Latency     float64 `json:"latency"`
	NetworkHops float64 `json:"networkHops"`
}

// OptimizeSyncRequest is the wire shape of a synchronous optimization.
//
// It embeds the vendor-facing input rather than redefining it, so the JSON
// stays flat, and adds the fields that are the broker's business and no
// provider's: how to weigh the decision and which hard constraints the
// caller requires.
type OptimizeSyncRequest struct {
	shared.OptimizationRequestInput

	Weights *WeightsPayload `json:"weights"`

	RequiresTextualAddress bool    `json:"requiresTextualAddress"`
	MinimumSLA             float64 `json:"minimumSLA"`
}

func (r OptimizeSyncRequest) weights(defaults engine.Weights) engine.Weights {
	if r.Weights == nil {
		return defaults
	}

	return engine.Weights{
		Price:       r.Weights.Price,
		Latency:     r.Weights.Latency,
		NetworkHops: r.Weights.NetworkHops,
	}
}

// countWaypoints reports how many stops the operation actually implies.
//
// A shipment collected and delivered at the same point is ONE stop, not two
// — counting it twice would filter out providers perfectly able to serve the
// request. This number is what the engine checks against each vendor's
// declared waypoint limits.
func countWaypoints(input shared.OptimizationRequestInput) int64 {
	var stops int64

	for _, shipment := range input.Shipments {
		stops++
		if shipment.Pickup != shipment.Delivery {
			stops++
		}
	}

	return stops
}
