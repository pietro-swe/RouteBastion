package vendorrouter

import (
	"math"
	"testing"

	rpb "cloud.google.com/go/maps/routeoptimization/apiv1/routeoptimizationpb"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
)

func TestBuildOptimizeToursRequestUsesTheConfiguredProject(t *testing.T) {
	req, err := buildOptimizeToursRequest("my-project", twoShipmentInput())
	if err != nil {
		t.Fatalf("expected a request, got %v", err)
	}
	if req.Parent != "projects/my-project" {
		t.Errorf("expected \"projects/my-project\", got %q", req.Parent)
	}
}

// Pins the make+append bug: the request used to carry a leading nil
// Shipment and Vehicle, which the API rejects.
func TestBuildOptimizeToursRequestHasNoNilEntries(t *testing.T) {
	req, err := buildOptimizeToursRequest("p", twoShipmentInput())
	if err != nil {
		t.Fatalf("expected a request, got %v", err)
	}

	if len(req.Model.Shipments) != 2 {
		t.Fatalf("expected 2 shipments, got %d", len(req.Model.Shipments))
	}
	for i, shipment := range req.Model.Shipments {
		if shipment == nil {
			t.Fatalf("shipment %d is nil", i)
		}
		if len(shipment.Pickups) != 1 || shipment.Pickups[0] == nil {
			t.Errorf("shipment %d has a malformed pickup list", i)
		}
		if len(shipment.Deliveries) != 1 || shipment.Deliveries[0] == nil {
			t.Errorf("shipment %d has a malformed delivery list", i)
		}
	}

	if len(req.Model.Vehicles) != 1 {
		t.Fatalf("expected 1 vehicle, got %d", len(req.Model.Vehicles))
	}
	if req.Model.Vehicles[0] == nil {
		t.Fatal("vehicle 0 is nil")
	}
}

func TestBuildOptimizeToursRequestRejectsEmptyInput(t *testing.T) {
	if _, err := buildOptimizeToursRequest("p", shared.OptimizationRequestInput{}); err == nil {
		t.Error("expected an error for an input with no shipments and no vehicles")
	}
}

// Pins the copy-paste bug: the delivery longitude used to be read from
// Delivery.Latitude, putting every delivery step on the wrong meridian.
func TestMapOptimizeToursResponseUsesDeliveryLongitude(t *testing.T) {
	input := twoShipmentInput()
	resp := &rpb.OptimizeToursResponse{
		Routes: []*rpb.ShipmentRoute{{
			VehicleIndex: 0,
			Visits: []*rpb.ShipmentRoute_Visit{
				{ShipmentIndex: 0, IsPickup: true},
				{ShipmentIndex: 0, IsPickup: false},
			},
			Metrics: &rpb.AggregatedMetrics{TravelDistanceMeters: 12000},
		}},
	}

	got, err := mapOptimizeToursResponse(resp, input)
	if err != nil {
		t.Fatalf("expected a mapping, got %v", err)
	}

	delivery := got[0].Steps[1]
	want := input.Shipments[0].Delivery
	if delivery.Location.Longitude != want.Longitude {
		t.Errorf("expected longitude %v, got %v", want.Longitude, delivery.Location.Longitude)
	}
	if delivery.Location.Latitude != want.Latitude {
		t.Errorf("expected latitude %v, got %v", want.Latitude, delivery.Location.Latitude)
	}
}

func TestMapOptimizeToursResponseConvertsMetersToKilometers(t *testing.T) {
	resp := &rpb.OptimizeToursResponse{
		Routes: []*rpb.ShipmentRoute{{
			VehicleIndex: 0,
			Metrics:      &rpb.AggregatedMetrics{TravelDistanceMeters: 12500},
		}},
	}

	got, err := mapOptimizeToursResponse(resp, twoShipmentInput())
	if err != nil {
		t.Fatalf("expected a mapping, got %v", err)
	}
	if math.Abs(got[0].TotalDistanceInKilometers-12.5) > 1e-9 {
		t.Errorf("expected 12.5 km, got %v", got[0].TotalDistanceInKilometers)
	}
}

// Pins the nil dereference: Metrics is optional in the response.
func TestMapOptimizeToursResponseToleratesMissingMetrics(t *testing.T) {
	resp := &rpb.OptimizeToursResponse{
		Routes: []*rpb.ShipmentRoute{{VehicleIndex: 0, Metrics: nil}},
	}

	got, err := mapOptimizeToursResponse(resp, twoShipmentInput())
	if err != nil {
		t.Fatalf("expected a mapping, got %v", err)
	}
	if got[0].TotalDistanceInKilometers != 0 {
		t.Errorf("expected 0 km when metrics are absent, got %v", got[0].TotalDistanceInKilometers)
	}
}
