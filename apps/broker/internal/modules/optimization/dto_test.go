package optimization

import (
	"math"
	"testing"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

func TestCountWaypoints(t *testing.T) {
	here := shared.Point{Latitude: 1, Longitude: 1}
	there := shared.Point{Latitude: 2, Longitude: 2}

	tests := []struct {
		name      string
		shipments []shared.Shipment
		want      int64
	}{
		{"no shipments", nil, 0},
		{
			"a shipment with distinct pickup and delivery is two stops",
			[]shared.Shipment{{ID: "a", Pickup: here, Delivery: there}},
			2,
		},
		{
			"a shipment collected and delivered in place is one stop",
			[]shared.Shipment{{ID: "a", Pickup: here, Delivery: here}},
			1,
		},
		{
			"mixed",
			[]shared.Shipment{
				{ID: "a", Pickup: here, Delivery: there},
				{ID: "b", Pickup: there, Delivery: there},
			},
			3,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := countWaypoints(shared.OptimizationRequestInput{Shipments: tt.shipments})
			if got != tt.want {
				t.Errorf("expected %d, got %d", tt.want, got)
			}
		})
	}
}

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
