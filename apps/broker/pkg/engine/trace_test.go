package engine

import (
	"math"
	"testing"
)

func TestSelectionTraceRecordsWhoEachFilterEliminated(t *testing.T) {
	before := []candidate{
		makeCandidate("kept", nil),
		makeCandidate("dropped", nil),
	}
	after := []candidate{before[0]}

	trace := &SelectionTrace{PoolSize: len(before)}
	trace.recordFilter(FilterSLA, before, after)

	if len(trace.Filters) != 1 {
		t.Fatalf("expected 1 filter step, got %d", len(trace.Filters))
	}

	step := trace.Filters[0]
	if step.Filter != FilterSLA {
		t.Errorf("expected %q, got %q", FilterSLA, step.Filter)
	}
	if step.Before != 2 || step.After != 1 {
		t.Errorf("expected 2 → 1, got %d → %d", step.Before, step.After)
	}
	if len(step.Eliminated) != 1 || step.Eliminated[0] != "dropped" {
		t.Errorf("expected [dropped], got %v", step.Eliminated)
	}
}

func TestSelectionTraceRecordsFiltersThatEliminatedNobody(t *testing.T) {
	// A pass-through filter still belongs in the funnel: knowing a filter
	// ran and removed nothing is different from not knowing it ran.
	all := []candidate{makeCandidate("a", nil), makeCandidate("b", nil)}

	trace := &SelectionTrace{PoolSize: 2}
	trace.recordFilter(FilterOnlineStatus, all, all)

	if len(trace.Filters) != 1 {
		t.Fatalf("expected the step to be recorded, got %d", len(trace.Filters))
	}
	if len(trace.Filters[0].Eliminated) != 0 {
		t.Errorf("expected nobody eliminated, got %v", trace.Filters[0].Eliminated)
	}
}

func TestSelectionTraceEliminatedBy(t *testing.T) {
	before := []candidate{
		makeCandidate("survivor", nil),
		makeCandidate("offline", nil),
		makeCandidate("low-sla", nil),
	}

	trace := &SelectionTrace{PoolSize: 3}
	trace.recordFilter(FilterOnlineStatus, before, []candidate{before[0], before[2]})
	trace.recordFilter(FilterSLA, []candidate{before[0], before[2]}, []candidate{before[0]})

	tests := []struct {
		vendorID string
		want     FilterName
		found    bool
	}{
		{"offline", FilterOnlineStatus, true},
		{"low-sla", FilterSLA, true},
		{"survivor", "", false},
		{"never-existed", "", false},
	}

	for _, tt := range tests {
		t.Run(tt.vendorID, func(t *testing.T) {
			got, found := trace.EliminatedBy(tt.vendorID)
			if found != tt.found {
				t.Fatalf("expected found=%v, got %v", tt.found, found)
			}
			if found && got != tt.want {
				t.Errorf("expected %q, got %q", tt.want, got)
			}
		})
	}
}

func TestSelectionTraceRecordsPerCriterionScores(t *testing.T) {
	candidates := []candidate{
		makeCandidate("cheap-slow", func(c *VendorConfig, r *VendorRuntime) {
			c.Price = 1
			r.LatencyMs.Observe(500)
			r.NetworkHops.Observe(10)
		}),
		makeCandidate("pricey-fast", func(c *VendorConfig, r *VendorRuntime) {
			c.Price = 10
			r.LatencyMs.Observe(50)
			r.NetworkHops.Observe(2)
		}),
	}

	candidates = applyEffectivePrices(candidates, 1)
	candidates = calculateVendorGeneralScores(candidates, Weights{Price: 0.5, Latency: 0.3, NetworkHops: 0.2})

	trace := &SelectionTrace{}
	trace.recordScores(candidates)

	if len(trace.Scores) != 2 {
		t.Fatalf("expected 2 scorecards, got %d", len(trace.Scores))
	}

	cheap := trace.Scores[0]
	if cheap.VendorID != "cheap-slow" {
		t.Fatalf("expected the first scorecard to be cheap-slow, got %q", cheap.VendorID)
	}

	// Cheapest on price, worst on latency and hops — the whole point of
	// keeping the criteria apart is being able to see exactly this.
	if math.Abs(cheap.NormalizedPrice-1) > 1e-9 {
		t.Errorf("expected normalized price 1, got %v", cheap.NormalizedPrice)
	}
	if math.Abs(cheap.NormalizedLatency-0) > 1e-9 {
		t.Errorf("expected normalized latency 0, got %v", cheap.NormalizedLatency)
	}
	if math.Abs(cheap.NormalizedNetworkHops-0) > 1e-9 {
		t.Errorf("expected normalized hops 0, got %v", cheap.NormalizedNetworkHops)
	}

	// The raw observed values travel too, so a reader can tell "0" apart
	// from "worst of a very tight field".
	if cheap.LatencyMs != 500 {
		t.Errorf("expected the raw latency to be carried, got %v", cheap.LatencyMs)
	}
	if math.Abs(cheap.Total-0.5) > 1e-9 {
		t.Errorf("expected total 0.5, got %v", cheap.Total)
	}
}
