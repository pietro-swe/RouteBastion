package manifest

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/snapshot"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/workload"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

const (
	seededID   = "vendor-seeded"
	unseededID = "vendor-unseeded"
)

func vendor(id string) map[string]any {
	return map[string]any{
		"id":                     id,
		"name":                   "Vendor " + id,
		"adapter":                "google-routes",
		"connectionMethod":       "HTTP",
		"connectionUrl":          "https://" + id + ".example",
		"supportsAsync":          false,
		"supportsTextualAddress": true,
		"maxSyncWaypoints":       25,
		"maxAsyncWaypoints":      0,
		"priceType":              "PER_REQUEST",
		"price":                  1.5,
		"sla":                    99.9,
		"securityCertificates":   []string{"SOC2"},
	}
}

// loadSnapshot seeds only one of the two vendors, so the manifest has to keep
// "seeded" and "never seeded" apart.
func loadSnapshot(t *testing.T) *snapshot.Snapshot {
	t.Helper()

	envelope, err := json.Marshal(map[string]any{
		"version":     1,
		"publishedAt": "2026-08-26T14:03:11.482Z",
		"vendors":     []map[string]any{vendor(seededID), vendor(unseededID)},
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
	seed := `{"` + seededID + `": {"latencyMs": 120}}`
	if err := os.WriteFile(telemetryPath, []byte(seed), 0o600); err != nil {
		t.Fatalf("could not write the telemetry: %v", err)
	}

	snap, err := snapshot.Load(cataloguePath, telemetryPath)
	if err != nil {
		t.Fatalf("Load failed: %v", err)
	}
	return snap
}

func params(t *testing.T) Params {
	t.Helper()

	return Params{
		StartedAt:    time.Date(2026, 9, 3, 14, 30, 0, 0, time.UTC),
		Snapshot:     loadSnapshot(t),
		RunID:        "run-coverage-1",
		Mode:         "coverage",
		Commit:       "abc123",
		WorkloadSeed: 42,
		PolicySeed:   99,
		Repetitions:  10,
		WorkloadConfig: workload.Config{
			Count:               500,
			MinWaypoints:        5,
			MaxWaypoints:        40,
			TextualAddressShare: 0.3,
			Weights:             engine.Weights{Price: 1},
		},
	}
}

func TestTheManifestCarriesEverythingNeededToRerunTheExperiment(t *testing.T) {
	p := params(t)
	m := New(p)

	if m.RunID != "run-coverage-1" {
		t.Errorf("RunID = %q, want %q", m.RunID, "run-coverage-1")
	}
	if m.Mode != "coverage" {
		t.Errorf("Mode = %q, want %q", m.Mode, "coverage")
	}
	if m.Commit != "abc123" {
		t.Errorf("Commit = %q, want %q", m.Commit, "abc123")
	}
	if m.WorkloadSeed != 42 {
		t.Errorf("WorkloadSeed = %d, want 42", m.WorkloadSeed)
	}
	if m.PolicySeed != 99 {
		t.Errorf("PolicySeed = %d, want 99", m.PolicySeed)
	}
	if m.Repetitions != 10 {
		t.Errorf("Repetitions = %d, want 10", m.Repetitions)
	}
	if !m.StartedAt.Equal(p.StartedAt) {
		t.Errorf("StartedAt = %v, want %v", m.StartedAt, p.StartedAt)
	}
	if m.WorkloadConfig.Count != 500 || m.WorkloadConfig.TextualAddressShare != 0.3 {
		t.Errorf("WorkloadConfig = %+v, want the config the run used", m.WorkloadConfig)
	}
}

func TestTheManifestCarriesEachFileDigestSeparately(t *testing.T) {
	p := params(t)
	m := New(p)

	if m.CatalogueSHA256 != p.Snapshot.CatalogueSHA256 {
		t.Errorf("CatalogueSHA256 = %q, want the snapshot's %q", m.CatalogueSHA256, p.Snapshot.CatalogueSHA256)
	}
	if m.TelemetrySHA256 != p.Snapshot.TelemetrySHA256 {
		t.Errorf("TelemetrySHA256 = %q, want the snapshot's %q", m.TelemetrySHA256, p.Snapshot.TelemetrySHA256)
	}
	if m.CatalogueSHA256 == m.TelemetrySHA256 {
		t.Error("the two digests are equal — the manifest is not separating the files")
	}
}

// TestAnUnseededVendorIsListedWithNoSampleRatherThanOmitted is EXP-04 at the
// manifest layer. The engine's scorecard reports a criterion's value but never
// whether it had a sample, so an unseeded vendor scored neutral looks the same
// as one observed at zero. Listing every vendor, with nulls where nothing was
// seeded, is what lets the analysis tell them apart.
func TestAnUnseededVendorIsListedWithNoSampleRatherThanOmitted(t *testing.T) {
	m := New(params(t))

	seeded, listed := m.TelemetrySeed[seededID]
	if !listed {
		t.Fatalf("%s is missing from TelemetrySeed", seededID)
	}
	if seeded.LatencyMs == nil || *seeded.LatencyMs != 120 {
		t.Errorf("%s LatencyMs = %v, want 120", seededID, seeded.LatencyMs)
	}
	if seeded.NetworkHops != nil {
		t.Errorf("%s NetworkHops = %v, want null — no hop sample was seeded", seededID, *seeded.NetworkHops)
	}

	unseeded, listed := m.TelemetrySeed[unseededID]
	if !listed {
		t.Fatalf("%s is missing from TelemetrySeed; an unseeded vendor must be listed, not omitted", unseededID)
	}
	if unseeded.LatencyMs != nil {
		t.Errorf("%s LatencyMs = %v, want null — it was never seeded", unseededID, *unseeded.LatencyMs)
	}
}

func TestWriteProducesAManifestThatDecodesBack(t *testing.T) {
	path := filepath.Join(t.TempDir(), "manifest.json")

	if err := Write(path, New(params(t))); err != nil {
		t.Fatalf("Write failed: %v", err)
	}

	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("could not read the manifest back: %v", err)
	}

	var decoded Manifest
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("the manifest is not valid JSON: %v", err)
	}

	if decoded.RunID != "run-coverage-1" {
		t.Errorf("decoded RunID = %q, want %q", decoded.RunID, "run-coverage-1")
	}
	if decoded.WorkloadSeed != 42 {
		t.Errorf("decoded WorkloadSeed = %d, want 42", decoded.WorkloadSeed)
	}

	unseeded, listed := decoded.TelemetrySeed[unseededID]
	if !listed || unseeded.LatencyMs != nil {
		t.Errorf("decoded TelemetrySeed[%s] = %+v, want it present with a null latency", unseededID, unseeded)
	}
}

func TestWriteFailsWhenTheDirectoryDoesNotExist(t *testing.T) {
	path := filepath.Join(t.TempDir(), "absent", "manifest.json")

	if err := Write(path, New(params(t))); err == nil {
		t.Fatal("Write succeeded into a directory that does not exist, want an error")
	}
}

func TestRevisionAlwaysReportsSomething(t *testing.T) {
	if Revision() == "" {
		t.Error("Revision() is empty; it must report a commit or the literal \"unknown\"")
	}
}
