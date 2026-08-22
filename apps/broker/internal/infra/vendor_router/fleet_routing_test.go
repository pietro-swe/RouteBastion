package vendorrouter

import (
	"math"
	"testing"

	rpb "cloud.google.com/go/maps/routeoptimization/apiv1/routeoptimizationpb"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
)

func TestBuildOptimizeToursRequestUsesTheConfiguredProject(t *testing.T) {
	req, err := buildOptimizeToursRequest("my-project", twoStopRoute())
	if err != nil {
		t.Fatalf("expected a request, got %v", err)
	}
	if req.Parent != "projects/my-project" {
		t.Errorf("expected \"projects/my-project\", got %q", req.Parent)
	}
}

// The single route is synthesized as one vehicle and one pure-visit shipment
// per intermediary. Pins the make+append bug too: no nil entries.
func TestBuildOptimizeToursRequestSynthesizesASingleVehicleTour(t *testing.T) {
	req, err := buildOptimizeToursRequest("p", twoStopRoute())
	if err != nil {
		t.Fatalf("expected a request, got %v", err)
	}

	if len(req.Model.Vehicles) != 1 {
		t.Fatalf("expected exactly 1 vehicle, got %d", len(req.Model.Vehicles))
	}
	vehicle := req.Model.Vehicles[0]
	if vehicle == nil {
		t.Fatal("vehicle 0 is nil")
	}
	if vehicle.StartLocation.Latitude != -23.54 {
		t.Errorf("expected the vehicle to depart from the start, got %v", vehicle.StartLocation.Latitude)
	}
	if vehicle.EndLocation.Latitude != -23.60 {
		t.Errorf("expected the vehicle to finish at the end, got %v", vehicle.EndLocation.Latitude)
	}

	if len(req.Model.Shipments) != 2 {
		t.Fatalf("expected 2 shipments, got %d", len(req.Model.Shipments))
	}
	for i, shipment := range req.Model.Shipments {
		if shipment == nil {
			t.Fatalf("shipment %d is nil", i)
		}
		if len(shipment.Pickups) != 1 || shipment.Pickups[0] == nil {
			t.Errorf("shipment %d should carry exactly one pickup", i)
		}
		// A pure visit: somewhere to go, with nothing to drop off.
		if len(shipment.Deliveries) != 0 {
			t.Errorf("shipment %d should carry no delivery, got %d", i, len(shipment.Deliveries))
		}
	}
}

func TestBuildOptimizeToursRequestRefusesWhatItCannotServe(t *testing.T) {
	withAddress := twoStopRoute()
	withAddress.Intermediaries[0] = address("a", "Av. Paulista, 1000")

	noIntermediaries := twoStopRoute()
	noIntermediaries.Intermediaries = nil

	tests := []struct {
		name  string
		input shared.RouteRequestInput
	}{
		// The Route Optimization API has no free-form address form at all.
		{"a textual address", withAddress},
		{"no intermediaries", noIntermediaries},
		{"nothing at all", shared.RouteRequestInput{}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := buildOptimizeToursRequest("p", tt.input)
			if err == nil {
				t.Fatal("expected the vendor to refuse this operation")
			}
			if !IsUnsupportedOperation(err) {
				t.Errorf("expected an unsupported-operation error, got %v", err)
			}
		})
	}
}

func TestMapOptimizeToursResponseFollowsTheVisitOrder(t *testing.T) {
	input := twoStopRoute()
	resp := &rpb.OptimizeToursResponse{
		Routes: []*rpb.ShipmentRoute{{
			VehicleIndex: 0,
			Visits: []*rpb.ShipmentRoute_Visit{
				{ShipmentIndex: 1, IsPickup: true},
				{ShipmentIndex: 0, IsPickup: true},
			},
			Metrics: &rpb.AggregatedMetrics{TravelDistanceMeters: 12500},
		}},
	}

	got, err := mapOptimizeToursResponse(resp, input)
	if err != nil {
		t.Fatalf("expected a mapping, got %v", err)
	}

	if len(got.Stops) != 4 {
		t.Fatalf("expected start + 2 intermediaries + end, got %d stops", len(got.Stops))
	}
	if got.Stops[0].Waypoint.ID != "start" || got.Stops[3].Waypoint.ID != "end" {
		t.Errorf("expected the route to be bracketed by start and end")
	}
	if got.Stops[1].Waypoint.ID != "near" || got.Stops[2].Waypoint.ID != "far" {
		t.Errorf("expected the visit order [near far], got [%s %s]",
			got.Stops[1].Waypoint.ID, got.Stops[2].Waypoint.ID)
	}

	if math.Abs(got.TotalDistanceInKilometers-12.5) > 1e-9 {
		t.Errorf("expected 12.5 km, got %v", got.TotalDistanceInKilometers)
	}
}

// Pins the nil dereference: Metrics is optional in the response.
func TestMapOptimizeToursResponseToleratesMissingMetrics(t *testing.T) {
	resp := &rpb.OptimizeToursResponse{
		Routes: []*rpb.ShipmentRoute{{VehicleIndex: 0, Metrics: nil}},
	}

	got, err := mapOptimizeToursResponse(resp, twoStopRoute())
	if err != nil {
		t.Fatalf("expected a mapping, got %v", err)
	}
	if got.TotalDistanceInKilometers != 0 {
		t.Errorf("expected 0 km when metrics are absent, got %v", got.TotalDistanceInKilometers)
	}
}

func TestMapOptimizeToursResponseRejectsMalformedResponses(t *testing.T) {
	tests := []struct {
		name string
		resp *rpb.OptimizeToursResponse
	}{
		{"nil response", nil},
		{"no routes", &rpb.OptimizeToursResponse{}},
		{
			"shipment index out of range",
			&rpb.OptimizeToursResponse{Routes: []*rpb.ShipmentRoute{{
				Visits: []*rpb.ShipmentRoute_Visit{{ShipmentIndex: 7}},
			}}},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if _, err := mapOptimizeToursResponse(tt.resp, twoStopRoute()); err == nil {
				t.Error("expected an error")
			}
		})
	}
}
