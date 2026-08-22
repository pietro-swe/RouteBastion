package engine

// FilterName identifies one narrowing pass in the selection funnel.
type FilterName string

const (
	FilterOnlineStatus          FilterName = "online_status"
	FilterTextualAddressSupport FilterName = "textual_address_support"
	FilterWaypointsNumber       FilterName = "waypoints_number"
	FilterSecurityCertificates  FilterName = "security_certificates"
	FilterSLA                   FilterName = "sla"
)

// FilterStep records what one narrowing pass did to the candidate set.
type FilterStep struct {
	Filter     FilterName
	Before     int
	After      int
	Eliminated []string // vendor IDs, in the order they were considered
}

// CandidateScore is one vendor's scorecard for one selection. It carries
// both the raw observed values and the normalized ones, because "scored 0
// on latency" only means something next to "and its latency was 500ms".
type CandidateScore struct {
	VendorID string

	EffectivePrice float64
	LatencyMs      float64
	NetworkHops    float64

	// Normalized to [0, 1] across the surviving candidates, before weighting.
	NormalizedPrice       float64
	NormalizedLatency     float64
	NormalizedNetworkHops float64

	Total float64
}

// SelectionTrace explains a single call to SelectMostSuitableVendor: how
// many vendors entered, which filter removed whom, how the survivors
// scored, and who won.
//
// It is returned even when selection FAILS — a request that ends with no
// vendor at all is precisely when the funnel needs explaining.
type SelectionTrace struct {
	PoolSize int
	Weights  Weights
	Filters  []FilterStep
	Scores   []CandidateScore
	WinnerID string
}

// recordFilter appends one narrowing pass to the funnel. A pass that
// eliminated nobody is still recorded: knowing a filter ran and kept
// everyone is different from not knowing whether it ran.
func (t *SelectionTrace) recordFilter(name FilterName, before, after []candidate) {
	survivors := make(map[string]struct{}, len(after))
	for _, c := range after {
		survivors[c.config.ID] = struct{}{}
	}

	eliminated := make([]string, 0, len(before)-len(after))
	for _, c := range before {
		if _, kept := survivors[c.config.ID]; !kept {
			eliminated = append(eliminated, c.config.ID)
		}
	}

	t.Filters = append(t.Filters, FilterStep{
		Filter:     name,
		Before:     len(before),
		After:      len(after),
		Eliminated: eliminated,
	})
}

func (t *SelectionTrace) recordScores(candidates []candidate) {
	t.Scores = make([]CandidateScore, 0, len(candidates))
	for _, c := range candidates {
		t.Scores = append(t.Scores, CandidateScore{
			VendorID:              c.config.ID,
			EffectivePrice:        c.effectivePrice,
			LatencyMs:             c.runtime.LatencyMs.Value(),
			NetworkHops:           c.runtime.NetworkHops.Value(),
			NormalizedPrice:       c.normalizedPrice,
			NormalizedLatency:     c.normalizedLatency,
			NormalizedNetworkHops: c.normalizedNetworkHops,
			Total:                 c.score,
		})
	}
}

// EliminatedBy reports which filter removed a vendor, if any. This is the
// question actually asked in the field: "vendor X should have been
// available — where did it go?"
func (t *SelectionTrace) EliminatedBy(vendorID string) (FilterName, bool) {
	for _, step := range t.Filters {
		for _, id := range step.Eliminated {
			if id == vendorID {
				return step.Filter, true
			}
		}
	}
	return "", false
}
