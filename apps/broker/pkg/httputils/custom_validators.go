package httputils

import (
	"github.com/go-playground/validator/v10"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/db/generated"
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
