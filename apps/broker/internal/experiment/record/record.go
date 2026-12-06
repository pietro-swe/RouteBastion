// Package record is the on-disk form of one selection decision.
//
// One line of JSON per decision, which is what lets a run be streamed while it
// executes, diffed byte for byte against another run, and read back without
// loading the whole file.
//
// The funnel is kept even when nothing was selected. A request that ends with
// no vendor is exactly the case the trace exists to explain (AD-021), and it
// is also a result the coverage experiment counts rather than an error.
package record

import (
	"encoding/json"
	"io"
	"sort"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

// Meta identifies which run, repetition and policy produced a record.
type Meta struct {
	RunID      string
	Policy     string
	RequestID  string
	Repetition int
}

// Record is one decision: what was asked, what came back, and the whole funnel
// that led there.
type Record struct {
	RunID     string `json:"runId"`
	Policy    string `json:"policy"`
	RequestID string `json:"requestId"`
	VendorID  string `json:"vendorId,omitempty"`
	Failure   string `json:"failure,omitempty"`

	Filters []engine.FilterStep     `json:"filters"`
	Scores  []engine.CandidateScore `json:"scores"`

	// Degenerate names the criteria that could not tell the survivors apart
	// at this decision. Weight moved onto a degenerate criterion changes no
	// ranking, so a sweep point where a criterion is degenerate says nothing
	// about that criterion — reporting it as a preference would be reading
	// signal out of a constant.
	Degenerate []string `json:"degenerate,omitempty"`

	Weights    engine.Weights `json:"weights"`
	MinimumSLA float64        `json:"minimumSla"`

	WaypointsCount int64 `json:"waypointsCount"`

	Repetition int `json:"repetition"`
	PoolSize   int `json:"poolSize"`

	RequiresTextualAddress bool `json:"requiresTextualAddress"`
	Served                 bool `json:"served"`
}

// New assembles a record from the request and what the selection returned.
//
// A record is Served only when a vendor actually came back: a policy that
// found nobody is a legitimate outcome to count, not a failure of the run.
func New(
	meta Meta,
	input engine.SelectVendorInput,
	vendorID string,
	trace *engine.SelectionTrace,
	err error,
) Record {
	rec := Record{
		RunID:      meta.RunID,
		Policy:     meta.Policy,
		RequestID:  meta.RequestID,
		Repetition: meta.Repetition,

		Weights:                input.Weights,
		MinimumSLA:             input.MinimumSLA,
		WaypointsCount:         input.WaypointsCount,
		RequiresTextualAddress: input.RequiresTextualAddress,

		Served:   err == nil && vendorID != "",
		VendorID: vendorID,
	}

	if err != nil {
		rec.Failure = err.Error()
	}

	if trace != nil {
		rec.PoolSize = trace.PoolSize
		rec.Filters = orderedFilters(trace.Filters)
		rec.Scores = orderedScores(trace.Scores)
		rec.Degenerate = degenerateCriteria(rec.Scores)
	}

	return rec
}

// The engine builds its candidate slice by ranging over a map, and Go
// randomizes map iteration. The DECISION is unaffected — scoring is
// order-independent and ties break on the lowest vendor id — but the order of
// the scorecards and of each filter's eliminated list is not stable between
// runs. Two runs of the same seed would then produce records that differ only
// by array order, which is enough to lose byte-for-byte reproducibility.
//
// Ordering is imposed here rather than in the engine: the harness must not
// change the code it measures (AD-043), and this is a property of the record,
// not of the selection.

// degenerateCriteria reports the criteria whose values are identical across
// the survivors.
//
// It uses the engine's own epsilon, because that is the threshold at which
// normalization stops discriminating: below it normalizeCost returns 1 for
// everyone and the criterion becomes a constant offset (AD-014). A single
// survivor is degenerate on every criterion for the same reason.
func degenerateCriteria(scores []engine.CandidateScore) []string {
	if len(scores) == 0 {
		return nil
	}

	// Mirrors normalizationEpsilon in the engine: exact equality is not
	// enough, since a denormal spread still fails to discriminate.
	const epsilon = 1e-9

	criteria := []struct {
		valueOf func(engine.CandidateScore) float64
		name    string
	}{
		{func(s engine.CandidateScore) float64 { return s.EffectivePrice }, "price"},
		{func(s engine.CandidateScore) float64 { return s.LatencyMs }, "latency"},
		{func(s engine.CandidateScore) float64 { return s.NetworkHops }, "networkHops"},
	}

	degenerate := []string{}
	for _, criterion := range criteria {
		lowest, highest := criterion.valueOf(scores[0]), criterion.valueOf(scores[0])
		for _, score := range scores[1:] {
			value := criterion.valueOf(score)
			if value < lowest {
				lowest = value
			}
			if value > highest {
				highest = value
			}
		}
		if highest-lowest < epsilon {
			degenerate = append(degenerate, criterion.name)
		}
	}

	if len(degenerate) == 0 {
		return nil
	}
	return degenerate
}

// orderedScores copies the scorecards and sorts them by vendor id.
func orderedScores(scores []engine.CandidateScore) []engine.CandidateScore {
	if scores == nil {
		return nil
	}

	ordered := make([]engine.CandidateScore, len(scores))
	copy(ordered, scores)
	sort.Slice(ordered, func(i, j int) bool { return ordered[i].VendorID < ordered[j].VendorID })

	return ordered
}

// orderedFilters keeps the funnel in the order the filters ran — that sequence
// is meaningful and already deterministic — and sorts only the eliminated ids
// inside each step.
func orderedFilters(filters []engine.FilterStep) []engine.FilterStep {
	if filters == nil {
		return nil
	}

	ordered := make([]engine.FilterStep, len(filters))
	copy(ordered, filters)

	for i, step := range ordered {
		eliminated := make([]string, len(step.Eliminated))
		copy(eliminated, step.Eliminated)
		sort.Strings(eliminated)
		ordered[i].Eliminated = eliminated
	}

	return ordered
}

// Writer appends records as JSON Lines.
type Writer struct {
	encoder *json.Encoder
}

func NewWriter(sink io.Writer) *Writer {
	return &Writer{encoder: json.NewEncoder(sink)}
}

// Write appends one record. json.Encoder terminates every value with a
// newline, so each record lands on its own line with no separator handling
// here.
func (w *Writer) Write(rec Record) error {
	return w.encoder.Encode(rec)
}
