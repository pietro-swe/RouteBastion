// Package analysis turns the recorded decisions into the numbers the paper
// reports.
//
// It lives in Go rather than in the plotting scripts because these figures are
// acceptance criteria of the experiment spec, so they are covered by the same
// test suite as the rest of the harness. The Python side only draws what this
// package computes.
package analysis

import (
	"bufio"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"sort"
	"strconv"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/record"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/runner"
)

// ReadRecords decodes a decision JSONL stream.
func ReadRecords(source io.Reader) ([]record.Record, error) {
	records := []record.Record{}

	scanner := bufio.NewScanner(source)
	scanner.Buffer(make([]byte, 0, 64*1024), 8*1024*1024)

	for scanner.Scan() {
		var decoded record.Record
		if err := json.Unmarshal(scanner.Bytes(), &decoded); err != nil {
			return nil, fmt.Errorf("could not decode a record: %w", err)
		}
		records = append(records, decoded)
	}

	return records, scanner.Err()
}

// ReadTimingSamples decodes a timing JSONL stream.
func ReadTimingSamples(source io.Reader) ([]runner.TimingSample, error) {
	samples := []runner.TimingSample{}

	scanner := bufio.NewScanner(source)
	for scanner.Scan() {
		var sample runner.TimingSample
		if err := json.Unmarshal(scanner.Bytes(), &sample); err != nil {
			return nil, fmt.Errorf("could not decode a timing sample: %w", err)
		}
		samples = append(samples, sample)
	}

	return samples, scanner.Err()
}

// CoverageRow is one policy's result.
type CoverageRow struct {
	Policy string

	Rate        float64
	CIHalfWidth float64

	Served      int
	Total       int
	Repetitions int
}

// Coverage reports the share of the workload each policy served.
//
// The rate is computed per repetition and then averaged, so the confidence
// interval is over independent repetitions rather than over individual
// requests — requests inside one repetition share a workload and are not
// independent samples of anything.
func Coverage(records []record.Record) []CoverageRow {
	type counter struct{ served, total int }

	byPolicy := map[string]map[int]*counter{}

	for _, rec := range records {
		if _, seen := byPolicy[rec.Policy]; !seen {
			byPolicy[rec.Policy] = map[int]*counter{}
		}
		if _, seen := byPolicy[rec.Policy][rec.Repetition]; !seen {
			byPolicy[rec.Policy][rec.Repetition] = &counter{}
		}

		current := byPolicy[rec.Policy][rec.Repetition]
		current.total++
		if rec.Served {
			current.served++
		}
	}

	rows := make([]CoverageRow, 0, len(byPolicy))

	for name, repetitions := range byPolicy {
		rates := make([]float64, 0, len(repetitions))
		served, total := 0, 0

		for _, current := range repetitions {
			if current.total > 0 {
				rates = append(rates, float64(current.served)/float64(current.total))
			}
			served += current.served
			total += current.total
		}

		row := CoverageRow{
			Policy:      name,
			Served:      served,
			Total:       total,
			Repetitions: len(rates),
			CIHalfWidth: confidenceHalfWidth(rates),
		}
		if total > 0 {
			row.Rate = float64(served) / float64(total)
		}

		rows = append(rows, row)
	}

	sort.Slice(rows, func(i, j int) bool { return rows[i].Policy < rows[j].Policy })
	return rows
}

// BrokerMissed counts the requests some baseline served and the broker did
// not.
//
// It should be zero: the broker considers every vendor, so it can only fail
// where no vendor could have served. A non-zero count would mean the selection
// rejected a request one of its own candidates could take, which is a defect
// rather than a result.
func BrokerMissed(records []record.Record) int {
	type key struct {
		requestID  string
		repetition int
	}

	brokerServed := map[key]bool{}
	anyServed := map[key]bool{}

	for _, rec := range records {
		id := key{requestID: rec.RequestID, repetition: rec.Repetition}
		if rec.Served {
			anyServed[id] = true
			if rec.Policy == "broker" {
				brokerServed[id] = true
			}
		}
	}

	missed := 0
	for id := range anyServed {
		if !brokerServed[id] {
			missed++
		}
	}
	return missed
}

// SweepRow is one point of the weight space.
type SweepRow struct {
	VendorID string

	Price       float64
	Latency     float64
	NetworkHops float64

	WinShare float64

	Wins  int
	Total int

	Degenerate bool
}

