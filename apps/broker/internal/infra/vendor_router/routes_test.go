package vendorrouter

import (
	"math"
	"testing"

	routingpb "cloud.google.com/go/maps/routing/apiv2/routingpb"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
)

// singleStopInput is what the Routes API can actually serve: one vehicle,
// and shipments whose pickup and delivery are the same place.
func singleStopInput() shared.OptimizationRequestInput {
	stopA := shared.Point{Latitude: -23.55, Longitude: -46.63}
	stopB := shared.Point{Latitude: -23.57, Longitude: -46.64}

	return shared.OptimizationRequestInput{
		Shipments: []shared.Shipment{
			{ID: "a", Pickup: stopA, Delivery: stopA},
			{ID: "b", Pickup: stopB, Delivery: stopB},
		},
		Vehicles: []shared.Vehicle{
			{ID: "v1", Start: shared.Point{Latitude: -23.54, Longitude: -46.62}},
		},
	}
}

func TestBuildComputeRoutesRequestHappyPath(t *testing.T) {
	input := singleStopInput()

	req, err := buildComputeRoutesRequest(input)
	if err != nil {
		t.Fatalf("expected a request, got %v", err)
	}

	if !req.OptimizeWaypointOrder {
		t.Error("expected waypoint optimization to be requested")
	}
	if len(req.Intermediates) != 2 {
		t.Fatalf("expected 2 intermediates, got %d", len(req.Intermediates))
	}

	origin := req.Origin.GetLocation().GetLatLng()
	if origin.Latitude != input.Vehicles[0].Start.Latitude {
		t.Errorf("expected origin at the vehicle start, got %v", origin.Latitude)
	}

	// With no explicit end, the vehicle returns to where it started.
	destination := req.Destination.GetLocation().GetLatLng()
	if destination.Latitude != input.Vehicles[0].Start.Latitude {
		t.Errorf("expected a round trip back to the start, got %v", destination.Latitude)
	}
}

func TestBuildComputeRoutesRequestUsesVehicleEndWhenPresent(t *testing.T) {
	input := singleStopInput()
	end := shared.Point{Latitude: -23.60, Longitude: -46.70}
	input.Vehicles[0].End = &end

	req, err := buildComputeRoutesRequest(input)
	if err != nil {
		t.Fatalf("expected a request, got %v", err)
	}

	if got := req.Destination.GetLocation().GetLatLng().Latitude; got != end.Latitude {
		t.Errorf("expected destination at the vehicle end, got %v", got)
	}
}

func TestBuildComputeRoutesRequestRejectsWhatItCannotServe(t *testing.T) {
	manyStops := func() shared.OptimizationRequestInput {
		input := singleStopInput()
		input.Shipments = nil
		for i := range routesMaxIntermediates + 1 {
			point := shared.Point{Latitude: float64(i), Longitude: float64(i)}
			input.Shipments = append(input.Shipments, shared.Shipment{
				ID: string(rune('a' + i%26)), Pickup: point, Delivery: point,
			})
		}
		return input
	}

	twoVehicles := func() shared.OptimizationRequestInput {
		input := singleStopInput()
		input.Vehicles = append(input.Vehicles, shared.Vehicle{
			ID:    "v2",
			Start: shared.Point{Latitude: -23.50, Longitude: -46.60},
		})
		return input
	}

	distinctPickupAndDelivery := func() shared.OptimizationRequestInput {
		input := singleStopInput()
		input.Shipments[0].Delivery = shared.Point{Latitude: -23.99, Longitude: -46.99}
		return input
	}

	noShipments := func() shared.OptimizationRequestInput {
		input := singleStopInput()
		input.Shipments = nil
		return input
	}

	noVehicles := func() shared.OptimizationRequestInput {
		input := singleStopInput()
		input.Vehicles = nil
		return input
	}

	tests := []struct {
		name  string
		input shared.OptimizationRequestInput
	}{
		{"more than one vehicle", twoVehicles()},
		{"pickup and delivery at different places", distinctPickupAndDelivery()},
		{"more intermediates than the API allows", manyStops()},
		{"no shipments", noShipments()},
		{"no vehicles", noVehicles()},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := buildComputeRoutesRequest(tt.input)
			if err == nil {
				t.Fatal("expected the vendor to refuse this operation")
			}
			if !IsUnsupportedOperation(err) {
				t.Errorf("expected an unsupported-operation error, got %v", err)
			}
		})
	}
}

func TestMapComputeRoutesResponseFollowsTheOptimizedOrder(t *testing.T) {
	input := singleStopInput()
	resp := &routingpb.ComputeRoutesResponse{
		Routes: []*routingpb.Route{{
			DistanceMeters:                     8400,
			OptimizedIntermediateWaypointIndex: []int32{1, 0}, // b before a
		}},
	}

	got, err := mapComputeRoutesResponse(resp, input)
	if err != nil {
		t.Fatalf("expected a mapping, got %v", err)
	}
	if len(got) != 1 {
		t.Fatalf("expected 1 route, got %d", len(got))
	}
	if got[0].VehicleID != "v1" {
		t.Errorf("expected vehicle \"v1\", got %q", got[0].VehicleID)
	}

	steps := got[0].Steps
	if len(steps) != 2 {
		t.Fatalf("expected 2 steps, got %d", len(steps))
	}
	if steps[0].ShipmentID != "b" || steps[1].ShipmentID != "a" {
		t.Errorf("expected the optimized order [b a], got [%s %s]", steps[0].ShipmentID, steps[1].ShipmentID)
	}

	if math.Abs(got[0].TotalDistanceInKilometers-8.4) > 1e-9 {
		t.Errorf("expected 8.4 km, got %v", got[0].TotalDistanceInKilometers)
	}
}

// The API may omit the optimized order; the request order is then correct.
func TestMapComputeRoutesResponseFallsBackToRequestOrder(t *testing.T) {
	resp := &routingpb.ComputeRoutesResponse{
		Routes: []*routingpb.Route{{DistanceMeters: 1000}},
	}

	got, err := mapComputeRoutesResponse(resp, singleStopInput())
	if err != nil {
		t.Fatalf("expected a mapping, got %v", err)
	}
	if got[0].Steps[0].ShipmentID != "a" || got[0].Steps[1].ShipmentID != "b" {
		t.Error("expected the request order to be preserved when no optimized order is returned")
	}
}

func TestMapComputeRoutesResponseRejectsMalformedResponses(t *testing.T) {
	tests := []struct {
		name string
		resp *routingpb.ComputeRoutesResponse
	}{
		{"nil response", nil},
		{"no routes", &routingpb.ComputeRoutesResponse{}},
		{
			"waypoint index out of range",
			&routingpb.ComputeRoutesResponse{Routes: []*routingpb.Route{{
				OptimizedIntermediateWaypointIndex: []int32{7},
			}}},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if _, err := mapComputeRoutesResponse(tt.resp, singleStopInput()); err == nil {
				t.Error("expected an error")
			}
		})
	}
}
