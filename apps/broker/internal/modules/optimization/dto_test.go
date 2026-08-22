package optimization

import (
	"math"
	"testing"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

func TestRequestWeightsFallBackToTheDefaults(t *testing.T) {
	defaults := engine.Weights{Price: 0.5, Latency: 0.3, NetworkHops: 0.2}

	t.Run("absent", func(t *testing.T) {
		got := OptimizeSyncRequest{}.weights(defaults)
		if got != defaults {
			t.Errorf("expected the defaults, got %+v", got)
		}
	})

	t.Run("supplied", func(t *testing.T) {
		req := OptimizeSyncRequest{
			Weights: &WeightsPayload{Price: 0.1, Latency: 0.8, NetworkHops: 0.1},
		}

		got := req.weights(defaults)
		if math.Abs(got.Latency-0.8) > 1e-9 {
			t.Errorf("expected the supplied latency weight, got %v", got.Latency)
		}
		if math.Abs(got.Price-0.1) > 1e-9 {
			t.Errorf("expected the supplied price weight, got %v", got.Price)
		}
	})
}
