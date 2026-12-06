package record

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

func meta() Meta {
	return Meta{RunID: "run-1", Policy: "broker", RequestID: "req-000001", Repetition: 2}
}

func input() engine.SelectVendorInput {
	return engine.SelectVendorInput{
		Weights:                engine.Weights{Price: 0.6, Latency: 0.4},
		WaypointsCount:         30,
		MinimumSLA:             99.5,
		RequiresTextualAddress: true,
	}
}

// servedTrace is what the engine returns when a vendor won.
func servedTrace() *engine.SelectionTrace {
	return &engine.SelectionTrace{
		PoolSize: 2,
		WinnerID: "vendor-a",
		Filters: []engine.FilterStep{
			{Filter: engine.FilterWaypointsNumber, Before: 2, After: 1, Eliminated: []string{"vendor-b"}},
		},
		Scores: []engine.CandidateScore{
			{VendorID: "vendor-a", EffectivePrice: 1.5, NormalizedPrice: 1, Total: 0.6},
		},
	}
}

func decode(t *testing.T, line []byte) map[string]any {
	t.Helper()

	var decoded map[string]any
	if err := json.Unmarshal(line, &decoded); err != nil {
		t.Fatalf("line is not valid JSON: %v\nline: %s", err, line)
	}
	return decoded
}

func writeAll(t *testing.T, records ...Record) []string {
	t.Helper()

	var sink bytes.Buffer
	writer := NewWriter(&sink)

	for _, rec := range records {
		if err := writer.Write(rec); err != nil {
			t.Fatalf("Write failed: %v", err)
		}
	}

	return strings.Split(strings.TrimRight(sink.String(), "\n"), "\n")
}

func TestWriteProducesOneIndependentJSONLinePerRecord(t *testing.T) {
	first := New(meta(), input(), "vendor-a", servedTrace(), nil)

	secondMeta := meta()
	secondMeta.RequestID = "req-000002"
	second := New(secondMeta, input(), "vendor-b", servedTrace(), nil)

	lines := writeAll(t, first, second)

	if len(lines) != 2 {
		t.Fatalf("Write produced %d lines for 2 records, want 2", len(lines))
	}

	if got := decode(t, []byte(lines[0]))["requestId"]; got != "req-000001" {
		t.Errorf("line 1 requestId = %v, want %q", got, "req-000001")
	}
	if got := decode(t, []byte(lines[1]))["requestId"]; got != "req-000002" {
		t.Errorf("line 2 requestId = %v, want %q", got, "req-000002")
	}
}

func TestARecordCarriesTheRequestAndTheChosenVendor(t *testing.T) {
	lines := writeAll(t, New(meta(), input(), "vendor-a", servedTrace(), nil))
	decoded := decode(t, []byte(lines[0]))

	for field, want := range map[string]any{
		"runId":                  "run-1",
		"policy":                 "broker",
		"requestId":              "req-000001",
		"repetition":             float64(2),
		"waypointsCount":         float64(30),
		"minimumSla":             99.5,
		"requiresTextualAddress": true,
		"served":                 true,
		"vendorId":               "vendor-a",
		"poolSize":               float64(2),
	} {
		if got := decoded[field]; got != want {
			t.Errorf("%s = %v, want %v", field, got, want)
		}
	}

	weights, ok := decoded["weights"].(map[string]any)
	if !ok {
		t.Fatalf("weights = %v, want an object", decoded["weights"])
	}
	if weights["Price"] != 0.6 {
		t.Errorf("weights.Price = %v, want 0.6", weights["Price"])
	}
}

