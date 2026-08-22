package shared_test

import (
	"testing"

	"github.com/gin-gonic/gin/binding"
	"github.com/go-playground/validator/v10"
	. "github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/httputils"
)

// The waypoint rule is struct-level, so it has to be registered before any
// of these assertions mean anything.
func TestMain(m *testing.M) {
	if v, ok := binding.Validator.Engine().(*validator.Validate); ok {
		httputils.RegisterWaypointValidation(v)
	}
	m.Run()
}

func ptr[T any](v T) *T { return &v }

func coord(lat, lng float64) Waypoint {
	return Waypoint{Latitude: &lat, Longitude: &lng}
}

func address(a string) Waypoint {
	return Waypoint{Address: &a}
}

func validInput() RouteRequestInput {
	return RouteRequestInput{
		Start:          coord(-23.54, -46.62),
		Intermediaries: []Waypoint{coord(-23.55, -46.63), address("Av. Paulista, 1000")},
	}
}

func TestWaypointAcceptsEitherFormButNotBoth(t *testing.T) {
	lat, lng := -23.55, -46.63
	addr := "Av. Paulista, 1000"

	tests := []struct {
		name     string
		waypoint Waypoint
		valid    bool
	}{
		{"coordinates", Waypoint{Latitude: &lat, Longitude: &lng}, true},
		{"address", Waypoint{Address: &addr}, true},
		{"both forms at once", Waypoint{Latitude: &lat, Longitude: &lng, Address: &addr}, false},
		{"neither form", Waypoint{}, false},
		{"latitude without longitude", Waypoint{Latitude: &lat}, false},
		{"longitude without latitude", Waypoint{Longitude: &lng}, false},
		{"empty address", Waypoint{Address: new(string)}, false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			input := validInput()
			input.Start = tt.waypoint

			err := binding.Validator.ValidateStruct(&input)
			if tt.valid && err != nil {
				t.Errorf("expected the waypoint to be accepted, got %v", err)
			}
			if !tt.valid && err == nil {
				t.Error("expected the waypoint to be rejected")
			}
		})
	}
}

// Zero is the equator and the Greenwich meridian, not a missing value.
func TestWaypointAcceptsZeroCoordinates(t *testing.T) {
	input := validInput()
	input.Start = coord(0, 0)

	if err := binding.Validator.ValidateStruct(&input); err != nil {
		t.Errorf("expected (0, 0) to be a legitimate coordinate, got %v", err)
	}
}

func TestWaypointRejectsOutOfRangeCoordinates(t *testing.T) {
	for _, wp := range []Waypoint{coord(91, 0), coord(-91, 0), coord(0, 181), coord(0, -181)} {
		input := validInput()
		input.Start = wp

		if err := binding.Validator.ValidateStruct(&input); err == nil {
			t.Errorf("expected %v/%v to be rejected as out of range", *wp.Latitude, *wp.Longitude)
		}
	}
}

// The gap that a value-typed Start could never catch.
func TestInputRejectsAMissingStart(t *testing.T) {
	input := validInput()
	input.Start = Waypoint{}

	if err := binding.Validator.ValidateStruct(&input); err == nil {
		t.Error("expected a request with no start to be rejected")
	}
}

// `required` on a slice only rejects nil — a literal `[]` is not nil and
// sails through. `min=1` is what actually demands an element, so both
// shapes are pinned here.
func TestInputRequiresAtLeastOneIntermediary(t *testing.T) {
	tests := []struct {
		name           string
		intermediaries []Waypoint
	}{
		{"absent", nil},
		{"present but empty", []Waypoint{}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			input := validInput()
			input.Intermediaries = tt.intermediaries

			if err := binding.Validator.ValidateStruct(&input); err == nil {
				t.Error("expected a request with no intermediaries to be rejected")
			}
		})
	}
}

func TestInputValidatesInsideTheIntermediariesSlice(t *testing.T) {
	input := validInput()
	input.Intermediaries[1] = Waypoint{} // neither form

	if err := binding.Validator.ValidateStruct(&input); err == nil {
		t.Error("expected validation to reach into the intermediaries slice")
	}
}

func TestEndIsOptional(t *testing.T) {
	input := validInput()

	if input.End != nil {
		t.Fatal("expected the fixture to leave End unset")
	}
	if err := binding.Validator.ValidateStruct(&input); err != nil {
		t.Errorf("expected a request with no end to be accepted, got %v", err)
	}
}

func TestDestinationFallsBackToTheStart(t *testing.T) {
	input := validInput()

	if got := input.Destination(); *got.Latitude != *input.Start.Latitude {
		t.Error("expected a route with no end to finish where it started")
	}

	end := coord(-23.60, -46.70)
	input.End = &end

	if got := input.Destination(); *got.Latitude != -23.60 {
		t.Errorf("expected the explicit end, got %v", *got.Latitude)
	}
}

func TestUsesTextualAddress(t *testing.T) {
	end := address("somewhere")

	tests := []struct {
		name  string
		input RouteRequestInput
		want  bool
	}{
		{
			"all coordinates",
			RouteRequestInput{Start: coord(1, 1), Intermediaries: []Waypoint{coord(2, 2)}},
			false,
		},
		{
			"an intermediary is an address",
			RouteRequestInput{Start: coord(1, 1), Intermediaries: []Waypoint{address("somewhere")}},
			true,
		},
		{
			"the start is an address",
			RouteRequestInput{Start: address("somewhere"), Intermediaries: []Waypoint{coord(2, 2)}},
			true,
		},
		{
			"the end is an address",
			RouteRequestInput{Start: coord(1, 1), Intermediaries: []Waypoint{coord(2, 2)}, End: &end},
			true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := tt.input.UsesTextualAddress(); got != tt.want {
				t.Errorf("expected %v, got %v", tt.want, got)
			}
		})
	}
}

// Every waypoint leaves Normalized() with an ID, so the response can echo
// the caller's own labels without special-casing the ones they omitted.
func TestNormalizedFillsMissingIDsWithTheOriginIndex(t *testing.T) {
	input := RouteRequestInput{
		Start:          coord(0, 0),
		Intermediaries: []Waypoint{{ID: "mine", Latitude: ptr(1.0), Longitude: ptr(1.0)}, coord(2, 2)},
	}

	got := input.Normalized()

	if got.Start.ID != "start" {
		t.Errorf("expected the start to be labelled \"start\", got %q", got.Start.ID)
	}
	if got.Intermediaries[0].ID != "mine" {
		t.Errorf("expected the caller's id to survive, got %q", got.Intermediaries[0].ID)
	}
	if got.Intermediaries[1].ID != "1" {
		t.Errorf("expected the origin index as a fallback id, got %q", got.Intermediaries[1].ID)
	}

	if input.Intermediaries[1].ID != "" {
		t.Error("Normalized must not mutate the caller's input")
	}
}
