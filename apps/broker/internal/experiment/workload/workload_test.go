package workload

import (
	"reflect"
	"testing"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

func baseConfig() Config {
	return Config{
		Count:               50,
		MinWaypoints:        5,
		MaxWaypoints:        40,
		TextualAddressShare: 0.5,
		MinimumSLA:          99,
		Weights:             engine.Weights{Price: 0.5, Latency: 0.5},
	}
}

func equal(a, b []Request) bool {
	return reflect.DeepEqual(a, b)
}

func TestGenerateProducesExactlyTheConfiguredCount(t *testing.T) {
	cfg := baseConfig()
	cfg.Count = 37

	got := New(cfg, 1).Generate()

	if len(got) != 37 {
		t.Errorf("Generate() produced %d requests, want %d", len(got), cfg.Count)
	}
}

func TestGenerateRepeatsExactlyForTheSameSeedAndConfig(t *testing.T) {
	first := New(baseConfig(), 42).Generate()
	second := New(baseConfig(), 42).Generate()

	if !equal(first, second) {
		t.Error("two generators with the same seed and config produced different workloads")
	}
}

// TestGenerateDivergesForADifferentSeed is what keeps the reproducibility test
// above honest: a generator that ignored its seed entirely would satisfy that
// one and still be useless.
func TestGenerateDivergesForADifferentSeed(t *testing.T) {
	first := New(baseConfig(), 42).Generate()
	second := New(baseConfig(), 43).Generate()

	if equal(first, second) {
		t.Error("two generators with different seeds produced identical workloads — the seed is not used")
	}
}

func TestWaypointCountsStayWithinTheConfiguredBounds(t *testing.T) {
	cfg := baseConfig()
	cfg.MinWaypoints = 10
	cfg.MaxWaypoints = 20

	for _, request := range New(cfg, 7).Generate() {
		count := request.Input.WaypointsCount
		if count < cfg.MinWaypoints || count > cfg.MaxWaypoints {
			t.Fatalf(
				"request %s has %d waypoints, outside the configured [%d, %d]",
				request.ID, count, cfg.MinWaypoints, cfg.MaxWaypoints,
			)
		}
	}
}

func TestATextualAddressShareOfZeroProducesNoAddressRequests(t *testing.T) {
	cfg := baseConfig()
	cfg.TextualAddressShare = 0

	for _, request := range New(cfg, 7).Generate() {
		if request.Input.RequiresTextualAddress {
			t.Fatalf("request %s requires a textual address at a share of 0", request.ID)
		}
	}
}

func TestATextualAddressShareOfOneProducesOnlyAddressRequests(t *testing.T) {
	cfg := baseConfig()
	cfg.TextualAddressShare = 1

	for _, request := range New(cfg, 7).Generate() {
		if !request.Input.RequiresTextualAddress {
			t.Fatalf("request %s does not require a textual address at a share of 1", request.ID)
		}
	}
}

// TestConfigCanGenerateTheRequestNoVendorCanServe pins the ceiling of
// brokerage: a route above the synchronous waypoint limit that also carries a
// textual address is impossible for the real pool, since one provider refuses
// the size and the other refuses the address. The coverage experiment needs to
// be able to produce it, and to count it rather than treat it as a fault.
func TestConfigCanGenerateTheRequestNoVendorCanServe(t *testing.T) {
	cfg := baseConfig()
	cfg.MinWaypoints = 30
	cfg.MaxWaypoints = 30
	cfg.TextualAddressShare = 1

	requests := New(cfg, 7).Generate()
	if len(requests) == 0 {
		t.Fatal("Generate() produced nothing")
	}

	for _, request := range requests {
		if request.Input.WaypointsCount <= 25 || !request.Input.RequiresTextualAddress {
			t.Fatalf(
				"request %s is servable: %d waypoints, textual address %v",
				request.ID, request.Input.WaypointsCount, request.Input.RequiresTextualAddress,
			)
		}
	}
}

func TestSubSeedRepeatsForTheSameRepetition(t *testing.T) {
	seed, repetition := int64(42), 3

	first := SubSeed(seed, repetition)
	second := SubSeed(seed, repetition)

	if first != second {
		t.Errorf("SubSeed(%d, %d) returned %d then %d — it is not deterministic", seed, repetition, first, second)
	}
}

func TestSubSeedGivesEachRepetitionADifferentSeed(t *testing.T) {
	if SubSeed(42, 0) == SubSeed(42, 1) {
		t.Error("two repetitions of the same run share a seed — they would not be independent samples")
	}
}

// TestSubSeedDoesNotLetARepetitionCollideWithAnotherRun is the trap a plain
// addition would fall into: repetition 1 of seed 1 must not be repetition 0 of
// seed 2, or two runs meant to be independent would share data.
func TestSubSeedDoesNotLetARepetitionCollideWithAnotherRun(t *testing.T) {
	if SubSeed(1, 1) == SubSeed(2, 0) {
		t.Error("SubSeed(1, 1) collides with SubSeed(2, 0) — the derivation is a plain offset")
	}
}
