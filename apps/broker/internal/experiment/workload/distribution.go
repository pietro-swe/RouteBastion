package workload

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
)

// DistributionFile is the on-disk form of an empirical waypoint distribution.
//
// The provenance fields are not decoration. A distribution derived from a
// public benchmark is only defensible if the file itself says which benchmark
// and by what derivation, and decoding with DisallowUnknownFields means a file
// that drops them fails loudly rather than silently producing numbers with no
// stated origin.
type DistributionFile struct {
	Source     string `json:"source"`
	Derivation string `json:"derivation"`

	Bins []WaypointBin `json:"bins"`

	RoutesDerived int `json:"routesDerived"`
}

// LoadDistribution reads a distribution file and validates it enough that a
// silently wrong workload is not possible: an empty, negative or zero-weight
// distribution would otherwise degrade to a uniform draw without saying so.
func LoadDistribution(path string) (*DistributionFile, error) {
	contents, err := os.ReadFile(path) //nolint:gosec // operator-supplied experiment fixture
	if err != nil {
		return nil, fmt.Errorf("reading waypoint distribution %q: %w", path, err)
	}

	decoder := json.NewDecoder(bytes.NewReader(contents))
	decoder.DisallowUnknownFields()

	var file DistributionFile
	if err := decoder.Decode(&file); err != nil {
		return nil, fmt.Errorf("decoding waypoint distribution %q: %w", path, err)
	}

	if len(file.Bins) == 0 {
		return nil, fmt.Errorf("waypoint distribution %q has no bins", path)
	}
	if file.Source == "" {
		return nil, fmt.Errorf("waypoint distribution %q does not state its source", path)
	}

	total := 0.0
	for _, bin := range file.Bins {
		if bin.Waypoints < 0 {
			return nil, fmt.Errorf("waypoint distribution %q has a negative waypoint count %d", path, bin.Waypoints)
		}
		if bin.Weight < 0 {
			return nil, fmt.Errorf("waypoint distribution %q has a negative weight for %d waypoints", path, bin.Waypoints)
		}
		total += bin.Weight
	}
	if total <= 0 {
		return nil, fmt.Errorf("waypoint distribution %q has no positive weight", path)
	}

	return &file, nil
}
