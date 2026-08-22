package shared

import "strconv"

// Waypoint is one place on a route, given EITHER as a coordinate or as a
// free-form textual address — never both, never neither.
//
// Latitude and Longitude are pointers so that an omitted coordinate is
// distinguishable from one that is legitimately zero: latitude 0 is the
// equator and longitude 0 is the Greenwich meridian.
type Waypoint struct {
	// ID is the caller's own label, echoed back in the optimized order.
	// Optional; Normalized fills it with the origin index when absent.
	ID string `json:"id"`

	Latitude  *float64 `json:"latitude" binding:"omitempty,latitude"`
	Longitude *float64 `json:"longitude" binding:"omitempty,longitude"`

	Address *string `json:"address"`
}

// Coordinates reports the waypoint's position, if it was given as one.
func (w Waypoint) Coordinates() (latitude, longitude float64, ok bool) {
	if w.Latitude == nil || w.Longitude == nil {
		return 0, 0, false
	}
	return *w.Latitude, *w.Longitude, true
}

// TextualAddress reports the waypoint's address, if it was given as one.
func (w Waypoint) TextualAddress() (string, bool) {
	if w.Address == nil || *w.Address == "" {
		return "", false
	}
	return *w.Address, true
}

// IsZero reports a waypoint carrying neither form — which is what an
// omitted field unmarshals into.
func (w Waypoint) IsZero() bool {
	_, _, hasCoordinates := w.Coordinates()
	_, hasAddress := w.TextualAddress()

	return !hasCoordinates && !hasAddress
}

// RouteRequestInput is a single route to optimize: a fixed origin, a set of
// stops whose order is the thing being decided, and an optional destination.
//
// With no End the route returns to Start.
type RouteRequestInput struct {
	Start Waypoint `json:"start"`
	// `min=1`, not just `required`: on a slice `required` only rejects nil,
	// so a literal `[]` would sail through. `dive` is what makes the rules
	// on Waypoint run for each element — without it the validator stops at
	// the slice and never inspects what is inside.
	Intermediaries []Waypoint `json:"intermediaries" binding:"required,min=1,dive"`
	End            *Waypoint  `json:"end"`
}

// UsesTextualAddress reports whether any waypoint was given as an address.
//
// This is what decides whether the request needs a provider that supports
// them: Fleet Routing accepts only coordinates and place IDs, so sending it
// an address is a guaranteed refusal the broker can avoid.
func (r RouteRequestInput) UsesTextualAddress() bool {
	if _, isAddress := r.Start.TextualAddress(); isAddress {
		return true
	}
	if r.End != nil {
		if _, isAddress := r.End.TextualAddress(); isAddress {
			return true
		}
	}
	for _, waypoint := range r.Intermediaries {
		if _, isAddress := waypoint.TextualAddress(); isAddress {
			return true
		}
	}
	return false
}

// Destination reports where the route ends: the explicit End when given,
// otherwise back at Start.
func (r RouteRequestInput) Destination() Waypoint {
	if r.End != nil {
		return *r.End
	}
	return r.Start
}

// Normalized returns a copy in which every waypoint carries an ID, so the
// response can echo the caller's labels without special-casing the omitted
// ones. The caller's input is left untouched.
func (r RouteRequestInput) Normalized() RouteRequestInput {
	out := r

	out.Start.ID = defaultID(r.Start.ID, "start")

	if r.End != nil {
		end := *r.End
		end.ID = defaultID(end.ID, "end")
		out.End = &end
	}

	out.Intermediaries = make([]Waypoint, len(r.Intermediaries))
	for i, waypoint := range r.Intermediaries {
		waypoint.ID = defaultID(waypoint.ID, strconv.Itoa(i))
		out.Intermediaries[i] = waypoint
	}

	return out
}

func defaultID(id, fallback string) string {
	if id != "" {
		return id
	}
	return fallback
}

// RouteStop is one place in the optimized order, echoing the waypoint as it
// was sent. Nothing is resolved or rewritten: an address goes out as the
// address it came in as.
type RouteStop struct {
	Position int      `json:"position"`
	Waypoint Waypoint `json:"waypoint"`
}

// RouteOutput is the optimized route: the stops in visiting order, starting
// at Start and ending at End (or back at Start).
type RouteOutput struct {
	Stops                     []RouteStop `json:"stops"`
	TotalDistanceInKilometers float64     `json:"totalDistanceInKilometers"`
}
