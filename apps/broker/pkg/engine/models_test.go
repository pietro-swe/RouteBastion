package engine

import (
	"math"
	"testing"
)

func TestEWMAFirstSampleSeedsValue(t *testing.T) {
	var e EWMA

	if e.HasSample() {
		t.Fatal("expected zero-value EWMA to report no sample")
	}

	e.Observe(120)

	if !e.HasSample() {
		t.Error("expected HasSample to be true after first observation")
	}
	if e.Value() != 120 {
		t.Errorf("expected first sample to seed the value verbatim, got %v", e.Value())
	}
}

func TestEWMAWeightsRecentSamplesMoreHeavily(t *testing.T) {
	var e EWMA
	e.Observe(100)
	e.Observe(200)

	// alpha=0.2 => 0.2*200 + 0.8*100 = 120
	if math.Abs(e.Value()-120) > 1e-9 {
		t.Errorf("expected 120, got %v", e.Value())
	}

	e.Observe(200)
	// 0.2*200 + 0.8*120 = 136
	if math.Abs(e.Value()-136) > 1e-9 {
		t.Errorf("expected 136, got %v", e.Value())
	}
}

func TestEWMACopyIsIndependent(t *testing.T) {
	var original EWMA
	original.Observe(100)

	clone := original
	clone.Observe(200)

	if original.Value() != 100 {
		t.Errorf("mutating a copy leaked into the original: %v", original.Value())
	}
}
