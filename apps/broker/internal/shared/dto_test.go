package shared

import (
	"testing"

	"github.com/gin-gonic/gin/binding"
)

func inputWith(pickup, delivery, start Point) OptimizationRequestInput {
	return OptimizationRequestInput{
		Shipments: []Shipment{{ID: "s1", Pickup: pickup, Delivery: delivery}},
		Vehicles:  []Vehicle{{ID: "v1", Start: start}},
	}
}

func TestOptimizationInputAcceptsCoordinatesOnTheZeroMeridianAndEquator(t *testing.T) {
	saoPaulo := Point{Latitude: -23.55, Longitude: -46.63}

	tests := []struct {
		name  string
		point Point
	}{
		{"equator: latitude is zero", Point{Latitude: 0, Longitude: -46.63}},
		{"greenwich: longitude is zero", Point{Latitude: 51.47, Longitude: 0}},
		{"null island: both zero", Point{Latitude: 0, Longitude: 0}},
		{"ordinary coordinates", saoPaulo},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			input := inputWith(tt.point, saoPaulo, saoPaulo)

			if err := binding.Validator.ValidateStruct(&input); err != nil {
				t.Errorf("expected a valid coordinate to be accepted, got %v", err)
			}
		})
	}
}

func TestOptimizationInputRejectsOutOfRangeCoordinates(t *testing.T) {
	saoPaulo := Point{Latitude: -23.55, Longitude: -46.63}

	tests := []struct {
		name  string
		point Point
	}{
		{"latitude above 90", Point{Latitude: 91, Longitude: 0}},
		{"latitude below -90", Point{Latitude: -91, Longitude: 0}},
		{"longitude above 180", Point{Latitude: 0, Longitude: 181}},
		{"longitude below -180", Point{Latitude: 0, Longitude: -181}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			input := inputWith(tt.point, saoPaulo, saoPaulo)

			if err := binding.Validator.ValidateStruct(&input); err == nil {
				t.Error("expected an out-of-range coordinate to be rejected")
			}
		})
	}
}

// Proves the nested rules actually run for elements of the slices, rather
// than only for top-level fields.
func TestOptimizationInputValidatesInsideSlices(t *testing.T) {
	saoPaulo := Point{Latitude: -23.55, Longitude: -46.63}

	t.Run("bad coordinate nested in a shipment", func(t *testing.T) {
		input := inputWith(Point{Latitude: 91, Longitude: 0}, saoPaulo, saoPaulo)

		if err := binding.Validator.ValidateStruct(&input); err == nil {
			t.Error("expected validation to reach into the shipment slice")
		}
	})

	t.Run("missing shipment id", func(t *testing.T) {
		input := inputWith(saoPaulo, saoPaulo, saoPaulo)
		input.Shipments[0].ID = ""

		if err := binding.Validator.ValidateStruct(&input); err == nil {
			t.Error("expected a shipment with no id to be rejected")
		}
	})
}

func TestOptimizationInputRequiresShipmentsAndVehicles(t *testing.T) {
	saoPaulo := Point{Latitude: -23.55, Longitude: -46.63}

	t.Run("no shipments", func(t *testing.T) {
		input := inputWith(saoPaulo, saoPaulo, saoPaulo)
		input.Shipments = nil

		if err := binding.Validator.ValidateStruct(&input); err == nil {
			t.Error("expected an input with no shipments to be rejected")
		}
	})

	t.Run("no vehicles", func(t *testing.T) {
		input := inputWith(saoPaulo, saoPaulo, saoPaulo)
		input.Vehicles = nil

		if err := binding.Validator.ValidateStruct(&input); err == nil {
			t.Error("expected an input with no vehicles to be rejected")
		}
	})
}

// Pins a KNOWN GAP so it stays visible.
//
// `required` on a struct value is a no-op in this validator — it never
// fails, not even for the zero struct — so an omitted `start` arrives as
// (0, 0) and is accepted, since that is a legitimate coordinate. Closing
// the gap means making Start a *Point, which ripples into every vendor
// client. If this test ever starts failing, the gap was closed and the test
// should be inverted rather than deleted.
func TestVehicleStartCannotDetectAnOmittedStart(t *testing.T) {
	saoPaulo := Point{Latitude: -23.55, Longitude: -46.63}
	input := inputWith(saoPaulo, saoPaulo, Point{Latitude: 0, Longitude: 0})

	if err := binding.Validator.ValidateStruct(&input); err != nil {
		t.Errorf("known gap changed — a zero Start is now rejected: %v", err)
	}
}

// End is optional by design: every vendor client treats nil as "return to
// where the vehicle started".
func TestVehicleEndIsOptional(t *testing.T) {
	saoPaulo := Point{Latitude: -23.55, Longitude: -46.63}
	input := inputWith(saoPaulo, saoPaulo, saoPaulo)

	if input.Vehicles[0].End != nil {
		t.Fatal("expected the fixture to leave End unset")
	}
	if err := binding.Validator.ValidateStruct(&input); err != nil {
		t.Errorf("expected a vehicle with no explicit end to be accepted, got %v", err)
	}
}
