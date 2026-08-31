package vendorrouter

import (
	"context"
	"errors"
	"fmt"

	routing "cloud.google.com/go/maps/routing/apiv2"
	routingpb "cloud.google.com/go/maps/routing/apiv2/routingpb"
	"google.golang.org/genproto/googleapis/type/latlng"
	"google.golang.org/grpc/metadata"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
)

const (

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

func (c *GoogleRoutesClient) Name() string { return AdapterGoogleRoutes }

func (c *GoogleRoutesClient) OptimizeSync(
	ctx context.Context,
	input shared.RouteRequestInput,
) (shared.RouteOutput, error) {
	req, err := buildComputeRoutesRequest(input)
	if err != nil {
		return shared.RouteOutput{}, err
	}

	client, err := routing.NewRoutesClient(ctx)
	if err != nil {
		return shared.RouteOutput{}, newVendorCallError(AdapterGoogleRoutes, err)
	}
	defer func() { _ = client.Close() }()

	ctx = metadata.AppendToOutgoingContext(ctx, routesFieldMaskHeader, routesFieldMask)

	resp, err := client.ComputeRoutes(ctx, req)
	if err != nil {
		return shared.RouteOutput{}, newVendorCallError(AdapterGoogleRoutes, err)
	}

	return mapComputeRoutesResponse(resp, input)
}

// buildComputeRoutesRequest is pure, and is where this vendor declares what
// it will not do.
//
// ComputeRoutes is the native shape for this model — one origin, one
// destination and a list of intermediates whose order it may rearrange —
// and it speaks both waypoint forms, so the only thing it turns away is a
// route with more stops than the API accepts.
func buildComputeRoutesRequest(
	input shared.RouteRequestInput,
) (*routingpb.ComputeRoutesRequest, error) {
	if input.Start.IsZero() {
		return nil, newUnsupportedOperationError(AdapterGoogleRoutes, "a start waypoint is required")
	}
	if len(input.Intermediaries) == 0 {
		return nil, newUnsupportedOperationError(AdapterGoogleRoutes, "at least one intermediary is required")
	}
	if len(input.Intermediaries) > routesMaxIntermediates {
		return nil, newUnsupportedOperationError(
			AdapterGoogleRoutes,
			fmt.Sprintf("at most %d intermediaries are supported, got %d", routesMaxIntermediates, len(input.Intermediaries)),
		)
	}

	intermediates := make([]*routingpb.Waypoint, 0, len(input.Intermediaries))
	for _, waypoint := range input.Intermediaries {
		intermediates = append(intermediates, toRoutesWaypoint(waypoint))
	}

	return &routingpb.ComputeRoutesRequest{
		Origin:                toRoutesWaypoint(input.Start),
		Destination:           toRoutesWaypoint(input.Destination()),
		Intermediates:         intermediates,
		TravelMode:            routingpb.RouteTravelMode_DRIVE,
		RoutingPreference:     routingpb.RoutingPreference_TRAFFIC_UNAWARE,
		OptimizeWaypointOrder: true,
	}, nil
}

// toRoutesWaypoint carries either form straight through: this provider
// speaks both.
func toRoutesWaypoint(waypoint shared.Waypoint) *routingpb.Waypoint {
	if address, ok := waypoint.TextualAddress(); ok {
		return &routingpb.Waypoint{
			LocationType: &routingpb.Waypoint_Address{Address: address},
		}
	}

	latitude, longitude, _ := waypoint.Coordinates()
	return &routingpb.Waypoint{
		LocationType: &routingpb.Waypoint_Location{
			Location: &routingpb.Location{
				LatLng: &latlng.LatLng{Latitude: latitude, Longitude: longitude},
			},
		},
	}
}

// mapComputeRoutesResponse is pure. The optimized order covers only the
// intermediates; Start opens the list and the destination closes it.
func mapComputeRoutesResponse(
	resp *routingpb.ComputeRoutesResponse,
	input shared.RouteRequestInput,
) (shared.RouteOutput, error) {
	if resp == nil || len(resp.Routes) == 0 {
		return shared.RouteOutput{}, newVendorCallError(AdapterGoogleRoutes, errors.New("response carried no route"))
	}

	route := resp.Routes[0]

	// The API may omit the optimized order, in which case the order we sent
	// is the order to walk.
	order := route.OptimizedIntermediateWaypointIndex
	if len(order) == 0 {
		order = make([]int32, 0, len(input.Intermediaries))
		for i := range input.Intermediaries {
			order = append(order, int32(i))
		}
	}

	stops := make([]shared.RouteStop, 0, len(order)+2)
	stops = append(stops, shared.RouteStop{Position: 0, Waypoint: input.Start})

	for _, index := range order {
		if int(index) < 0 || int(index) >= len(input.Intermediaries) {
			return shared.RouteOutput{}, newVendorCallError(
				AdapterGoogleRoutes,
				fmt.Errorf("response referenced waypoint %d, which was not sent", index),
			)
		}

		stops = append(stops, shared.RouteStop{
			Position: len(stops),
			Waypoint: input.Intermediaries[index],
		})
	}

	stops = append(stops, shared.RouteStop{Position: len(stops), Waypoint: input.Destination()})

	return shared.RouteOutput{
		Stops:                     stops,
		TotalDistanceInKilometers: float64(route.DistanceMeters) / 1000.0,
	}, nil
}
