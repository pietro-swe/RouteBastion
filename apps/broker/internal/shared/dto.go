package shared

type SaveCustomerInput struct {
	Name               string `json:"name" binding:"required,min=3"`
	BusinessIdentifier string `json:"businessIdentifier" binding:"required,min=1"`
}

type Point struct {
	// The range validators, not `required`: `required` rejects the zero
	// value, which would refuse every coordinate on the equator or the
	// Greenwich meridian. These check the value is a real coordinate.
	Latitude  float64 `json:"latitude" binding:"latitude"`
	Longitude float64 `json:"longitude" binding:"longitude"`
}

type Shipment struct {
	ID       string `json:"id" binding:"required"`
	Pickup   Point
	Delivery Point
}

type Vehicle struct {
	ID string `json:"id" binding:"required"`
	// No `required`: on a struct VALUE the tag is a no-op — the validator
	// never fails it, not even for the zero struct. Keeping it would only
	// promise a check that does not happen.
	//
	// KNOWN GAP: an omitted `start` therefore arrives as (0, 0) and passes,
	// because the coordinate rules accept it as the legitimate place it is.
	// Distinguishing "absent" from "Null Island" needs *Point here, which
	// would ripple into every vendor client.
	Start Point `json:"start"`
	// End is optional: with no explicit end the vehicle returns to Start.
	// Every vendor client already treats nil that way.
	End *Point `json:"end"`
}

type RouteStep struct {
	ShipmentID string        `json:"shipmentID"`
	Kind       RouteStepKind `json:"kind"`
	Location   Point         `json:"location"`
}

type OptimizationRequestInput struct {
	// `dive` is what makes the rules on Shipment, Vehicle and Point run at
	// all: without it the validator stops at the slice and never inspects
	// its elements.
	Shipments []Shipment `json:"shipments" binding:"required,dive"`
	Vehicles  []Vehicle  `json:"vehicles" binding:"required,dive"`
}

type OptimizationRequestOutput struct {
	VehicleID                 string      `json:"vehicleID"`
	Steps                     []RouteStep `json:"steps"`
	TotalDistanceInKilometers float64     `json:"totalDistanceInKilometers"`
}

type GoogleFleetRoutingResponse struct {
	Routes []GoogleRoute `json:"routes"`
}

type GoogleRoute struct {
	VehicleIndex             int           `json:"vehicleIndex"`
	RouteTotalDistanceMeters int           `json:"routeTotalDistanceMeters"`
	Visits                   []GoogleVisit `json:"visits"`
}

type GoogleVisit struct {
	ShipmentIndex int            `json:"shipmentIndex"`
	Type          string         `json:"type"` // "PICKUP" or "DELIVERY"
	Waypoint      GoogleWaypoint `json:"waypoint"`
}

type GoogleWaypoint struct {
	LatLng GoogleLatLng `json:"latLng"`
}

type GoogleLatLng struct {
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
}
