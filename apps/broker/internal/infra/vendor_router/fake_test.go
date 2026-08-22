package vendorrouter

import (
	"context"
	"math"
	"testing"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
)

func ptr[T any](v T) *T { return &v }

func coord(id string, lat, lng float64) shared.Waypoint {
	return shared.Waypoint{ID: id, Latitude: ptr(lat), Longitude: ptr(lng)}
}

func address(id, a string) shared.Waypoint {
	return shared.Waypoint{ID: id, Address: ptr(a)}
}

// A route out of São Paulo with two stops and an explicit end.
func twoStopRoute() shared.RouteRequestInput {
	end := coord("end", -23.60, -46.70)

	return shared.RouteRequestInput{
		Start: coord("start", -23.54, -46.62),
		Intermediaries: []shared.Waypoint{
			coord("far", -23.58, -46.66),
			coord("near", -23.55, -46.63),
		},
		End: &end,
	}
}

func TestFakeRouteOptimizerOpensAtStartAndClosesAtTheDestination(t *testing.T) {
	got, err := NewFakeRouteOptimizer().OptimizeSync(context.Background(), twoStopRoute())
	if err != nil {
		t.Fatalf("expected a route, got %v", err)
	}

	if len(got.Stops) != 4 { // start + 2 intermediaries + end
		t.Fatalf("expected 4 stops, got %d", len(got.Stops))
	}
	if got.Stops[0].Waypoint.ID != "start" {
		t.Errorf("expected the route to open at the start, got %q", got.Stops[0].Waypoint.ID)
	}
	if got.Stops[3].Waypoint.ID != "end" {
		t.Errorf("expected the route to close at the end, got %q", got.Stops[3].Waypoint.ID)
	}

	for i, stop := range got.Stops {
		if stop.Position != i {
			t.Errorf("stop %d reports position %d", i, stop.Position)
		}
	}
	if got.TotalDistanceInKilometers <= 0 {
		t.Errorf("expected a positive distance, got %v", got.TotalDistanceInKilometers)
	}
}

// Nearest-neighbour: the closer stop is visited first even though it was
// sent second.
func TestFakeRouteOptimizerVisitsTheNearestStopFirst(t *testing.T) {
	got, err := NewFakeRouteOptimizer().OptimizeSync(context.Background(), twoStopRoute())
	if err != nil {
		t.Fatalf("expected a route, got %v", err)
	}

	if got.Stops[1].Waypoint.ID != "near" {
		t.Errorf("expected \"near\" to be visited first, got %q", got.Stops[1].Waypoint.ID)
	}
	if got.Stops[2].Waypoint.ID != "far" {
		t.Errorf("expected \"far\" to be visited second, got %q", got.Stops[2].Waypoint.ID)
	}
}

func TestFakeRouteOptimizerReturnsToTheStartWithNoEnd(t *testing.T) {
	input := twoStopRoute()
	input.End = nil

	got, err := NewFakeRouteOptimizer().OptimizeSync(context.Background(), input)
	if err != nil {
		t.Fatalf("expected a route, got %v", err)
	}

	last := got.Stops[len(got.Stops)-1].Waypoint
	if last.ID != "start" {
		t.Errorf("expected the route to return to the start, got %q", last.ID)
	}
}

func TestFakeRouteOptimizerRefusesWhatItCannotServe(t *testing.T) {
	withAddress := twoStopRoute()
	withAddress.Intermediaries[0] = address("a", "Av. Paulista, 1000")

	noIntermediaries := twoStopRoute()
	noIntermediaries.Intermediaries = nil

	tests := []struct {
		name  string
		input shared.RouteRequestInput
	}{
		{"a textual address", withAddress},
		{"no intermediaries", noIntermediaries},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := NewFakeRouteOptimizer().OptimizeSync(context.Background(), tt.input)
			if err == nil {
				t.Fatal("expected the operation to be refused")
			}
			if !IsUnsupportedOperation(err) {
				t.Errorf("expected an unsupported-operation error, got %v", err)
			}
		})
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
