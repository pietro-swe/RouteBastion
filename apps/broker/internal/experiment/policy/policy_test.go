package policy

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/snapshot"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

const (
	routesID = "vendor-routes"
	fleetID  = "vendor-fleet"
)

// vendor builds a wire entry with the capability profile the experiment cares
// about: one provider takes textual addresses but caps the route size, the
// other takes large routes but cannot express an address. That asymmetry is
// what a broker exists to exploit.
func vendor(id string, textualAddress bool, maxSyncWaypoints int) map[string]any {
	return map[string]any{
		"id":                     id,
		"name":                   "Vendor " + id,
		"adapter":                "google-routes",
		"connectionMethod":       "HTTP",
		"connectionUrl":          "https://" + id + ".example",
		"supportsAsync":          false,
		"supportsTextualAddress": textualAddress,
		"maxSyncWaypoints":       maxSyncWaypoints,
		"maxAsyncWaypoints":      0,
		"priceType":              "PER_REQUEST",
		"price":                  1.5,
		"sla":                    99.9,
		"securityCertificates":   []string{"SOC2"},
	}
}

func loadSnapshot(t *testing.T, telemetry string) *snapshot.Snapshot {
	t.Helper()

	envelope, err := json.Marshal(map[string]any{
		"version":     1,
		"publishedAt": "2026-08-26T14:03:11.482Z",
		"vendors": []map[string]any{
			vendor(routesID, true, 25),
			vendor(fleetID, false, 500),
		},
	})
	if err != nil {
		t.Fatalf("could not build the envelope: %v", err)
	}

	dir := t.TempDir()
	cataloguePath := filepath.Join(dir, "catalogue.json")
	telemetryPath := filepath.Join(dir, "telemetry.json")

	if err := os.WriteFile(cataloguePath, envelope, 0o600); err != nil {
		t.Fatalf("could not write the catalogue: %v", err)
	}
	if err := os.WriteFile(telemetryPath, []byte(telemetry), 0o600); err != nil {
		t.Fatalf("could not write the telemetry: %v", err)
	}

	snap, err := snapshot.Load(cataloguePath, telemetryPath)
	if err != nil {
		t.Fatalf("Load failed: %v", err)
	}
	return snap
}

func engines(t *testing.T, telemetry string) *Engines {
	t.Helper()

	built, err := NewEngines(context.Background(), loadSnapshot(t, telemetry))
	if err != nil {
		t.Fatalf("NewEngines failed: %v", err)
	}
	return built
}

func request(waypoints int64, textualAddress bool) engine.SelectVendorInput {
	return engine.SelectVendorInput{
		Weights:                engine.Weights{Price: 1},
		WaypointsCount:         waypoints,
		RequiresTextualAddress: textualAddress,
	}
}

// largeRoute only the address-blind provider can take; addressRoute only the
// address-speaking one can take.
func largeRoute() engine.SelectVendorInput   { return request(30, false) }
func addressRoute() engine.SelectVendorInput { return request(10, true) }

func TestTheBrokerSelectsFromTheWholePool(t *testing.T) {
	built := engines(t, "{}")

	decision := NewBroker(built.Full).Decide(context.Background(), largeRoute())

	if !decision.Served {
		t.Fatalf("the broker did not serve a large route: %v", decision.Err)
	}
	if decision.VendorID != fleetID {
		t.Errorf("VendorID = %q, want %q — the only vendor that takes 30 waypoints", decision.VendorID, fleetID)
	}
	if decision.Trace == nil {
		t.Error("Trace is nil; the funnel must be recorded for every decision")
	}
}

// TestAFixedBaselineIsTheEngineOverAPoolOfOne pins the design decision that
// makes the baselines honest: they run the same narrowing the broker runs,
// just over a smaller pool.
func TestAFixedBaselineIsTheEngineOverAPoolOfOne(t *testing.T) {
	built := engines(t, "{}")

	decision := NewFixed(fleetID, built.ByVendor[fleetID]).Decide(context.Background(), largeRoute())

	if decision.Trace.PoolSize != 1 {
		t.Errorf("PoolSize = %d, want 1 — a fixed baseline sees only its own vendor", decision.Trace.PoolSize)
	}
	if decision.VendorID != fleetID {
		t.Errorf("VendorID = %q, want %q", decision.VendorID, fleetID)
	}
}

// TestTheBrokerServesWhatEachFixedBaselineRefuses is the coverage thesis in
// miniature: each single provider fails exactly the request the other one
// takes, and the broker takes both.
func TestTheBrokerServesWhatEachFixedBaselineRefuses(t *testing.T) {
	built := engines(t, "{}")
	ctx := context.Background()

	broker := NewBroker(built.Full)
	routes := NewFixed(routesID, built.ByVendor[routesID])
	fleet := NewFixed(fleetID, built.ByVendor[fleetID])

	cases := []struct {
		name    string
		input   engine.SelectVendorInput
		refuses Policy
		accepts Policy
	}{
		{"large route", largeRoute(), routes, fleet},
		{"textual address", addressRoute(), fleet, routes},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			if refused := testCase.refuses.Decide(ctx, testCase.input); refused.Served {
				t.Errorf("%s served a %s, which it cannot express", testCase.refuses.Name(), testCase.name)
			}
			if accepted := testCase.accepts.Decide(ctx, testCase.input); !accepted.Served {
				t.Errorf("%s did not serve a %s: %v", testCase.accepts.Name(), testCase.name, accepted.Err)
			}
			if brokered := broker.Decide(ctx, testCase.input); !brokered.Served {
				t.Errorf("the broker did not serve a %s: %v", testCase.name, brokered.Err)
			}
		})
	}
}

