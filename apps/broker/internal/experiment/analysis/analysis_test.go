package analysis

import (
	"bytes"
	"math"
	"strings"
	"testing"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/record"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/runner"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

func decision(policy, requestID string, repetition int, served bool) record.Record {
	rec := record.Record{Policy: policy, RequestID: requestID, Repetition: repetition, Served: served}
	if served {
		rec.VendorID = "vendor-a"
	}
	return rec
}

func TestCoverageCountsWhatEachPolicyServed(t *testing.T) {
	records := []record.Record{
		decision("broker", "r1", 0, true),
		decision("broker", "r2", 0, true),
		decision("broker", "r3", 0, false),
		decision("fixed:a", "r1", 0, true),
		decision("fixed:a", "r2", 0, false),
		decision("fixed:a", "r3", 0, false),
	}

	rows := Coverage(records)

	if len(rows) != 2 {
		t.Fatalf("Coverage returned %d rows, want 2", len(rows))
	}
	if rows[0].Policy != "broker" {
		t.Errorf("rows are not sorted by policy: got %q first", rows[0].Policy)
	}

	broker := rows[0]
	if broker.Served != 2 || broker.Total != 3 {
		t.Errorf("broker served %d of %d, want 2 of 3", broker.Served, broker.Total)
	}
	if math.Abs(broker.Rate-2.0/3.0) > 1e-9 {
		t.Errorf("broker Rate = %v, want %v", broker.Rate, 2.0/3.0)
	}

	fixed := rows[1]
	if math.Abs(fixed.Rate-1.0/3.0) > 1e-9 {
		t.Errorf("fixed Rate = %v, want %v", fixed.Rate, 1.0/3.0)
	}
}

// TestTheConfidenceIntervalIsTakenOverRepetitions pins the unit of
// independence: requests inside one repetition share a workload, so the spread
// that means anything is the spread between repetitions.
func TestTheConfidenceIntervalIsTakenOverRepetitions(t *testing.T) {
	// Two repetitions of two requests each: rates of 1.0 and 0.0.
	records := []record.Record{
		decision("broker", "r1", 0, true),
		decision("broker", "r2", 0, true),
		decision("broker", "r1", 1, false),
		decision("broker", "r2", 1, false),
	}

	row := Coverage(records)[0]

	if row.Repetitions != 2 {
		t.Fatalf("Repetitions = %d, want 2", row.Repetitions)
	}

	// Rates 1 and 0: mean 0.5, sample deviation 0.7071..., t(df=1) = 12.706,
	// half-width = 12.706 * 0.70710678 / sqrt(2) = 6.353.
	want := 12.706 * math.Sqrt(0.5) / math.Sqrt(2)
	if math.Abs(row.CIHalfWidth-want) > 1e-6 {
		t.Errorf("CIHalfWidth = %v, want %v", row.CIHalfWidth, want)
	}
}

// TestASingleRepetitionReportsNoInterval refuses to invent a spread from one
// sample, which is a number a reader would otherwise take as measured.
func TestASingleRepetitionReportsNoInterval(t *testing.T) {
	row := Coverage([]record.Record{decision("broker", "r1", 0, true)})[0]

	if row.CIHalfWidth != 0 {
		t.Errorf("CIHalfWidth = %v with one repetition, want 0", row.CIHalfWidth)
	}
}

// TestTheIntervalUsesStudentsTNotTheNormalApproximation matters because the
// experiment runs ten repetitions, where 1.96 is noticeably too narrow.
func TestTheIntervalUsesStudentsTNotTheNormalApproximation(t *testing.T) {
	records := []record.Record{}
	// Ten repetitions of one request each, alternating rates of 1 and 0.
	for repetition := range 10 {
		records = append(records, decision("broker", "r1", repetition, repetition%2 == 0))
	}

	row := Coverage(records)[0]

	// Five 1s and five 0s: mean 0.5, sample variance 10*(0.25)/9, so the
	// deviation is sqrt(2.5/9) = 0.52705. At nine degrees of freedom t is
	// 2.262, giving 2.262 * 0.52705 / sqrt(10) = 0.37700. The normal
	// approximation would report 0.32672, which is why the table exists.
	deviation := math.Sqrt(2.5 / 9.0)
	want := 2.262 * deviation / math.Sqrt(10)

	if normal := 1.96 * deviation / math.Sqrt(10); math.Abs(row.CIHalfWidth-normal) < 1e-6 {
		t.Error("the interval matches the 1.96 normal approximation, not Student's t")
	}

	if math.Abs(row.CIHalfWidth-want) > 1e-6 {
		t.Errorf("CIHalfWidth = %v, want %v (Student's t at 9 df)", row.CIHalfWidth, want)
	}
}

// TestBrokerMissedIsZeroWhenTheBrokerServesEverythingAnyoneCould is the claim
// the paper makes: the broker attains the pool's ceiling, so it can only fail
// where no vendor could have served.
func TestBrokerMissedIsZeroWhenTheBrokerServesEverythingAnyoneCould(t *testing.T) {
	records := []record.Record{
		decision("broker", "r1", 0, true),
		decision("fixed:a", "r1", 0, true),
		decision("broker", "r2", 0, false),
		decision("fixed:a", "r2", 0, false),
	}

	if missed := BrokerMissed(records); missed != 0 {
		t.Errorf("BrokerMissed = %d, want 0", missed)
	}
}

func TestBrokerMissedCountsARequestABaselineServedAndTheBrokerDidNot(t *testing.T) {
	records := []record.Record{
		decision("broker", "r1", 0, false),
		decision("fixed:a", "r1", 0, true),
	}

	if missed := BrokerMissed(records); missed != 1 {
		t.Errorf("BrokerMissed = %d, want 1", missed)
	}
}

func TestBrokerMissedSeparatesRepetitions(t *testing.T) {
	records := []record.Record{
		decision("broker", "r1", 0, true),
		decision("fixed:a", "r1", 0, true),
		decision("broker", "r1", 1, false),
		decision("fixed:a", "r1", 1, true),
	}

	if missed := BrokerMissed(records); missed != 1 {
		t.Errorf("BrokerMissed = %d, want 1 — the same request id in another repetition is another sample", missed)
	}
}

func sweepRecord(price, latency float64, vendorID string, degenerate []string) record.Record {
	return record.Record{
		Policy:   "broker",
		Weights:  engine.Weights{Price: price, Latency: latency, NetworkHops: 1 - price - latency},
		Served:   vendorID != "",
		VendorID: vendorID,
		// Two survivors, because a point is only informative about preference
		// when there was something to prefer between.
		Scores:     []engine.CandidateScore{{VendorID: "vendor-a"}, {VendorID: "vendor-b"}},
		Degenerate: degenerate,
	}
}

func TestSweepReportsTheShareOfDecisionsEachVendorWon(t *testing.T) {
	records := []record.Record{
		sweepRecord(1, 0, "vendor-a", nil),
		sweepRecord(1, 0, "vendor-a", nil),
		sweepRecord(1, 0, "vendor-b", nil),
		sweepRecord(0, 1, "vendor-b", nil),
	}

	rows := Sweep(records)

	shares := map[string]float64{}
	for _, row := range rows {
		if row.Price == 1 {
			shares[row.VendorID] = row.WinShare
		}
	}

	if math.Abs(shares["vendor-a"]-2.0/3.0) > 1e-9 {
		t.Errorf("vendor-a WinShare at price=1 is %v, want %v", shares["vendor-a"], 2.0/3.0)
	}
	if math.Abs(shares["vendor-b"]-1.0/3.0) > 1e-9 {
		t.Errorf("vendor-b WinShare at price=1 is %v, want %v", shares["vendor-b"], 1.0/3.0)
	}
}

// TestASweepPointIsDegenerateOnlyWhenEveryScoredDecisionThereWas keeps a
// partially degenerate point out of the degenerate bucket: one decision where
// the weighted criterion could not discriminate does not make the whole point
// uninformative.
func TestASweepPointIsDegenerateOnlyWhenEveryScoredDecisionThereWas(t *testing.T) {
	fully := Sweep([]record.Record{
		sweepRecord(1, 0, "vendor-a", []string{"price"}),
		sweepRecord(1, 0, "vendor-a", []string{"price"}),
	})
	if !fully[0].Degenerate {
		t.Error("a point where price carried all the weight and never discriminated is not marked degenerate")
	}

	partial := Sweep([]record.Record{
		sweepRecord(1, 0, "vendor-a", []string{"price"}),
		sweepRecord(1, 0, "vendor-a", nil),
	})
	if partial[0].Degenerate {
		t.Error("a point where price discriminated in some decisions was marked degenerate")
	}
}

func samples(durations ...int64) []runner.TimingSample {
	out := make([]runner.TimingSample, 0, len(durations))
	for _, duration := range durations {
		out = append(out, runner.TimingSample{DurationNs: duration})
	}
	return out
}

// TestTimingReportsNearestRankPercentiles checks the reported values against a
// hand-computed set. With 100 sorted samples 1..100, nearest rank puts the
// median at 50, p95 at 95 and p99 at 99.
func TestTimingReportsNearestRankPercentiles(t *testing.T) {
	durations := make([]int64, 0, 100)
	for i := int64(1); i <= 100; i++ {
		durations = append(durations, i)
	}

	row := Timing(samples(durations...))

	if row.Samples != 100 {
		t.Errorf("Samples = %d, want 100", row.Samples)
	}
	if row.MedianNs != 50 {
		t.Errorf("MedianNs = %v, want 50", row.MedianNs)
	}
	if row.P95Ns != 95 {
		t.Errorf("P95Ns = %v, want 95", row.P95Ns)
	}
	if row.P99Ns != 99 {
		t.Errorf("P99Ns = %v, want 99", row.P99Ns)
	}
}

func TestTimingSortsBeforeReporting(t *testing.T) {
	row := Timing(samples(900, 100, 500, 300, 700))

	if row.MedianNs != 500 {
		t.Errorf("MedianNs = %v, want 500 — the samples must be sorted first", row.MedianNs)
	}
}

func TestTimingOfNoSamplesReportsNothing(t *testing.T) {
	row := Timing(nil)

	if row.Samples != 0 || row.MedianNs != 0 {
		t.Errorf("Timing(nil) = %+v, want a zero row", row)
	}
}

func TestReadRecordsDecodesOneRecordPerLine(t *testing.T) {
	stream := strings.NewReader(
		`{"policy":"broker","requestId":"r1","repetition":0,"served":true,"vendorId":"vendor-a"}` + "\n" +
			`{"policy":"broker","requestId":"r2","repetition":0,"served":false}` + "\n",
	)

	records, err := ReadRecords(stream)
	if err != nil {
		t.Fatalf("ReadRecords failed: %v", err)
	}
	if len(records) != 2 {
		t.Fatalf("read %d records, want 2", len(records))
	}
	if !records[0].Served || records[0].VendorID != "vendor-a" {
		t.Errorf("first record = %+v, want the served one", records[0])
	}
	if records[1].Served {
		t.Errorf("second record = %+v, want it unserved", records[1])
	}
}

func TestWriteCoverageCSVEmitsAStableHeader(t *testing.T) {
	var sink bytes.Buffer

	rows := []CoverageRow{{Policy: "broker", Served: 2, Total: 3, Rate: 0.666667, CIHalfWidth: 0.05, Repetitions: 10}}
	if err := WriteCoverageCSV(&sink, rows); err != nil {
		t.Fatalf("WriteCoverageCSV failed: %v", err)
	}

	lines := strings.Split(strings.TrimRight(sink.String(), "\n"), "\n")
	if lines[0] != "policy,served,total,rate,ciHalfWidth,repetitions" {
		t.Errorf("header = %q, want the contract with the plotting scripts", lines[0])
	}
	if !strings.HasPrefix(lines[1], "broker,2,3,0.666667,0.050000,10") {
		t.Errorf("row = %q, want the coverage figures", lines[1])
	}
}

// TestAPointIsDegenerateOnlyWhenTheWEIGHTEDCriteriaAreDegenerate is the
// distinction that matters. networkHops is degenerate at every point, because
// nothing in production measures it — so "some criterion was degenerate" is
// always true and says nothing. What decides whether a point is informative is
// whether the criteria actually carrying weight could discriminate.
func TestAPointIsDegenerateOnlyWhenTheWeightedCriteriaAreDegenerate(t *testing.T) {
	// All weight on price, which separated the survivors: informative.
	informative := Sweep([]record.Record{{
		Policy:     "broker",
		Weights:    engine.Weights{Price: 1},
		Served:     true,
		VendorID:   "vendor-a",
		Scores:     []engine.CandidateScore{{VendorID: "vendor-a"}, {VendorID: "vendor-b"}},
		Degenerate: []string{"networkHops"},
	}})
	if informative[0].Degenerate {
		t.Error("a point weighting only price, which discriminated, was marked degenerate")
	}

	// All weight on networkHops, which nothing measures: uninformative, and
	// the winner comes from the tie-break rather than from the score.
	uninformative := Sweep([]record.Record{{
		Policy:     "broker",
		Weights:    engine.Weights{NetworkHops: 1},
		Served:     true,
		VendorID:   "vendor-a",
		Scores:     []engine.CandidateScore{{VendorID: "vendor-a"}, {VendorID: "vendor-b"}},
		Degenerate: []string{"networkHops"},
	}})
	if !uninformative[0].Degenerate {
		t.Error("a point weighting only networkHops, which nothing measures, was not marked degenerate")
	}
}

// TestUnservedRequestsDoNotDiluteTheDegeneracyRatio pins the bug this replaced:
// a request nobody could serve scored nothing, so counting it as "not
// degenerate" hid points where every scored decision was.
func TestUnservedRequestsDoNotDiluteTheDegeneracyRatio(t *testing.T) {
	rows := Sweep([]record.Record{
		{
			Policy:     "broker",
			Weights:    engine.Weights{NetworkHops: 1},
			Served:     true,
			VendorID:   "vendor-a",
			Scores:     []engine.CandidateScore{{VendorID: "vendor-a"}, {VendorID: "vendor-b"}},
			Degenerate: []string{"networkHops"},
		},
		{
			Policy:  "broker",
			Weights: engine.Weights{NetworkHops: 1},
			Served:  false,
		},
	})

	if !rows[0].Degenerate {
		t.Error("an unserved request diluted the ratio and hid a degenerate point")
	}
}
