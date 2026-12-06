package runner

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/snapshot"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/workload"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

const (
	routesID = "vendor-routes"
	fleetID  = "vendor-fleet"
)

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

func loadSnapshot(t *testing.T) *snapshot.Snapshot {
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
	seed := `{"` + routesID + `": {"latencyMs": 140}, "` + fleetID + `": {"latencyMs": 380}}`
	if err := os.WriteFile(telemetryPath, []byte(seed), 0o600); err != nil {
		t.Fatalf("could not write the telemetry: %v", err)
	}

	snap, err := snapshot.Load(cataloguePath, telemetryPath)
	if err != nil {
		t.Fatalf("Load failed: %v", err)
	}
	return snap
}

func config(t *testing.T, outDir string) Config {
	t.Helper()

	return Config{
		Snapshot:     loadSnapshot(t),
		RunID:        "run-1",
		OutDir:       outDir,
		WorkloadSeed: 42,
		PolicySeed:   99,
		Repetitions:  2,
		Workload: workload.Config{
			Count:               12,
			MinWaypoints:        5,
			MaxWaypoints:        40,
			TextualAddressShare: 0.5,
			Weights:             engine.Weights{Price: 1},
		},
	}
}

func run(t *testing.T, cfg Config) Summary {
	t.Helper()

	summary, err := RunCoverage(context.Background(), cfg)
	if err != nil {
		t.Fatalf("RunCoverage failed: %v", err)
	}
	return summary
}

func readRecords(t *testing.T, path string) []map[string]any {
	t.Helper()

	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("could not read the records: %v", err)
	}

	records := []map[string]any{}
	for _, line := range strings.Split(strings.TrimRight(string(raw), "\n"), "\n") {
		var decoded map[string]any
		if err := json.Unmarshal([]byte(line), &decoded); err != nil {
			t.Fatalf("record line is not valid JSON: %v\nline: %s", err, line)
		}
		records = append(records, decoded)
	}
	return records
}

// TestEveryPolicySeesTheIdenticalWorkload is what makes a coverage comparison
// mean anything: if each policy drew its own requests, a difference in
// coverage could be a difference in workload instead of in decision.
func TestEveryPolicySeesTheIdenticalWorkload(t *testing.T) {
	cfg := config(t, t.TempDir())
	summary := run(t, cfg)

	byPolicy := map[string][]string{}
	for _, rec := range readRecords(t, summary.RecordsPath) {
		if rec["repetition"] != float64(0) {
			continue
		}
		policyName, _ := rec["policy"].(string)
		requestID, _ := rec["requestId"].(string)
		byPolicy[policyName] = append(byPolicy[policyName], requestID)
	}

	if len(byPolicy) != 4 {
		t.Fatalf("saw %d policies, want 4 (broker, two fixed, random)", len(byPolicy))
	}

	var reference []string
	for policyName, requestIDs := range byPolicy {
		if reference == nil {
			reference = requestIDs
			continue
		}
		if len(requestIDs) != len(reference) {
			t.Fatalf("policy %s saw %d requests, want %d", policyName, len(requestIDs), len(reference))
		}
		for i := range reference {
			if requestIDs[i] != reference[i] {
				t.Fatalf("policy %s saw request %s where the others saw %s", policyName, requestIDs[i], reference[i])
			}
		}
	}
}

// TestTwoRunsOfTheSameSeedProduceIdenticalRecords is EXP-07. The manifest is
// deliberately excluded: it carries the wall-clock start time, so only the
// decision records can be byte-identical.
func TestTwoRunsOfTheSameSeedProduceIdenticalRecords(t *testing.T) {
	first := run(t, config(t, t.TempDir()))
	second := run(t, config(t, t.TempDir()))

	firstBytes, err := os.ReadFile(first.RecordsPath)
	if err != nil {
		t.Fatalf("could not read the first run: %v", err)
	}
	secondBytes, err := os.ReadFile(second.RecordsPath)
	if err != nil {
		t.Fatalf("could not read the second run: %v", err)
	}

	if !bytes.Equal(firstBytes, secondBytes) {
		t.Error("two runs of the same seed produced different decision records")
	}
}

