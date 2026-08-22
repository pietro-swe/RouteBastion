package engine

// neutralScore is what a vendor gets on a criterion it has no observation
// for yet. Awarding the best score would flood a brand-new vendor with
// traffic; awarding the worst would starve it forever, since it would
// never receive the requests needed to produce a sample.
const neutralScore = 0.5

// effectivePrice converts a vendor's pricing model into what THIS
// operation actually costs, which is the only price comparable across
// vendors. This is also why a normalized price cannot be precomputed:
// it depends on the request's waypoint count.
func effectivePrice(config *VendorConfig, waypointsCount int64) float64 {
	if config.PriceType == PerWaypoint {
		return config.Price * float64(waypointsCount)
	}
	return config.Price
}

func applyEffectivePrices(candidates []candidate, waypointsCount int64) []candidate {
	for i := range candidates {
		candidates[i].effectivePrice = effectivePrice(candidates[i].config, waypointsCount)
	}
	return candidates
}

// scoreCriterion is the shared shape of every scoring pass: read one value
// per candidate, find the pool-wide min/max over the candidates that
// actually have a value, normalize, and accumulate the weighted result.
//
// `hasValue` lets a candidate opt out of the min/max scale (an unsampled
// vendor would otherwise drag the scale toward zero and stop the genuinely
// fastest vendor from scoring 1).
func scoreCriterion(
	candidates []candidate,
	weight float64,
	valueOf func(candidate) float64,
	hasValue func(candidate) bool,
	normalize func(value, min, max float64) float64,
	record func(c *candidate, normalized float64),
) []candidate {
	lowest, highest := 0.0, 0.0
	seen := false

	for _, c := range candidates {
		if !hasValue(c) {
			continue
		}
		value := valueOf(c)
		if !seen {
			lowest, highest, seen = value, value, true
			continue
		}
		if value < lowest {
			lowest = value
		}
		if value > highest {
			highest = value
		}
	}

	for i := range candidates {
		normalized := neutralScore
		if hasValue(candidates[i]) {
			normalized = normalize(valueOf(candidates[i]), lowest, highest)
		}

		record(&candidates[i], normalized)
		candidates[i].score += weight * normalized
	}

	return candidates
}

// calculateVendorPriceScores requires applyEffectivePrices to have run.
// Price is a cost: cheaper is better. Every vendor always has a price, so
// nobody opts out of the scale.
func calculateVendorPriceScores(candidates []candidate, weight float64) []candidate {
	return scoreCriterion(
		candidates,
		weight,
		func(c candidate) float64 { return c.effectivePrice },
		func(candidate) bool { return true },
		normalizeCost,
		func(c *candidate, normalized float64) { c.normalizedPrice = normalized },
	)
}

// calculateVendorLatencyScores treats latency as a cost: faster is better.
func calculateVendorLatencyScores(candidates []candidate, weight float64) []candidate {
	return scoreCriterion(
		candidates,
		weight,
		func(c candidate) float64 { return c.runtime.LatencyMs.Value() },
		func(c candidate) bool { return c.runtime.LatencyMs.HasSample() },
		normalizeCost,
		func(c *candidate, normalized float64) { c.normalizedLatency = normalized },
	)
}

// calculateVendorNetworkHopScores treats hops as a cost: fewer is better.
func calculateVendorNetworkHopScores(candidates []candidate, weight float64) []candidate {
	return scoreCriterion(
		candidates,
		weight,
		func(c candidate) float64 { return c.runtime.NetworkHops.Value() },
		func(c candidate) bool { return c.runtime.NetworkHops.HasSample() },
		normalizeCost,
		func(c *candidate, normalized float64) { c.normalizedNetworkHops = normalized },
	)
}

// calculateVendorGeneralScores runs the weighted sum model over every
// criterion. Weights are validated to sum to 1, so the result stays in
// [0, 1] and is comparable across requests.
func calculateVendorGeneralScores(candidates []candidate, weights Weights) []candidate {
	candidates = calculateVendorPriceScores(candidates, weights.Price)
	candidates = calculateVendorLatencyScores(candidates, weights.Latency)
	candidates = calculateVendorNetworkHopScores(candidates, weights.NetworkHops)
	return candidates
}