// Sweep reports, for each weight vector, the share of decisions each vendor
// won.
//
// A point is degenerate when EVERY criterion carrying weight there failed to
// tell the survivors apart. What matters is not whether some criterion was
// degenerate — networkHops always is, since nothing measures it — but whether
// the ones actually being weighted were. At such a point the score is the same
// for every survivor and the winner falls out of the engine's tie-break on the
// lowest vendor id, so reporting it as a preference would be reading a
// ranking out of a coin that always lands the same way.
func Sweep(records []record.Record) []SweepRow {
	type point struct {
		price, latency, hops float64
	}

	wins := map[point]map[string]int{}
	totals := map[point]int{}
	scored := map[point]int{}
	degenerate := map[point]int{}

	for _, rec := range records {
		at := point{rec.Weights.Price, rec.Weights.Latency, rec.Weights.NetworkHops}

		totals[at]++

		// A request nobody could serve scored nothing, so it says nothing
		// about whether the criteria could discriminate. Counting it would
		// dilute the ratio and hide a genuinely degenerate point.
		if len(rec.Scores) > 0 {
			scored[at]++
			if weightedCriteriaAllDegenerate(rec) {
				degenerate[at]++
			}
		}

		if !rec.Served {
			continue
		}
		if _, seen := wins[at]; !seen {
			wins[at] = map[string]int{}
		}
		wins[at][rec.VendorID]++
	}

	rows := []SweepRow{}
	for at, byVendor := range wins {
		for vendorID, won := range byVendor {
			row := SweepRow{
				VendorID:    vendorID,
				Price:       at.price,
				Latency:     at.latency,
				NetworkHops: at.hops,
				Wins:        won,
				Total:       totals[at],
				Degenerate:  scored[at] > 0 && degenerate[at] == scored[at],
			}
			if row.Total > 0 {
				row.WinShare = float64(won) / float64(row.Total)
			}
			rows = append(rows, row)
		}
	}

	sort.Slice(rows, func(i, j int) bool {
		if rows[i].Price != rows[j].Price {
			return rows[i].Price < rows[j].Price
		}
		if rows[i].Latency != rows[j].Latency {
			return rows[i].Latency < rows[j].Latency
		}
		return rows[i].VendorID < rows[j].VendorID
	})

	return rows
}

// weightedCriteriaAllDegenerate reports whether every criterion with non-zero
// weight was unable to separate the survivors of this decision.
func weightedCriteriaAllDegenerate(rec record.Record) bool {
	weighted := map[string]float64{
		"price":       rec.Weights.Price,
		"latency":     rec.Weights.Latency,
		"networkHops": rec.Weights.NetworkHops,
	}

	degenerate := map[string]bool{}
	for _, criterion := range rec.Degenerate {
		degenerate[criterion] = true
	}

	carried := 0
	for criterion, weight := range weighted {
		if weight <= 0 {
			continue
		}
		carried++
		if !degenerate[criterion] {
			return false
		}
	}

	return carried > 0
}

// TimingRow summarizes what the decision cost.
type TimingRow struct {
	MedianNs float64
	P95Ns    float64
	P99Ns    float64
	Samples  int
}

// Timing reports the median and the tail of the selection cost.
//
// Percentiles use the nearest-rank method on the sorted samples: it needs no
// interpolation choice to defend, and every reported value is one that was
// actually measured.
func Timing(samples []runner.TimingSample) TimingRow {
	if len(samples) == 0 {
		return TimingRow{}
	}

	durations := make([]float64, 0, len(samples))
	for _, sample := range samples {
		durations = append(durations, float64(sample.DurationNs))
	}
	sort.Float64s(durations)

	return TimingRow{
		MedianNs: percentile(durations, 0.50),
		P95Ns:    percentile(durations, 0.95),
		P99Ns:    percentile(durations, 0.99),
		Samples:  len(durations),
	}
}

// percentile is the nearest-rank value of a sorted slice.
func percentile(sorted []float64, fraction float64) float64 {
	if len(sorted) == 0 {
		return 0
	}

	rank := int(math.Ceil(fraction * float64(len(sorted))))
	if rank < 1 {
		rank = 1
	}
	if rank > len(sorted) {
		rank = len(sorted)
	}
	return sorted[rank-1]
}

