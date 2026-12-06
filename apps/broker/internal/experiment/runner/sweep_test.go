package runner

import (
	"bytes"
	"context"
	"os"
	"strconv"
	"testing"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

func sweepConfig(t *testing.T, outDir string) SweepConfig {
	t.Helper()

	base := config(t, outDir)
	return SweepConfig{
		Snapshot:     base.Snapshot,
		RunID:        base.RunID,
		OutDir:       outDir,
		Workload:     base.Workload,
		WorkloadSeed: base.WorkloadSeed,
		Step:         0.25,
	}
}

func runSweep(t *testing.T, cfg SweepConfig) Summary {
	t.Helper()

	summary, err := RunSweep(context.Background(), cfg)
	if err != nil {
		t.Fatalf("RunSweep failed: %v", err)
	}
	return summary
}

// TestEveryGeneratedWeightVectorIsAcceptedByTheEngine is EXP-13 and EXP-14.
// The step that matters is 0.05: adding it twenty times does not land on 1, so
// a sweep that accumulated the last component instead of computing it would
// emit vectors the engine rejects.
func TestEveryGeneratedWeightVectorIsAcceptedByTheEngine(t *testing.T) {
	for _, step := range []float64{0.05, 0.1, 0.2, 0.25, 0.5, 1} {
		vectors, err := WeightVectors(step)
		if err != nil {
			t.Fatalf("WeightVectors(%v) failed: %v", step, err)
		}
		if len(vectors) == 0 {
			t.Fatalf("WeightVectors(%v) produced nothing", step)
		}

		for _, vector := range vectors {
			if err := vector.Validate(); err != nil {
				t.Errorf("step %v produced %+v, which the engine rejects: %v", step, vector, err)
			}
		}
	}
}

func TestTheSweepVisitsEachCornerOfTheWeightSpace(t *testing.T) {
	vectors, err := WeightVectors(0.25)
	if err != nil {
		t.Fatalf("WeightVectors failed: %v", err)
	}

	corners := map[engine.Weights]bool{
		{Price: 1}:       false,
		{Latency: 1}:     false,
		{NetworkHops: 1}: false,
	}
	for _, vector := range vectors {
		if _, isCorner := corners[vector]; isCorner {
			corners[vector] = true
		}
	}

	for corner, visited := range corners {
		if !visited {
			t.Errorf("the sweep never visited %+v", corner)
		}
	}
}

func TestAStepThatDoesNotDivideOneIsRejected(t *testing.T) {
	for _, step := range []float64{0, -0.1, 1.5, 0.3} {
		if _, err := WeightVectors(step); err == nil {
			t.Errorf("WeightVectors(%v) succeeded, want an error", step)
		}
	}
}

// TestTheSweepEvaluatesTheSameWorkloadAtEveryPoint is what isolates the
// weights as the only variable: redrawing requests per point would confound a
// change of weights with a change of workload.
func TestTheSweepEvaluatesTheSameWorkloadAtEveryPoint(t *testing.T) {
	cfg := sweepConfig(t, t.TempDir())
	summary := runSweep(t, cfg)

	records := readRecords(t, summary.RecordsPath)

	byPoint := map[string][]string{}
	for _, rec := range records {
		weights, _ := rec["weights"].(map[string]any)
		key := ""
		for _, criterion := range []string{"Price", "Latency", "NetworkHops"} {
			number, _ := weights[criterion].(float64)
			key += criterion + ":" + strconv.FormatFloat(number, 'f', 4, 64) + ";"
		}
		requestID, _ := rec["requestId"].(string)
		byPoint[key] = append(byPoint[key], requestID)
	}

	var reference []string
	for point, requestIDs := range byPoint {
		if reference == nil {
			reference = requestIDs
			continue
		}
		if len(requestIDs) != len(reference) {
			t.Fatalf("point %s saw %d requests, want %d", point, len(requestIDs), len(reference))
		}
		for i := range reference {
			if requestIDs[i] != reference[i] {
				t.Fatalf("point %s saw request %s where another saw %s", point, requestIDs[i], reference[i])
			}
		}
	}
}

func TestTheSweepRecordsTheWeightsEachDecisionUsed(t *testing.T) {
	summary := runSweep(t, sweepConfig(t, t.TempDir()))

	seen := map[float64]bool{}
	for _, rec := range readRecords(t, summary.RecordsPath) {
		weights, ok := rec["weights"].(map[string]any)
		if !ok {
			t.Fatalf("record carries no weights: %v", rec)
		}
		price, ok := weights["Price"].(float64)
		if !ok {
			t.Fatalf("record carries no price weight: %v", weights)
		}
		seen[price] = true
	}

	for _, want := range []float64{0, 0.25, 0.5, 0.75, 1} {
		if !seen[want] {
			t.Errorf("no record used a price weight of %v", want)
		}
	}
}

// TestTheSweepMarksTheCriteriaThatCouldNotDiscriminate is EXP-16 end to end.
// The fixture prices both vendors identically and seeds no hop samples, so
// those two criteria cannot separate the survivors at any point.
func TestTheSweepMarksTheCriteriaThatCouldNotDiscriminate(t *testing.T) {
	summary := runSweep(t, sweepConfig(t, t.TempDir()))

	marked := false
	for _, rec := range readRecords(t, summary.RecordsPath) {
		scores, _ := rec["scores"].([]any)
		if len(scores) < 2 {
			continue
		}

		degenerate := map[string]bool{}
		for _, criterion := range asStrings(rec["degenerate"]) {
			degenerate[criterion] = true
		}

		if !degenerate["price"] {
			t.Fatalf("both vendors are priced identically but price was not marked degenerate: %v", rec["degenerate"])
		}
		if !degenerate["networkHops"] {
			t.Fatalf("no hop samples were seeded but networkHops was not marked degenerate: %v", rec["degenerate"])
		}
		marked = true
	}

	if !marked {
		t.Fatal("no record had two surviving candidates, so nothing exercised the degeneracy check")
	}
}

func asStrings(value any) []string {
	raw, ok := value.([]any)
	if !ok {
		return nil
	}

	out := make([]string, 0, len(raw))
	for _, item := range raw {
		if text, ok := item.(string); ok {
			out = append(out, text)
		}
	}
	return out
}

func TestTwoSweepsOfTheSameSeedProduceIdenticalRecords(t *testing.T) {
	first := runSweep(t, sweepConfig(t, t.TempDir()))
	second := runSweep(t, sweepConfig(t, t.TempDir()))

	firstBytes, err := os.ReadFile(first.RecordsPath)
	if err != nil {
		t.Fatalf("could not read the first sweep: %v", err)
	}
	secondBytes, err := os.ReadFile(second.RecordsPath)
	if err != nil {
		t.Fatalf("could not read the second sweep: %v", err)
	}

	if !bytes.Equal(firstBytes, secondBytes) {
		t.Error("two sweeps of the same seed produced different records")
	}
}

func TestExistingSweepResultsAreNotOverwrittenWithoutForce(t *testing.T) {
	outDir := t.TempDir()
	runSweep(t, sweepConfig(t, outDir))

	if _, err := RunSweep(context.Background(), sweepConfig(t, outDir)); err == nil {
		t.Fatal("a second sweep overwrote existing results without Force")
	}
}