// TestADifferentSeedProducesDifferentRecords keeps the reproducibility test
// honest: a runner that ignored the seed would satisfy that one too.
func TestADifferentSeedProducesDifferentRecords(t *testing.T) {
	first := run(t, config(t, t.TempDir()))

	other := config(t, t.TempDir())
	other.WorkloadSeed = 43
	second := run(t, other)

	firstBytes, err := os.ReadFile(first.RecordsPath)
	if err != nil {
		t.Fatalf("could not read the first run: %v", err)
	}
	secondBytes, err := os.ReadFile(second.RecordsPath)
	if err != nil {
		t.Fatalf("could not read the second run: %v", err)
	}

	if bytes.Equal(firstBytes, secondBytes) {
		t.Error("two different workload seeds produced identical records — the seed is not used")
	}
}

// TestEachRepetitionDrawsItsOwnWorkload is EXP-24: repetitions exist to be
// independent samples, so they must not be a repeat of the same requests.
func TestEachRepetitionDrawsItsOwnWorkload(t *testing.T) {
	summary := run(t, config(t, t.TempDir()))

	waypointsByRepetition := map[float64][]float64{}
	for _, rec := range readRecords(t, summary.RecordsPath) {
		if rec["policy"] != "broker" {
			continue
		}
		repetition, _ := rec["repetition"].(float64)
		count, _ := rec["waypointsCount"].(float64)
		waypointsByRepetition[repetition] = append(waypointsByRepetition[repetition], count)
	}

	if len(waypointsByRepetition) != 2 {
		t.Fatalf("saw %d repetitions, want 2", len(waypointsByRepetition))
	}

	first, second := waypointsByRepetition[0], waypointsByRepetition[1]
	identical := len(first) == len(second)
	for i := range first {
		if identical && first[i] != second[i] {
			identical = false
		}
	}
	if identical {
		t.Error("both repetitions drew the same waypoint counts — they are not independent samples")
	}
}

func TestExistingResultsAreNotOverwrittenWithoutForce(t *testing.T) {
	outDir := t.TempDir()
	run(t, config(t, outDir))

	_, err := RunCoverage(context.Background(), config(t, outDir))
	if err == nil {
		t.Fatal("a second run overwrote existing results without Force")
	}
	if !strings.Contains(err.Error(), "Force") {
		t.Errorf("error %q does not tell the caller how to overwrite", err)
	}
}

func TestForceOverwritesExistingResults(t *testing.T) {
	outDir := t.TempDir()
	run(t, config(t, outDir))

	forced := config(t, outDir)
	forced.Force = true

	if _, err := RunCoverage(context.Background(), forced); err != nil {
		t.Fatalf("Force did not overwrite existing results: %v", err)
	}
}

// TestARequestNoVendorCanServeIsCountedNotRaised pins the ceiling of
// brokerage: the run completes and records the outcome instead of failing.
func TestARequestNoVendorCanServeIsCountedNotRaised(t *testing.T) {
	cfg := config(t, t.TempDir())
	cfg.Workload.MinWaypoints = 30
	cfg.Workload.MaxWaypoints = 30
	cfg.Workload.TextualAddressShare = 1

	summary := run(t, cfg)

	for _, rec := range readRecords(t, summary.RecordsPath) {
		if rec["served"] != false {
			t.Fatalf("policy %v served an impossible request", rec["policy"])
		}
		if rec["failure"] == nil || rec["failure"] == "" {
			t.Fatalf("policy %v recorded no reason for the empty selection", rec["policy"])
		}
	}
}

func TestTheRunWritesOneRecordPerPolicyPerRequestPerRepetition(t *testing.T) {
	cfg := config(t, t.TempDir())
	summary := run(t, cfg)

	const policies = 4
	want := cfg.Repetitions * policies * cfg.Workload.Count

	if summary.Records != want {
		t.Errorf("Records = %d, want %d", summary.Records, want)
	}
	if got := len(readRecords(t, summary.RecordsPath)); got != want {
		t.Errorf("the file holds %d records, want %d", got, want)
	}
}

func TestTheRunWritesTheManifestBesideTheRecords(t *testing.T) {
	summary := run(t, config(t, t.TempDir()))

	raw, err := os.ReadFile(summary.ManifestPath)
	if err != nil {
		t.Fatalf("could not read the manifest: %v", err)
	}

	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("the manifest is not valid JSON: %v", err)
	}
	if decoded["mode"] != "coverage" {
		t.Errorf("mode = %v, want %q", decoded["mode"], "coverage")
	}
	if decoded["workloadSeed"] != float64(42) {
		t.Errorf("workloadSeed = %v, want 42", decoded["workloadSeed"])
	}
}