func TestARecordCarriesTheFunnelAndTheScores(t *testing.T) {
	lines := writeAll(t, New(meta(), input(), "vendor-a", servedTrace(), nil))
	decoded := decode(t, []byte(lines[0]))

	filters, ok := decoded["filters"].([]any)
	if !ok || len(filters) != 1 {
		t.Fatalf("filters = %v, want one recorded filter step", decoded["filters"])
	}

	step, ok := filters[0].(map[string]any)
	if !ok {
		t.Fatalf("filter step = %v, want an object", filters[0])
	}
	if step["Filter"] != string(engine.FilterWaypointsNumber) {
		t.Errorf("filter name = %v, want %q", step["Filter"], engine.FilterWaypointsNumber)
	}

	eliminated, ok := step["Eliminated"].([]any)
	if !ok || len(eliminated) != 1 || eliminated[0] != "vendor-b" {
		t.Errorf("eliminated = %v, want [vendor-b]", step["Eliminated"])
	}

	scores, ok := decoded["scores"].([]any)
	if !ok || len(scores) != 1 {
		t.Fatalf("scores = %v, want one scorecard", decoded["scores"])
	}
	scorecard, ok := scores[0].(map[string]any)
	if !ok {
		t.Fatalf("scorecard = %v, want an object", scores[0])
	}
	if scorecard["NormalizedPrice"] != 1.0 {
		t.Errorf("scorecard.NormalizedPrice = %v, want 1", scorecard["NormalizedPrice"])
	}
}

// TestARecordOfAFailedSelectionKeepsTheFunnel pins AD-021 at the storage
// layer: the request that ended with no vendor is precisely the one whose
// funnel has to survive, because there is no winner left to inspect.
func TestARecordOfAFailedSelectionKeepsTheFunnel(t *testing.T) {
	failed := &engine.SelectionTrace{
		PoolSize: 2,
		Filters: []engine.FilterStep{
			{
				Filter:     engine.FilterTextualAddressSupport,
				Before:     2,
				After:      0,
				Eliminated: []string{"vendor-a", "vendor-b"},
			},
		},
	}

	lines := writeAll(t, New(meta(), input(), "", failed, errors.New("every vendor was filtered out")))
	decoded := decode(t, []byte(lines[0]))

	if decoded["served"] != false {
		t.Errorf("served = %v, want false", decoded["served"])
	}
	if decoded["failure"] != "every vendor was filtered out" {
		t.Errorf("failure = %v, want the engine's message", decoded["failure"])
	}
	if _, present := decoded["vendorId"]; present {
		t.Errorf("vendorId = %v, want it omitted when nothing was selected", decoded["vendorId"])
	}

	filters, ok := decoded["filters"].([]any)
	if !ok || len(filters) != 1 {
		t.Fatalf("filters = %v, want the funnel preserved on failure", decoded["filters"])
	}
	step, ok := filters[0].(map[string]any)
	if !ok {
		t.Fatalf("filter step = %v, want an object", filters[0])
	}
	if step["Filter"] != string(engine.FilterTextualAddressSupport) {
		t.Errorf("filter name = %v, want the filter that emptied the pool", step["Filter"])
	}
	if step["After"] != float64(0) {
		t.Errorf("filter After = %v, want 0", step["After"])
	}
}

// TestARecordIsNotServedWhenNoVendorCameBack guards the conjunction: a nil
// error alone must not mark a record served, or a policy that selected nobody
// without failing would be counted as coverage.
func TestARecordIsNotServedWhenNoVendorCameBack(t *testing.T) {
	rec := New(meta(), input(), "", servedTrace(), nil)

	if rec.Served {
		t.Error("Served is true with no vendor id and no error — an empty selection counted as coverage")
	}
}