// TestNoPolicyServesTheRequestNoVendorCanServe pins the ceiling of brokerage.
// It must be counted, not raised: the run continues, and the error identifies
// itself as "nobody available" rather than as a fault.
func TestNoPolicyServesTheRequestNoVendorCanServe(t *testing.T) {
	built := engines(t, "{}")
	ctx := context.Background()
	impossible := request(30, true)

	for _, policy := range []Policy{
		NewBroker(built.Full),
		NewFixed(routesID, built.ByVendor[routesID]),
		NewFixed(fleetID, built.ByVendor[fleetID]),
		NewRandom(built, 1),
	} {
		decision := policy.Decide(ctx, impossible)

		if decision.Served {
			t.Errorf("%s served a 30-waypoint route carrying a textual address", policy.Name())
		}
		if !IsNoVendorAvailable(decision.Err) {
			t.Errorf(
				"%s reported %v, want an error identifying itself as no vendor available",
				policy.Name(), decision.Err,
			)
		}
		if decision.Trace == nil {
			t.Errorf("%s returned no trace; the funnel is exactly what explains an empty result", policy.Name())
		}
	}
}

func drawnVendors(t *testing.T, policy Policy, inputs []engine.SelectVendorInput) []string {
	t.Helper()

	drawn := make([]string, 0, len(inputs))
	for _, input := range inputs {
		drawn = append(drawn, policy.Decide(context.Background(), input).VendorID)
	}
	return drawn
}

func sameSequence(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// servable is a request BOTH vendors can take: small enough for the capped
// provider and free of textual addresses for the address-blind one. The draw
// tests use it so the returned vendor id is always the vendor that was drawn,
// never blanked out by a refusal — otherwise the tests would be reading
// outcomes instead of draws.
func servable(waypoints int64) engine.SelectVendorInput { return request(waypoints, false) }

// TestTheRandomPolicyDrawsIndependentlyOfTheWorkload proves the draws come
// from the policy's own seed: two different request sequences, one seed, and
// the same vendors drawn in the same order. If the draw depended on the
// workload, comparing policies across workloads would be meaningless.
func TestTheRandomPolicyDrawsIndependentlyOfTheWorkload(t *testing.T) {
	built := engines(t, "{}")

	oneWorkload := []engine.SelectVendorInput{servable(5), servable(5), servable(5), servable(5)}
	anotherWorkload := []engine.SelectVendorInput{
		servable(7), servable(12), servable(20), servable(3),
	}

	first := drawnVendors(t, NewRandom(built, 99), oneWorkload)
	second := drawnVendors(t, NewRandom(built, 99), anotherWorkload)

	if !sameSequence(first, second) {
		t.Errorf("the same seed drew %v then %v — the draw depends on the workload", first, second)
	}
}

// TestTheRandomPolicyRepeatsAcrossSeparatelyBuiltEngines is the map-ordering
// trap: Go randomizes map iteration, so drawing from an unsorted vendor list
// would make the same seed pick different vendors on different runs.
func TestTheRandomPolicyRepeatsAcrossSeparatelyBuiltEngines(t *testing.T) {
	inputs := []engine.SelectVendorInput{servable(5), servable(5), servable(5), servable(5)}

	first := drawnVendors(t, NewRandom(engines(t, "{}"), 7), inputs)
	second := drawnVendors(t, NewRandom(engines(t, "{}"), 7), inputs)

	if !sameSequence(first, second) {
		t.Errorf("seed 7 drew %v on one build and %v on another — the vendor order is not stable", first, second)
	}
}

func TestTheRandomPolicyDivergesForADifferentSeed(t *testing.T) {
	built := engines(t, "{}")
	inputs := make([]engine.SelectVendorInput, 24)
	for i := range inputs {
		inputs[i] = servable(5)
	}

	first := drawnVendors(t, NewRandom(built, 1), inputs)
	second := drawnVendors(t, NewRandom(built, 2), inputs)

	if sameSequence(first, second) {
		t.Error("two different seeds drew the same vendor sequence — the seed is not used")
	}
}

// TestEveryEngineIsSeededWithTheSnapshotTelemetry guards the ordering trap in
// NewEngines: ObserveLatency returns early for a vendor with no runtime entry,
// so seeding before Initialize would be discarded in silence and every
// candidate would fall back to the neutral score.
func TestEveryEngineIsSeededWithTheSnapshotTelemetry(t *testing.T) {
	built := engines(t, `{"`+routesID+`": {"latencyMs": 140}, "`+fleetID+`": {"latencyMs": 380}}`)

	brokered := NewBroker(built.Full).Decide(context.Background(), addressRoute())
	if len(brokered.Trace.Scores) == 0 {
		t.Fatal("the broker produced no scorecards")
	}
	for _, score := range brokered.Trace.Scores {
		if score.VendorID == routesID && score.LatencyMs != 140 {
			t.Errorf("full pool: %s LatencyMs = %v, want the seeded 140", routesID, score.LatencyMs)
		}
	}

	fixed := NewFixed(fleetID, built.ByVendor[fleetID]).Decide(context.Background(), largeRoute())
	if len(fixed.Trace.Scores) != 1 {
		t.Fatalf("fixed baseline produced %d scorecards, want 1", len(fixed.Trace.Scores))
	}
	if fixed.Trace.Scores[0].LatencyMs != 380 {
		t.Errorf("single-vendor pool: %s LatencyMs = %v, want the seeded 380", fleetID, fixed.Trace.Scores[0].LatencyMs)
	}
}
