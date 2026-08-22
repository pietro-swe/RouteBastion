package vendorrouter

import (
	"context"
	"math"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
)

// FakeRouteOptimizer solves the route in process with a nearest-neighbour
// walk. It exists so the whole loop can be exercised without Google
// credentials — the routes it returns are its own invention.
type FakeRouteOptimizer struct{}

func NewFakeRouteOptimizer() *FakeRouteOptimizer {
	return &FakeRouteOptimizer{}
}

func (f *FakeRouteOptimizer) Name() string { return AdapterFake }

func (f *FakeRouteOptimizer) OptimizeSync(
	_ context.Context,
	input shared.RouteRequestInput,
) (shared.RouteOutput, error) {
	if len(input.Intermediaries) == 0 {
		return shared.RouteOutput{}, newUnsupportedOperationError(
			AdapterFake, "at least one intermediary is required")
	}

	// There is no geocoder in process, so an address cannot be turned into
	// a position to measure distances from.
	if input.UsesTextualAddress() {
		return shared.RouteOutput{}, newUnsupportedOperationError(
			AdapterFake, "textual addresses are not supported; every waypoint must be a coordinate")
	}

	start := input.Start
	destination := input.Destination()

	stops := make([]shared.RouteStop, 0, len(input.Intermediaries)+2)
	stops = append(stops, shared.RouteStop{Position: 0, Waypoint: start})

	visited := make([]bool, len(input.Intermediaries))
	current := start
	total := 0.0

	for range input.Intermediaries {
		nearest := -1
		nearestDistance := math.MaxFloat64

		for i, candidate := range input.Intermediaries {
			if visited[i] {
				continue
			}

			if distance := between(current, candidate); distance < nearestDistance {
				nearest, nearestDistance = i, distance
			}
		}

		visited[nearest] = true
		total += nearestDistance
		current = input.Intermediaries[nearest]

		stops = append(stops, shared.RouteStop{
			Position: len(stops),
			Waypoint: current,
		})
	}

	total += between(current, destination)
	stops = append(stops, shared.RouteStop{Position: len(stops), Waypoint: destination})

	return shared.RouteOutput{Stops: stops, TotalDistanceInKilometers: total}, nil
}

func between(from, to shared.Waypoint) float64 {
	fromLat, fromLng, _ := from.Coordinates()
	toLat, toLng, _ := to.Coordinates()

	return haversineDistance(fromLat, fromLng, toLat, toLng)
}

func haversineDistance(lat1, lon1, lat2, lon2 float64) float64 {
	const R = 6371 // Earth radius in km

	dLat := degreesToRadians(lat2 - lat1)
	dLon := degreesToRadians(lon2 - lon1)

	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(degreesToRadians(lat1))*math.Cos(degreesToRadians(lat2))*
			math.Sin(dLon/2)*math.Sin(dLon/2)

	c := 2 * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))
	return R * c
}

func degreesToRadians(deg float64) float64 {
	return deg * math.Pi / 180
}