// TestARecordOrdersTheScorecardsAndEliminationsDeterministically pins the
// reason this ordering exists: the engine ranges over a map to build its
// candidates, and Go randomizes map iteration. The decision is unaffected, but
// two runs of the same seed would otherwise emit records differing only by
// array order — enough to lose byte-for-byte reproducibility.
func TestARecordOrdersTheScorecardsAndEliminationsDeterministically(t *testing.T) {
	unordered := &engine.SelectionTrace{
		PoolSize: 3,
		Filters: []engine.FilterStep{
			{Filter: engine.FilterOnlineStatus, Before: 3, After: 3},
			{
				Filter:     engine.FilterWaypointsNumber,
				Before:     3,
				After:      1,
				Eliminated: []string{"vendor-c", "vendor-a"},
			},
		},
		Scores: []engine.CandidateScore{
			{VendorID: "vendor-c"},
			{VendorID: "vendor-a"},
			{VendorID: "vendor-b"},
		},
	}

	rec := New(meta(), input(), "vendor-a", unordered, nil)

	wantScores := []string{"vendor-a", "vendor-b", "vendor-c"}
	for i, want := range wantScores {
		if rec.Scores[i].VendorID != want {
			t.Errorf("Scores[%d] = %q, want %q", i, rec.Scores[i].VendorID, want)
		}
	}

	wantEliminated := []string{"vendor-a", "vendor-c"}
	for i, want := range wantEliminated {
		if rec.Filters[1].Eliminated[i] != want {
			t.Errorf("Eliminated[%d] = %q, want %q", i, rec.Filters[1].Eliminated[i], want)
		}
	}

	// The funnel order itself is meaningful and already deterministic, so it
	// must be preserved rather than sorted.
	if rec.Filters[0].Filter != engine.FilterOnlineStatus {
		t.Errorf("Filters[0] = %q, want the funnel left in the order the filters ran", rec.Filters[0].Filter)
	}

	// The caller's trace must not be reordered underneath it.
	if unordered.Scores[0].VendorID != "vendor-c" {
		t.Error("New sorted the caller's trace in place instead of copying it")
	}
}

// TestACriterionEveryCandidateTiesOnIsMarkedDegenerate is EXP-16. Below the
// engine's epsilon normalization stops discriminating and the criterion
// becomes a constant offset (AD-014), so weight moved onto it changes no
// ranking. A sweep that reported such a point as a preference would be reading
// signal out of a constant.
func TestACriterionEveryCandidateTiesOnIsMarkedDegenerate(t *testing.T) {
	tied := &engine.SelectionTrace{
		PoolSize: 2,
		Scores: []engine.CandidateScore{
			{VendorID: "vendor-a", EffectivePrice: 2, LatencyMs: 100, NetworkHops: 7},
			{VendorID: "vendor-b", EffectivePrice: 2, LatencyMs: 380, NetworkHops: 7},
		},
	}

	rec := New(meta(), input(), "vendor-a", tied, nil)

	degenerate := map[string]bool{}
	for _, criterion := range rec.Degenerate {
		degenerate[criterion] = true
	}

	if !degenerate["price"] {
		t.Error("price is identical across the survivors but was not marked degenerate")
	}
	if !degenerate["networkHops"] {
		t.Error("networkHops is identical across the survivors but was not marked degenerate")
	}
	if degenerate["latency"] {
		t.Error("latency differs between the survivors and must not be marked degenerate")
	}
}

// TestASingleSurvivorIsDegenerateOnEveryCriterion follows from the same rule:
// with one candidate there is nothing to discriminate against, which is the
// case AD-014 calls out as the common one after narrowing.
func TestASingleSurvivorIsDegenerateOnEveryCriterion(t *testing.T) {
	alone := &engine.SelectionTrace{
		PoolSize: 2,
		Scores:   []engine.CandidateScore{{VendorID: "vendor-a", EffectivePrice: 2, LatencyMs: 100}},
	}

	rec := New(meta(), input(), "vendor-a", alone, nil)

	if len(rec.Degenerate) != 3 {
		t.Errorf("Degenerate = %v, want all three criteria with a single survivor", rec.Degenerate)
	}
}

func TestAFailedSelectionMarksNoCriterionDegenerate(t *testing.T) {
	empty := &engine.SelectionTrace{PoolSize: 2, Scores: nil}

	rec := New(meta(), input(), "", empty, errors.New("every vendor was filtered out"))

	if rec.Degenerate != nil {
		t.Errorf("Degenerate = %v, want nil when nothing was scored", rec.Degenerate)
	}
}
