package vendorrouter

import (
	"math"
	"testing"

	routingpb "cloud.google.com/go/maps/routing/apiv2/routingpb"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
)

func TestBuildComputeRoutesRequestHappyPath(t *testing.T) {
	input := twoStopRoute()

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

	if got := req.Origin.GetLocation().GetLatLng().Latitude; got != -23.54 {
		t.Errorf("expected the origin at the start, got %v", got)
	}
	if got := req.Destination.GetLocation().GetLatLng().Latitude; got != -23.60 {
		t.Errorf("expected the destination at the end, got %v", got)
	}
}

func TestBuildComputeRoutesRequestReturnsToTheStartWithNoEnd(t *testing.T) {
	input := twoStopRoute()
	input.End = nil

	req, err := buildComputeRoutesRequest(input)
	if err != nil {
		t.Fatalf("expected a request, got %v", err)
	}

	if got := req.Destination.GetLocation().GetLatLng().Latitude; got != -23.54 {
		t.Errorf("expected a round trip back to the start, got %v", got)
	}
}

// This provider speaks both waypoint forms — it is the only one that does.
func TestBuildComputeRoutesRequestCarriesTextualAddressesThrough(t *testing.T) {
	input := twoStopRoute()
	input.Intermediaries[0] = address("a", "Av. Paulista, 1000")

	req, err := buildComputeRoutesRequest(input)
	if err != nil {
		t.Fatalf("expected an address to be accepted, got %v", err)
	}

	if got := req.Intermediates[0].GetAddress(); got != "Av. Paulista, 1000" {
		t.Errorf("expected the address to be carried through, got %q", got)
	}
}

func TestBuildComputeRoutesRequestRejectsWhatItCannotServe(t *testing.T) {
	manyStops := func() shared.RouteRequestInput {
		input := twoStopRoute()
		input.Intermediaries = nil
		for i := range routesMaxIntermediates + 1 {
			input.Intermediaries = append(input.Intermediaries, coord("s", float64(i), float64(i)))
		}
		return input
	}

	noIntermediaries := func() shared.RouteRequestInput {
		input := twoStopRoute()
		input.Intermediaries = nil
		return input
	}

	noStart := func() shared.RouteRequestInput {
		input := twoStopRoute()
		input.Start = shared.Waypoint{}
		return input
	}

	tests := []struct {
		name  string
		input shared.RouteRequestInput
	}{
		{"more intermediaries than the API allows", manyStops()},
		{"no intermediaries", noIntermediaries()},
		{"no start", noStart()},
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
	input := twoStopRoute()
	resp := &routingpb.ComputeRoutesResponse{
		Routes: []*routingpb.Route{{
			DistanceMeters:                     8400,
			OptimizedIntermediateWaypointIndex: []int32{1, 0}, // near before far
		}},
	}

	got, err := mapComputeRoutesResponse(resp, input)
	if err != nil {
		t.Fatalf("expected a mapping, got %v", err)
	}

	if len(got.Stops) != 4 {
		t.Fatalf("expected start + 2 intermediaries + end, got %d stops", len(got.Stops))
	}
	if got.Stops[0].Waypoint.ID != "start" || got.Stops[3].Waypoint.ID != "end" {
		t.Errorf("expected the route to be bracketed by start and end, got %q..%q",
			got.Stops[0].Waypoint.ID, got.Stops[3].Waypoint.ID)
	}
	if got.Stops[1].Waypoint.ID != "near" || got.Stops[2].Waypoint.ID != "far" {
		t.Errorf("expected the optimized order [near far], got [%s %s]",
			got.Stops[1].Waypoint.ID, got.Stops[2].Waypoint.ID)
	}

	if math.Abs(got.TotalDistanceInKilometers-8.4) > 1e-9 {
		t.Errorf("expected 8.4 km, got %v", got.TotalDistanceInKilometers)
	}
}

// The API may omit the optimized order; the request order is then correct.
func TestMapComputeRoutesResponseFallsBackToRequestOrder(t *testing.T) {
	resp := &routingpb.ComputeRoutesResponse{
		Routes: []*routingpb.Route{{DistanceMeters: 1000}},
	}

	got, err := mapComputeRoutesResponse(resp, twoStopRoute())
	if err != nil {
		t.Fatalf("expected a mapping, got %v", err)
	}
	if got.Stops[1].Waypoint.ID != "far" || got.Stops[2].Waypoint.ID != "near" {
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
			if _, err := mapComputeRoutesResponse(tt.resp, twoStopRoute()); err == nil {
				t.Error("expected an error")
			}
		})
	}
}
