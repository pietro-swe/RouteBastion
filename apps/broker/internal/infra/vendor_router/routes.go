package vendorrouter

import (
	"context"
	"errors"
	"fmt"

	routing "cloud.google.com/go/maps/routing/apiv2"
	routingpb "cloud.google.com/go/maps/routing/apiv2/routingpb"
	"google.golang.org/grpc/metadata"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
)

const (
	routesVendorName = "google-routes"

	// routesMaxIntermediates is the Routes API cap on intermediate waypoints.
	routesMaxIntermediates = 25

	// routesFieldMask is mandatory: the Routes API refuses requests that do
	// not name the response fields they want, and the generated client does
	// not set the header for us. Listing only what we map also keeps the
	// call in the cheapest billing tier.
	routesFieldMask = "routes.distanceMeters,routes.duration,routes.optimizedIntermediateWaypointIndex"

	// routesFieldMaskHeader must be lower-case: gRPC metadata keys are.
	routesFieldMaskHeader = "x-goog-fieldmask"
)

// GoogleRoutesClient talks to the Google Maps Routes API. It is the simpler
// and cheaper of the two Google providers, and deliberately less capable:
// it solves a single-vehicle travelling salesman problem and knows nothing
// about precedence between stops. Operations it cannot model are refused
// rather than served with a wrong answer — see buildComputeRoutesRequest.
type GoogleRoutesClient struct{}

func NewGoogleRoutesClient() *GoogleRoutesClient {
	return &GoogleRoutesClient{}
}

func (c *GoogleRoutesClient) Name() string { return routesVendorName }

func (c *GoogleRoutesClient) OptimizeSync(
	ctx context.Context,
	input shared.OptimizationRequestInput,
) ([]shared.OptimizationRequestOutput, error) {
	req, err := buildComputeRoutesRequest(input)
	if err != nil {
		return nil, err
	}

	client, err := routing.NewRoutesClient(ctx)
	if err != nil {
		return nil, newVendorCallError(routesVendorName, err)
	}
	defer client.Close()

	ctx = metadata.AppendToOutgoingContext(ctx, routesFieldMaskHeader, routesFieldMask)

	resp, err := client.ComputeRoutes(ctx, req)
	if err != nil {
		return nil, newVendorCallError(routesVendorName, err)
	}

	return mapComputeRoutesResponse(resp, input)
}

// buildComputeRoutesRequest is pure, and is where this vendor declares what
// it will not do.
//
// ComputeRoutes takes one origin, one destination and a list of
// intermediates whose order it may rearrange freely. It has no notion of
// "visit X before Y". So a shipment with distinct pickup and delivery
// points cannot be expressed: the optimizer would be free to return a
// route that delivers before collecting. Rather than silently produce
// that, the vendor refuses the operation.
func buildComputeRoutesRequest(
	input shared.OptimizationRequestInput,
) (*routingpb.ComputeRoutesRequest, error) {
	if len(input.Vehicles) == 0 {
		return nil, newUnsupportedOperationError(routesVendorName, "exactly one vehicle is required")
	}
	if len(input.Vehicles) > 1 {
		return nil, newUnsupportedOperationError(
			routesVendorName,
			"a single vehicle is supported; this operation has more than one",
		)
	}
	if len(input.Shipments) == 0 {
		return nil, newUnsupportedOperationError(routesVendorName, "at least one shipment is required")
	}
	if len(input.Shipments) > routesMaxIntermediates {
		return nil, newUnsupportedOperationError(
			routesVendorName,
			fmt.Sprintf("at most %d stops are supported, got %d", routesMaxIntermediates, len(input.Shipments)),
		)
	}

	intermediates := make([]*routingpb.Waypoint, 0, len(input.Shipments))
	for _, shipment := range input.Shipments {
		if shipment.Pickup != shipment.Delivery {
			return nil, newUnsupportedOperationError(
				routesVendorName,
				"pickup-before-delivery ordering cannot be guaranteed, "+
					"so shipments must pick up and deliver at the same place",
			)
		}
		intermediates = append(intermediates, toWaypoint(shipment.Pickup))
	}

	vehicle := input.Vehicles[0]

	// With no explicit end the vehicle returns to where it started.
	destination := vehicle.Start
	if vehicle.End != nil {
		destination = *vehicle.End
	}

	return &routingpb.ComputeRoutesRequest{
		Origin:                toWaypoint(vehicle.Start),
		Destination:           toWaypoint(destination),
		Intermediates:         intermediates,
		TravelMode:            routingpb.RouteTravelMode_DRIVE,
		RoutingPreference:     routingpb.RoutingPreference_TRAFFIC_UNAWARE,
		OptimizeWaypointOrder: true,
	}, nil
}

func toWaypoint(point shared.Point) *routingpb.Waypoint {
	return &routingpb.Waypoint{
		LocationType: &routingpb.Waypoint_Location{
			Location: &routingpb.Location{LatLng: toLatLng(point)},
		},
	}
}

// mapComputeRoutesResponse is pure. Because every shipment here is a single
// stop, each optimized waypoint index maps back to exactly one shipment.
func mapComputeRoutesResponse(
	resp *routingpb.ComputeRoutesResponse,
	input shared.OptimizationRequestInput,
) ([]shared.OptimizationRequestOutput, error) {
	if resp == nil || len(resp.Routes) == 0 {
		return nil, newVendorCallError(routesVendorName, errors.New("response carried no route"))
	}

	route := resp.Routes[0]

	// The API may omit the optimized order, in which case the order we sent
	// is the order to walk.
	order := route.OptimizedIntermediateWaypointIndex
	if len(order) == 0 {
		order = make([]int32, 0, len(input.Shipments))
		for i := range input.Shipments {
			order = append(order, int32(i))
		}
	}

	steps := make([]shared.RouteStep, 0, len(order))
	for _, index := range order {
		if int(index) < 0 || int(index) >= len(input.Shipments) {
			return nil, newVendorCallError(
				routesVendorName,
				fmt.Errorf("response referenced waypoint %d, which was not sent", index),
			)
		}

		shipment := input.Shipments[index]
		steps = append(steps, shared.RouteStep{
			ShipmentID: shipment.ID,
			// Pickup and delivery are the same place here; the stop is
			// reported as the delivery, which is where the goods end up.
			Kind:     shared.Delivery,
			Location: shipment.Delivery,
		})
	}

	return []shared.OptimizationRequestOutput{{
		VehicleID:                 input.Vehicles[0].ID,
		Steps:                     steps,
		TotalDistanceInKilometers: float64(route.DistanceMeters) / 1000.0,
	}}, nil
}
