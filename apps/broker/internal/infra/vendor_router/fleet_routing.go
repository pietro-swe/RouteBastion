package vendorrouter

import (
	"context"
	"errors"

	routeoptimization "cloud.google.com/go/maps/routeoptimization/apiv1"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
	"google.golang.org/genproto/googleapis/type/latlng"

	rpb "cloud.google.com/go/maps/routeoptimization/apiv1/routeoptimizationpb"
)

// GoogleFleetRoutingClient talks to the Google Cloud Route Optimization
// API, a full vehicle routing solver: many vehicles, and shipments with
// distinct pickup and delivery locations whose ordering it honours.
type GoogleFleetRoutingClient struct {
	projectID string
}

func NewGoogleFleetRoutingClient(projectID string) *GoogleFleetRoutingClient {
	return &GoogleFleetRoutingClient{projectID: projectID}
}

func (c *GoogleFleetRoutingClient) Name() string { return AdapterGoogleFleetRouting }

func (c *GoogleFleetRoutingClient) OptimizeSync(
	ctx context.Context,
	input shared.RouteRequestInput,
) (shared.RouteOutput, error) {
	req, err := buildOptimizeToursRequest(c.projectID, input)
	if err != nil {
		return shared.RouteOutput{}, err
	}

	client, err := routeoptimization.NewClient(ctx)
	if err != nil {
		return shared.RouteOutput{}, newVendorCallError(AdapterGoogleFleetRouting, err)
	}
	defer func() { _ = client.Close() }()

	result, err := client.OptimizeTours(ctx, req)
	if err != nil {
		return shared.RouteOutput{}, newVendorCallError(AdapterGoogleFleetRouting, err)
	}

	return mapOptimizeToursResponse(result, input)
}

// buildOptimizeToursRequest is pure, and is where this vendor declares what
// it will not do.
//
// The model is synthesized: one vehicle running from Start to the
// destination, and each intermediary expressed as a shipment with a single
// pickup and no delivery — which is how the Route Optimization API says
// "visit this place".
func buildOptimizeToursRequest(
	projectID string,
	input shared.RouteRequestInput,
) (*rpb.OptimizeToursRequest, error) {
	if input.Start.IsZero() {
		return nil, newUnsupportedOperationError(AdapterGoogleFleetRouting, "a start waypoint is required")
	}
	if len(input.Intermediaries) == 0 {
		return nil, newUnsupportedOperationError(AdapterGoogleFleetRouting, "at least one intermediary is required")
	}

	// The Route Optimization API takes coordinates or place IDs only — it
	// has no free-form address form at all. Refusing is better than
	// dropping the address and routing to the wrong place.
	if input.UsesTextualAddress() {
		return nil, newUnsupportedOperationError(
			AdapterGoogleFleetRouting,
			"textual addresses are not supported; every waypoint must be a coordinate",
		)
	}

	// Length 0 with capacity reserved. `make([]T, n)` followed by append
	// would prepend n nil entries, which the API rejects.
	shipments := make([]*rpb.Shipment, 0, len(input.Intermediaries))
	for _, waypoint := range input.Intermediaries {
		shipments = append(shipments, &rpb.Shipment{
			Label:       waypoint.ID,
			DisplayName: waypoint.ID,
			Pickups: []*rpb.Shipment_VisitRequest{{
				ArrivalLocation: toLatLng(waypoint),
			}},
		})
	}

	return &rpb.OptimizeToursRequest{
		Parent: "projects/" + projectID,
		Model: &rpb.ShipmentModel{
			Shipments: shipments,
			Vehicles: []*rpb.Vehicle{{
				Label:         "route",
				StartLocation: toLatLng(input.Start),
				EndLocation:   toLatLng(input.Destination()),
			}},
		},
	}, nil
}

func toLatLng(waypoint shared.Waypoint) *latlng.LatLng {
	latitude, longitude, _ := waypoint.Coordinates()
	return &latlng.LatLng{Latitude: latitude, Longitude: longitude}
}

// mapOptimizeToursResponse is pure. Visits identify stops by index into the
// shipments we sent, so the order is reconstructed from the original input;
// Start opens the list and the destination closes it.
func mapOptimizeToursResponse(
	resp *rpb.OptimizeToursResponse,
	input shared.RouteRequestInput,
) (shared.RouteOutput, error) {
	if resp == nil || len(resp.Routes) == 0 {
		return shared.RouteOutput{}, newVendorCallError(
			AdapterGoogleFleetRouting, errors.New("response carried no route"))
	}

	route := resp.Routes[0]

	stops := make([]shared.RouteStop, 0, len(route.Visits)+2)
	stops = append(stops, shared.RouteStop{Position: 0, Waypoint: input.Start})

	for _, visit := range route.Visits {
		index := int(visit.ShipmentIndex)
		if index < 0 || index >= len(input.Intermediaries) {
			return shared.RouteOutput{}, newVendorCallError(
				AdapterGoogleFleetRouting,
				errors.New("response referenced an unknown shipment index"),
			)
		}

		stops = append(stops, shared.RouteStop{
			Position: len(stops),
			Waypoint: input.Intermediaries[index],
		})
	}

	stops = append(stops, shared.RouteStop{Position: len(stops), Waypoint: input.Destination()})

	// Metrics is optional in the response.
	distanceKm := 0.0
	if route.Metrics != nil {
		distanceKm = route.Metrics.TravelDistanceMeters / 1000.0
	}

	return shared.RouteOutput{Stops: stops, TotalDistanceInKilometers: distanceKm}, nil
}
