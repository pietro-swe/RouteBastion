package workload

import (
	"math"
	"os"
	"path/filepath"
	"testing"
)

func writeDistribution(t *testing.T, contents string) string {
	t.Helper()

	path := filepath.Join(t.TempDir(), "distribution.json")
	if err := os.WriteFile(path, []byte(contents), 0o600); err != nil {
		t.Fatalf("writing fixture: %v", err)
	}
	return path
}

const validDistribution = `{
  "source": "test",
  "derivation": "hand written",
  "routesDerived": 3,
  "bins": [
    {"waypoints": 10, "weight": 0.25},
    {"waypoints": 30, "weight": 0.75}
  ]
}`

func TestLoadDistributionReadsBinsAndProvenance(t *testing.T) {
	file, err := LoadDistribution(writeDistribution(t, validDistribution))
	if err != nil {
		t.Fatalf("LoadDistribution() returned %v", err)
	}

	if file.Source != "test" {
		t.Errorf("Source = %q, want %q", file.Source, "test")
	}
	if len(file.Bins) != 2 {
		t.Fatalf("got %d bins, want 2", len(file.Bins))
	}
	if file.Bins[1].Waypoints != 30 || file.Bins[1].Weight != 0.75 {
		t.Errorf("second bin = %+v, want {30 0.75}", file.Bins[1])
	}
}

func TestLoadDistributionRejectsFilesThatWouldSilentlyDegrade(t *testing.T) {
	cases := map[string]string{
		"no bins":         `{"source": "test", "derivation": "d", "routesDerived": 0, "bins": []}`,
		"no source":       `{"source": "", "derivation": "d", "routesDerived": 1, "bins": [{"waypoints": 5, "weight": 1}]}`,
		"negative count":  `{"source": "t", "derivation": "d", "routesDerived": 1, "bins": [{"waypoints": -1, "weight": 1}]}`,
		"negative weight": `{"source": "t", "derivation": "d", "routesDerived": 1, "bins": [{"waypoints": 5, "weight": -1}]}`,
		"zero weight":     `{"source": "t", "derivation": "d", "routesDerived": 1, "bins": [{"waypoints": 5, "weight": 0}]}`,
		"unknown field":   `{"source": "t", "derivation": "d", "routesDerived": 1, "shape": "normal", "bins": [{"waypoints": 5, "weight": 1}]}`,
	}

	for name, contents := range cases {
		t.Run(name, func(t *testing.T) {
			if _, err := LoadDistribution(writeDistribution(t, contents)); err == nil {
				t.Error("LoadDistribution() accepted a file it should have rejected")
			}
		})
	}
}

func TestGenerateDrawsOnlyFromTheDistributionsSupport(t *testing.T) {
	cfg := baseConfig()
	cfg.Count = 2000
	cfg.WaypointDistribution = []WaypointBin{
		{Waypoints: 10, Weight: 0.25},
		{Waypoints: 30, Weight: 0.75},
	}

	for _, request := range New(cfg, 7).Generate() {
		if request.Input.WaypointsCount != 10 && request.Input.WaypointsCount != 30 {
			t.Fatalf("drew %d waypoints, which is outside the distribution's support", request.Input.WaypointsCount)
		}
	}
}

// TestGenerateReproducesTheDistributionsShape is what makes the support test
// above meaningful: always returning the first bin would satisfy that one.
func TestGenerateReproducesTheDistributionsShape(t *testing.T) {
	cfg := baseConfig()
	cfg.Count = 20000
	cfg.WaypointDistribution = []WaypointBin{
		{Waypoints: 10, Weight: 0.25},
		{Waypoints: 30, Weight: 0.75},
	}

	thirty := 0
	for _, request := range New(cfg, 7).Generate() {
		if request.Input.WaypointsCount == 30 {
			thirty++
		}
	}

	share := float64(thirty) / float64(cfg.Count)
	if math.Abs(share-0.75) > 0.02 {
		t.Errorf("share of 30-waypoint requests = %.4f, want 0.75 within 0.02", share)
	}
}

// TestGenerateIgnoresTheUniformBoundsWhenADistributionIsSet guards the
// precedence rule the Config comment states: a leftover MinWaypoints must not
// leak into a distribution-driven run.
func TestGenerateIgnoresTheUniformBoundsWhenADistributionIsSet(t *testing.T) {
	cfg := baseConfig()
	cfg.Count = 500
	cfg.MinWaypoints = 100
	cfg.MaxWaypoints = 200
	cfg.WaypointDistribution = []WaypointBin{{Waypoints: 7, Weight: 1}}

	for _, request := range New(cfg, 3).Generate() {
		if request.Input.WaypointsCount != 7 {
			t.Fatalf("drew %d waypoints, want 7 — the uniform bounds leaked in", request.Input.WaypointsCount)
		}
	}
}

// TestUnnormalizedWeightsAreRescaled covers the derived-distribution case: a
// file whose rounded weights sum to slightly less than 1 must not leave a gap
// at the top of the CDF.
func TestUnnormalizedWeightsAreRescaled(t *testing.T) {
	cfg := baseConfig()
	cfg.Count = 5000
	cfg.WaypointDistribution = []WaypointBin{
		{Waypoints: 1, Weight: 10},
		{Waypoints: 2, Weight: 30},
	}

	two := 0
	for _, request := range New(cfg, 11).Generate() {
		if request.Input.WaypointsCount == 2 {
			two++
		}
	}

	share := float64(two) / float64(cfg.Count)
	if math.Abs(share-0.75) > 0.02 {
		t.Errorf("share of 2-waypoint requests = %.4f, want 0.75 within 0.02", share)
	}
}
