package vendorrouter

import (
	"context"
	"errors"

	routeoptimization "cloud.google.com/go/maps/routeoptimization/apiv1"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
	"google.golang.org/genproto/googleapis/type/latlng"

	rpb "cloud.google.com/go/maps/routeoptimization/apiv1/routeoptimizationpb"
)

const fleetRoutingVendorName = "google-fleet-routing"

// GoogleFleetRoutingClient talks to the Google Cloud Route Optimization
// API, a full vehicle routing solver: many vehicles, and shipments with
// distinct pickup and delivery locations whose ordering it honours.
type GoogleFleetRoutingClient struct {
	projectID string
}

func NewGoogleFleetRoutingClient(projectID string) *GoogleFleetRoutingClient {
	return &GoogleFleetRoutingClient{projectID: projectID}
}

func (c *GoogleFleetRoutingClient) Name() string { return fleetRoutingVendorName }

func (c *GoogleFleetRoutingClient) OptimizeSync(
	ctx context.Context,
	input shared.OptimizationRequestInput,
) ([]shared.OptimizationRequestOutput, error) {
	req, err := buildOptimizeToursRequest(c.projectID, input)
	if err != nil {
		return nil, err
	}

	client, err := routeoptimization.NewClient(ctx)
	if err != nil {
		return nil, newVendorCallError(fleetRoutingVendorName, err)
	}
	defer client.Close()

	result, err := client.OptimizeTours(ctx, req)
	if err != nil {
		return nil, newVendorCallError(fleetRoutingVendorName, err)
	}

	return mapOptimizeToursResponse(result, input)
}

// buildOptimizeToursRequest is pure: no network, so the translation is
// testable on its own.
func buildOptimizeToursRequest(
	projectID string,
	input shared.OptimizationRequestInput,
) (*rpb.OptimizeToursRequest, error) {
	if len(input.Vehicles) == 0 {
		return nil, newUnsupportedOperationError(fleetRoutingVendorName, "at least one vehicle is required")
	}
	if len(input.Shipments) == 0 {
		return nil, newUnsupportedOperationError(fleetRoutingVendorName, "at least one shipment is required")
	}

	// Length 0 with capacity reserved. `make([]T, n)` followed by append
	// would prepend n nil entries, which the API rejects.
	shipments := make([]*rpb.Shipment, 0, len(input.Shipments))
	for _, shipment := range input.Shipments {
		shipments = append(shipments, &rpb.Shipment{
			Label:       shipment.ID,
			DisplayName: shipment.ID,
			Pickups: []*rpb.Shipment_VisitRequest{{
				ArrivalLocation: toLatLng(shipment.Pickup),
			}},
			Deliveries: []*rpb.Shipment_VisitRequest{{
				ArrivalLocation: toLatLng(shipment.Delivery),
			}},
		})
	}

	vehicles := make([]*rpb.Vehicle, 0, len(input.Vehicles))
	for _, vehicle := range input.Vehicles {
		var endLocation *latlng.LatLng
		if vehicle.End != nil {
			endLocation = toLatLng(*vehicle.End)
		}

		vehicles = append(vehicles, &rpb.Vehicle{
			Label:         vehicle.ID,
			StartLocation: toLatLng(vehicle.Start),
			EndLocation:   endLocation,
		})
	}

	return &rpb.OptimizeToursRequest{
		Parent: "projects/" + projectID,
		Model: &rpb.ShipmentModel{
			Shipments: shipments,
			Vehicles:  vehicles,
		},
	}, nil
}

func toLatLng(point shared.Point) *latlng.LatLng {
	return &latlng.LatLng{Latitude: point.Latitude, Longitude: point.Longitude}
}

// mapOptimizeToursResponse is pure. Visit locations are read back from the
// original request rather than from the response, since the response
// identifies stops by index only.
func mapOptimizeToursResponse(
	resp *rpb.OptimizeToursResponse,
	input shared.OptimizationRequestInput,
) ([]shared.OptimizationRequestOutput, error) {
	if resp == nil {
		return nil, newVendorCallError(fleetRoutingVendorName, errors.New("empty response"))
	}

	results := make([]shared.OptimizationRequestOutput, 0, len(resp.Routes))

	for _, route := range resp.Routes {
		vehicleID := ""
		if index := int(route.VehicleIndex); index >= 0 && index < len(input.Vehicles) {
			vehicleID = input.Vehicles[index].ID
		}

		steps := make([]shared.RouteStep, 0, len(route.Visits))
		for _, visit := range route.Visits {
			index := int(visit.ShipmentIndex)
			if index < 0 || index >= len(input.Shipments) {
				return nil, newVendorCallError(
					fleetRoutingVendorName,
					errors.New("response referenced an unknown shipment index"),
				)
			}

			shipment := input.Shipments[index]

			kind := shared.Delivery
			location := shipment.Delivery
			if visit.IsPickup {
				kind = shared.Pickup
				location = shipment.Pickup
			}

			steps = append(steps, shared.RouteStep{
				ShipmentID: shipment.ID,
				Kind:       kind,
				Location:   location,
			})
		}

		// Metrics is optional in the response.
		distanceKm := 0.0
		if route.Metrics != nil {
			distanceKm = route.Metrics.TravelDistanceMeters / 1000.0
		}

		results = append(results, shared.OptimizationRequestOutput{
			VehicleID:                 vehicleID,
			Steps:                     steps,
			TotalDistanceInKilometers: distanceKm,
		})
	}

	return results, nil
}
