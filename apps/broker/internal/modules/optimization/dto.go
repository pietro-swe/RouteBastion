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
	shared.RouteRequestInput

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
