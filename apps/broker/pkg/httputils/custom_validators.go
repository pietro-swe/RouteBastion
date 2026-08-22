package httputils

import (
	"github.com/go-playground/validator/v10"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/db/generated"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
)

func IsCargoKindValid(fl validator.FieldLevel) bool {
	cargoKind := fl.Field().String()
	switch generated.CargoKind(cargoKind) {
	case generated.CargoKindBulkCargo,
		generated.CargoKindContainerizedCargo,
		generated.CargoKindRefrigeratedCargo,
		generated.CargoKindDryCargo,
		generated.CargoKindAliveCargo,
		generated.CargoKindDangerousCargo,
		generated.CargoKindFragileCargo,
		generated.CargoKindIndivisibleAndExceptionalCargo,
		generated.CargoKindVehicleCargo:
		return true
	}

	return false
}

// RegisterWaypointValidation installs the rule that tags cannot express: a
// waypoint must carry exactly one of its two forms.
func RegisterWaypointValidation(v *validator.Validate) {
	v.RegisterStructValidation(validateWaypoint, shared.Waypoint{})
}

func validateWaypoint(sl validator.StructLevel) {
	waypoint := sl.Current().Interface().(shared.Waypoint)

	_, _, hasCoordinates := waypoint.Coordinates()
	_, hasAddress := waypoint.TextualAddress()

	switch {
	case hasCoordinates && hasAddress:
		sl.ReportError(waypoint.Address, "address", "Address", "excluded_with_coordinates", "")
	case !hasCoordinates && !hasAddress:
		// Covers a half-given coordinate too: latitude without longitude
		// leaves the waypoint with neither complete form.
		sl.ReportError(waypoint.Latitude, "latitude", "Latitude", "coordinates_or_address", "")
	}
}
