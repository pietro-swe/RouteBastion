package engine

import (
	"math"
	"testing"
)

func TestEffectivePrice(t *testing.T) {
	tests := []struct {
		name           string
		priceType      PriceType
		price          float64
		waypointsCount int64
		want           float64
	}{
		{"per request ignores waypoint count", PerRequest, 0.05, 100, 0.05},
		{"per waypoint multiplies by count", PerWaypoint, 0.01, 100, 1.0},
		{"per waypoint with a single waypoint", PerWaypoint, 0.01, 1, 0.01},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			config := &VendorConfig{PriceType: tt.priceType, Price: tt.price}

			got := effectivePrice(config, tt.waypointsCount)
			if math.Abs(got-tt.want) > 1e-9 {
				t.Errorf("expected %v, got %v", tt.want, got)
			}
		})
	}
}

func TestCalculateVendorPriceScoresUsesEffectivePrice(t *testing.T) {
	// Per-waypoint vendor is cheaper per unit but pricier for 100 waypoints:
	// cheap-per-request = 0.05, pricey-in-bulk = 0.01 * 100 = 1.00
	candidates := []candidate{
		makeCandidate("cheap-per-request", func(c *VendorConfig, _ *VendorRuntime) {
			c.PriceType = PerRequest
			c.Price = 0.05
		}),
		makeCandidate("pricey-in-bulk", func(c *VendorConfig, _ *VendorRuntime) {
			c.PriceType = PerWaypoint
			c.Price = 0.01
		}),
	}

	candidates = applyEffectivePrices(candidates, 100)
	candidates = calculateVendorPriceScores(candidates, 1.0)

	if candidates[0].score <= candidates[1].score {
		t.Errorf(
			"expected the per-request vendor to win on price at 100 waypoints, got %v vs %v",
			candidates[0].score, candidates[1].score,
		)
	}
}

func TestCalculateVendorLatencyScoresGivesNeutralToUnsampledVendors(t *testing.T) {
	candidates := []candidate{
		makeCandidate("fast", func(_ *VendorConfig, r *VendorRuntime) { r.LatencyMs.Observe(50) }),
		makeCandidate("slow", func(_ *VendorConfig, r *VendorRuntime) { r.LatencyMs.Observe(500) }),
		makeCandidate("brand-new", nil), // no sample at all
	}

	candidates = calculateVendorLatencyScores(candidates, 1.0)

	if math.Abs(candidates[0].score-1) > 1e-9 {
		t.Errorf("expected the fastest vendor to score 1, got %v", candidates[0].score)
	}
	if math.Abs(candidates[1].score-0) > 1e-9 {
		t.Errorf("expected the slowest vendor to score 0, got %v", candidates[1].score)
	}
	if math.Abs(candidates[2].score-neutralScore) > 1e-9 {
		t.Errorf("expected the unsampled vendor to score %v, got %v", neutralScore, candidates[2].score)
	}
}

func TestUnsampledVendorDoesNotDistortTheScale(t *testing.T) {
	// If "brand-new" were folded into min/max as a zero, "fast" would stop
	// scoring 1 — this pins the exclusion rule.
	withNew := []candidate{
		makeCandidate("fast", func(_ *VendorConfig, r *VendorRuntime) { r.LatencyMs.Observe(50) }),
		makeCandidate("slow", func(_ *VendorConfig, r *VendorRuntime) { r.LatencyMs.Observe(500) }),
		makeCandidate("brand-new", nil),
	}
	withNew = calculateVendorLatencyScores(withNew, 1.0)

	if math.Abs(withNew[0].score-1) > 1e-9 {
		t.Errorf("unsampled vendor leaked into the min/max scale: fast scored %v", withNew[0].score)
	}
}

func TestCalculateVendorGeneralScoresIsAWeightedSum(t *testing.T) {
	candidates := []candidate{
		makeCandidate("best-at-everything", func(c *VendorConfig, r *VendorRuntime) {
			c.PriceType = PerRequest
			c.Price = 1
			r.LatencyMs.Observe(10)
			r.NetworkHops.Observe(2)
		}),
		makeCandidate("worst-at-everything", func(c *VendorConfig, r *VendorRuntime) {
			c.PriceType = PerRequest
			c.Price = 10
			r.LatencyMs.Observe(100)
			r.NetworkHops.Observe(20)
		}),
	}

	weights := Weights{Price: 0.5, Latency: 0.3, NetworkHops: 0.2}
	candidates = applyEffectivePrices(candidates, 10)
	candidates = calculateVendorGeneralScores(candidates, weights)

	// Best is normalized to 1 on all three axes => 0.5 + 0.3 + 0.2 = 1.
	if math.Abs(candidates[0].score-1) > 1e-9 {
		t.Errorf("expected the dominant vendor to score 1, got %v", candidates[0].score)
	}
	// Worst is normalized to 0 on all three axes => 0.
	if math.Abs(candidates[1].score-0) > 1e-9 {
		t.Errorf("expected the dominated vendor to score 0, got %v", candidates[1].score)
	}
}

func TestScoresStayWithinUnitInterval(t *testing.T) {
	candidates := []candidate{
		makeCandidate("a", func(c *VendorConfig, r *VendorRuntime) {
			c.Price = 3
			r.LatencyMs.Observe(80)
			r.NetworkHops.Observe(7)
		}),
		makeCandidate("b", func(c *VendorConfig, r *VendorRuntime) {
			c.Price = 1
			r.LatencyMs.Observe(200)
			r.NetworkHops.Observe(3)
		}),
		makeCandidate("c", func(c *VendorConfig, r *VendorRuntime) {
			c.Price = 9
			r.LatencyMs.Observe(20)
			r.NetworkHops.Observe(12)
		}),
	}

	weights := Weights{Price: 0.4, Latency: 0.4, NetworkHops: 0.2}
	candidates = applyEffectivePrices(candidates, 5)
	candidates = calculateVendorGeneralScores(candidates, weights)

	for _, c := range candidates {
		if c.score < 0 || c.score > 1 {
			t.Errorf("vendor %s scored %v, outside [0, 1]", c.config.ID, c.score)
		}
	}
}
