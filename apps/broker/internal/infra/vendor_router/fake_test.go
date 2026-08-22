package vendorrouter

import (
	"context"
	"math"
	"testing"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
)

func twoShipmentInput() shared.OptimizationRequestInput {
	return shared.OptimizationRequestInput{
		Shipments: []shared.Shipment{
			{
				ID:       "s1",
				Pickup:   shared.Point{Latitude: -23.55, Longitude: -46.63},
				Delivery: shared.Point{Latitude: -23.56, Longitude: -46.65},
			},
			{
				ID:       "s2",
				Pickup:   shared.Point{Latitude: -23.57, Longitude: -46.64},
				Delivery: shared.Point{Latitude: -23.58, Longitude: -46.66},
			},
		},
		Vehicles: []shared.Vehicle{
			{ID: "v1", Start: shared.Point{Latitude: -23.54, Longitude: -46.62}},
		},
	}
}

func TestFakeRouteOptimizerReturnsExactlyOneRoute(t *testing.T) {
	got, err := NewFakeRouteOptimizer().OptimizeSync(context.Background(), twoShipmentInput())
	if err != nil {
		t.Fatalf("expected a route, got %v", err)
	}
	if len(got) != 1 {
		t.Fatalf("expected exactly 1 route, got %d", len(got))
	}
	if got[0].VehicleID != "v1" {
		t.Errorf("expected vehicle \"v1\", got %q", got[0].VehicleID)
	}
}

// Pins the make+append bug: zero-value stops used to be visited as if they
// were real, producing phantom steps at (0, 0).
func TestFakeRouteOptimizerEmitsNoPhantomSteps(t *testing.T) {
	got, err := NewFakeRouteOptimizer().OptimizeSync(context.Background(), twoShipmentInput())
	if err != nil {
		t.Fatalf("expected a route, got %v", err)
	}

	steps := got[0].Steps
	if len(steps) != 4 { // 2 shipments × (pickup + delivery)
		t.Fatalf("expected 4 steps, got %d", len(steps))
	}
	for i, step := range steps {
		if step.ShipmentID == "" {
			t.Errorf("step %d has an empty shipment ID — phantom stop", i)
		}
		if step.Location.Latitude == 0 && step.Location.Longitude == 0 {
			t.Errorf("step %d sits at (0, 0) — phantom stop", i)
		}
	}
}

func TestFakeRouteOptimizerVisitsPickupBeforeDelivery(t *testing.T) {
	got, err := NewFakeRouteOptimizer().OptimizeSync(context.Background(), twoShipmentInput())
	if err != nil {
		t.Fatalf("expected a route, got %v", err)
	}

	seenPickup := make(map[string]bool)
	for _, step := range got[0].Steps {
		if step.Kind == shared.Delivery && !seenPickup[step.ShipmentID] {
			t.Errorf("delivered %s before picking it up", step.ShipmentID)
		}
		if step.Kind == shared.Pickup {
			seenPickup[step.ShipmentID] = true
		}
	}
}

func TestFakeRouteOptimizerRejectsMissingVehicles(t *testing.T) {
	input := twoShipmentInput()
	input.Vehicles = nil

	if _, err := NewFakeRouteOptimizer().OptimizeSync(context.Background(), input); err == nil {
		t.Error("expected an error when no vehicle is provided")
	}
}

func TestHaversineDistance(t *testing.T) {
	// São Paulo → Rio de Janeiro is roughly 360 km.
	got := haversineDistance(-23.55, -46.63, -22.91, -43.17)
	if math.Abs(got-360) > 20 {
		t.Errorf("expected roughly 360 km, got %v", got)
	}

	if same := haversineDistance(-23.55, -46.63, -23.55, -46.63); same != 0 {
		t.Errorf("expected 0 for identical points, got %v", same)
	}
}