// tCritical holds the two-sided 95% Student's t value by degrees of freedom.
//
// With ten repetitions the normal approximation of 1.96 is noticeably too
// narrow — t is 2.262 at nine degrees of freedom — and the interval is a
// number the paper states, so the correct constant matters.
var tCritical = map[int]float64{
	1: 12.706, 2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571,
	6: 2.447, 7: 2.365, 8: 2.306, 9: 2.262, 10: 2.228,
	11: 2.201, 12: 2.179, 13: 2.160, 14: 2.145, 15: 2.131,
	16: 2.120, 17: 2.110, 18: 2.101, 19: 2.093, 20: 2.086,
	21: 2.080, 22: 2.074, 23: 2.069, 24: 2.064, 25: 2.060,
	26: 2.056, 27: 2.052, 28: 2.048, 29: 2.045, 30: 2.042,
}

// confidenceHalfWidth is the half-width of the two-sided 95% interval of the
// mean. A single repetition has no spread to estimate, so it reports zero
// rather than a fabricated interval.
func confidenceHalfWidth(values []float64) float64 {
	if len(values) < 2 {
		return 0
	}

	mean := 0.0
	for _, value := range values {
		mean += value
	}
	mean /= float64(len(values))

	sumSquares := 0.0
	for _, value := range values {
		sumSquares += (value - mean) * (value - mean)
	}
	deviation := math.Sqrt(sumSquares / float64(len(values)-1))

	degreesOfFreedom := len(values) - 1
	critical, tabulated := tCritical[degreesOfFreedom]
	if !tabulated {
		critical = 1.96
	}

	return critical * deviation / math.Sqrt(float64(len(values)))
}

// WriteCoverageCSV emits the coverage table. The header is the contract with
// the plotting scripts.
func WriteCoverageCSV(sink io.Writer, rows []CoverageRow) error {
	writer := csv.NewWriter(sink)
	defer writer.Flush()

	if err := writer.Write([]string{"policy", "served", "total", "rate", "ciHalfWidth", "repetitions"}); err != nil {
		return err
	}

	for _, row := range rows {
		if err := writer.Write([]string{
			row.Policy,
			strconv.Itoa(row.Served),
			strconv.Itoa(row.Total),
			strconv.FormatFloat(row.Rate, 'f', 6, 64),
			strconv.FormatFloat(row.CIHalfWidth, 'f', 6, 64),
			strconv.Itoa(row.Repetitions),
		}); err != nil {
			return err
		}
	}

	writer.Flush()
	return writer.Error()
}

// WriteSweepCSV emits the weight sweep table.
func WriteSweepCSV(sink io.Writer, rows []SweepRow) error {
	writer := csv.NewWriter(sink)
	defer writer.Flush()

	if err := writer.Write([]string{
		"weightPrice", "weightLatency", "weightNetworkHops",
		"vendorId", "wins", "total", "winShare", "degenerate",
	}); err != nil {
		return err
	}

	for _, row := range rows {
		if err := writer.Write([]string{
			strconv.FormatFloat(row.Price, 'f', 4, 64),
			strconv.FormatFloat(row.Latency, 'f', 4, 64),
			strconv.FormatFloat(row.NetworkHops, 'f', 4, 64),
			row.VendorID,
			strconv.Itoa(row.Wins),
			strconv.Itoa(row.Total),
			strconv.FormatFloat(row.WinShare, 'f', 6, 64),
			strconv.FormatBool(row.Degenerate),
		}); err != nil {
			return err
		}
	}

	writer.Flush()
	return writer.Error()
}

// WriteTimingCSV emits the decision-cost summary.
func WriteTimingCSV(sink io.Writer, row TimingRow) error {
	writer := csv.NewWriter(sink)
	defer writer.Flush()

	if err := writer.Write([]string{"samples", "medianNs", "p95Ns", "p99Ns"}); err != nil {
		return err
	}

	if err := writer.Write([]string{
		strconv.Itoa(row.Samples),
		strconv.FormatFloat(row.MedianNs, 'f', 0, 64),
		strconv.FormatFloat(row.P95Ns, 'f', 0, 64),
		strconv.FormatFloat(row.P99Ns, 'f', 0, 64),
	}); err != nil {
		return err
	}

	writer.Flush()
	return writer.Error()
}
