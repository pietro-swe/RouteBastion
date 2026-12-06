package runner

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func runTiming(t *testing.T, cfg Config) Summary {
	t.Helper()

	summary, err := RunTiming(context.Background(), cfg)
	if err != nil {
		t.Fatalf("RunTiming failed: %v", err)
	}
	return summary
}

func readSamples(t *testing.T, path string) []TimingSample {
	t.Helper()

	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("could not read the samples: %v", err)
	}

	samples := []TimingSample{}
	for _, line := range strings.Split(strings.TrimRight(string(raw), "\n"), "\n") {
		var sample TimingSample
		if err := json.Unmarshal([]byte(line), &sample); err != nil {
			t.Fatalf("sample line is not valid JSON: %v\nline: %s", err, line)
		}
		samples = append(samples, sample)
	}
	return samples
}

func TestTimingWritesOneSamplePerRequestPerRepetition(t *testing.T) {
	cfg := config(t, t.TempDir())
	summary := runTiming(t, cfg)

	want := cfg.Repetitions * cfg.Workload.Count

	if summary.Records != want {
		t.Errorf("Records = %d, want %d", summary.Records, want)
	}
	if got := len(readSamples(t, summary.RecordsPath)); got != want {
		t.Errorf("the file holds %d samples, want %d", got, want)
	}
}

// TestEachSampleCarriesTheContextItsCostDependsOn is EXP-19: the cost of a
// selection scales with the pool it walks and the route it prices, so an
// aggregate over mixed inputs would hide the relationship the paper reports.
func TestEachSampleCarriesTheContextItsCostDependsOn(t *testing.T) {
	cfg := config(t, t.TempDir())
	summary := runTiming(t, cfg)

	for _, sample := range readSamples(t, summary.RecordsPath) {
		if sample.PoolSize != 2 {
			t.Errorf("sample %s PoolSize = %d, want 2", sample.RequestID, sample.PoolSize)
		}
		if sample.WaypointsCount < cfg.Workload.MinWaypoints || sample.WaypointsCount > cfg.Workload.MaxWaypoints {
			t.Errorf(
				"sample %s WaypointsCount = %d, outside the configured [%d, %d]",
				sample.RequestID, sample.WaypointsCount, cfg.Workload.MinWaypoints, cfg.Workload.MaxWaypoints,
			)
		}
		if sample.DurationNs <= 0 {
			t.Errorf("sample %s DurationNs = %d, want a positive measurement", sample.RequestID, sample.DurationNs)
		}
	}
}

// TestTimingLeavesTheDecisionRecordsByteIdentical is why the samples live in
// their own file: timing is inherently not reproducible, and mixing it into
// the records would destroy the one property that makes two runs comparable.
func TestTimingLeavesTheDecisionRecordsByteIdentical(t *testing.T) {
	outDir := t.TempDir()

	coverage := run(t, config(t, outDir))
	before, err := os.ReadFile(coverage.RecordsPath)
	if err != nil {
		t.Fatalf("could not read the coverage records: %v", err)
	}

	timing := runTiming(t, config(t, outDir))

	if timing.RecordsPath == coverage.RecordsPath {
		t.Fatal("timing wrote to the coverage records file")
	}

	after, err := os.ReadFile(coverage.RecordsPath)
	if err != nil {
		t.Fatalf("could not re-read the coverage records: %v", err)
	}
	if !bytes.Equal(before, after) {
		t.Error("running the timing mode changed the decision records")
	}
}

func TestExistingTimingSamplesAreNotOverwrittenWithoutForce(t *testing.T) {
	outDir := t.TempDir()
	runTiming(t, config(t, outDir))

	if _, err := RunTiming(context.Background(), config(t, outDir)); err == nil {
		t.Fatal("a second timing run overwrote existing samples without Force")
	}
}

func TestTimingWritesItsOwnManifest(t *testing.T) {
	summary := runTiming(t, config(t, t.TempDir()))

	raw, err := os.ReadFile(summary.ManifestPath)
	if err != nil {
		t.Fatalf("could not read the manifest: %v", err)
	}

	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("the manifest is not valid JSON: %v", err)
	}
	if decoded["mode"] != "timing" {
		t.Errorf("mode = %v, want %q", decoded["mode"], "timing")
	}
}
