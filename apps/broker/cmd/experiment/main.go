// Command experiment runs one measurement over the broker's selection engine.
//
// It is deliberately thin: flags in, one runner call out. Everything that
// decides a number lives in internal/experiment, where it is covered by tests.
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/analysis"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/runner"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/snapshot"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/workload"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

type options struct {
	mode         string
	catalogue    string
	telemetry    string
	waypointDist string
	out          string
	runID        string

	seed        int64
	policySeed  int64
	repetitions int

	count               int
	minWaypoints        int64
	maxWaypoints        int64
	textualAddressShare float64
	minimumSLA          float64

	weightPrice   float64
	weightLatency float64
	weightHops    float64

	step float64

	force bool
}

func main() {
	opts := parse()

	if err := run(context.Background(), opts); err != nil {
		log.Fatalf("[experiment] %v", err)
	}
}

func parse() options {
	var opts options

	flag.StringVar(&opts.mode, "mode", "coverage", "coverage, sweep, timing or analyse")
	flag.StringVar(&opts.catalogue, "catalogue", "tests/experiments/snapshots/paper-pool.catalogue.json", "path to the vendor catalogue")
	flag.StringVar(&opts.telemetry, "telemetry", "tests/experiments/snapshots/paper-pool.telemetry.json", "path to the synthetic telemetry seed")
	flag.StringVar(&opts.out, "out", "tests/experiments/results", "directory the results are written to")
	flag.StringVar(&opts.runID, "run-id", "run-1", "identifier carried by every record of this run")

	flag.Int64Var(&opts.seed, "seed", 42, "workload seed; the run reproduces from this number")
	flag.Int64Var(&opts.policySeed, "policy-seed", 99, "seed of the random baseline, kept separate from the workload's")
	flag.IntVar(&opts.repetitions, "repetitions", 10, "independent repetitions, for the confidence interval")

	flag.IntVar(&opts.count, "count", 500, "requests per repetition")
	flag.StringVar(&opts.waypointDist, "waypoint-dist", "",
		"path to an empirical waypoint distribution; overrides -min-waypoints/-max-waypoints")

	flag.Int64Var(&opts.minWaypoints, "min-waypoints", 5, "fewest intermediate waypoints in a generated request")
	flag.Int64Var(&opts.maxWaypoints, "max-waypoints", 40, "most intermediate waypoints in a generated request")
	flag.Float64Var(&opts.textualAddressShare, "address-share", 0.3, "fraction of requests carrying a textual address")
	flag.Float64Var(&opts.minimumSLA, "min-sla", 0, "minimum SLA a vendor must meet")

	flag.Float64Var(&opts.weightPrice, "weight-price", 0.5, "price weight (coverage and timing modes)")
	flag.Float64Var(&opts.weightLatency, "weight-latency", 0.5, "latency weight (coverage and timing modes)")
	flag.Float64Var(&opts.weightHops, "weight-hops", 0, "network hops weight (coverage and timing modes)")

	flag.Float64Var(&opts.step, "step", 0.05, "granularity of the weight sweep")

	flag.BoolVar(&opts.force, "force", false, "overwrite results already in the output directory")

	flag.Parse()
	return opts
}

func run(ctx context.Context, opts options) error {
	// Analysing reads results that already exist, so it needs no pool.
	if opts.mode == "analyse" {
		return analyse(opts.out)
	}

	loaded, err := snapshot.Load(opts.catalogue, opts.telemetry)
	if err != nil {
		return err
	}

	// The bounds stay in the manifest for the record, but the distribution wins
	// when both are present, so the run's shape is never ambiguous.
	var distribution []workload.WaypointBin
	if opts.waypointDist != "" {
		file, err := workload.LoadDistribution(opts.waypointDist)
		if err != nil {
			return err
		}
		distribution = file.Bins
	}

	generated := workload.Config{
		Count:                opts.count,
		MinWaypoints:         opts.minWaypoints,
		MaxWaypoints:         opts.maxWaypoints,
		WaypointDistribution: distribution,
		TextualAddressShare:  opts.textualAddressShare,
		MinimumSLA:           opts.minimumSLA,
		Weights: engine.Weights{
			Price:       opts.weightPrice,
			Latency:     opts.weightLatency,
			NetworkHops: opts.weightHops,
		},
	}

	cfg := runner.Config{
		Snapshot:     loaded,
		RunID:        opts.runID,
		OutDir:       opts.out,
		Workload:     generated,
		WorkloadSeed: opts.seed,
		PolicySeed:   opts.policySeed,
		Repetitions:  opts.repetitions,
		Force:        opts.force,
	}

	var summary runner.Summary

	switch opts.mode {
	case "coverage":
		summary, err = runner.RunCoverage(ctx, cfg)
	case "sweep":
		summary, err = runner.RunSweep(ctx, runner.SweepConfig{
			Snapshot:     loaded,
			RunID:        opts.runID,
			OutDir:       opts.out,
			Workload:     generated,
			WorkloadSeed: opts.seed,
			Step:         opts.step,
			Force:        opts.force,
		})
	case "timing":
		summary, err = runner.RunTiming(ctx, cfg)
	default:
		return fmt.Errorf("unknown mode %q: want coverage, sweep, timing or analyse", opts.mode)
	}

	if err != nil {
		return err
	}

	_, err = fmt.Fprintf(
		os.Stdout,
		"%s: %d records\n  records:  %s\n  manifest: %s\n",
		opts.mode, summary.Records, summary.RecordsPath, summary.ManifestPath,
	)
	return err
}

// analyse turns whatever results are in the directory into the CSV tables the
// plotting scripts read. Each input is optional: a run that only measured
// coverage still analyses.
func analyse(outDir string) error {
	steps := []struct {
		convert func(io.Reader, io.Writer) error
		name    string
		input   string
		output  string
	}{
		{convertCoverage, "coverage", "coverage.jsonl", "coverage.csv"},
		{convertSweep, "sweep", "sweep.jsonl", "sweep.csv"},
		{convertTiming, "timing", "timing.jsonl", "timing.csv"},
	}

	analysed := 0

	for _, step := range steps {
		inputPath := filepath.Join(outDir, step.input)

		source, err := os.Open(inputPath)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return fmt.Errorf("could not open %q: %w", inputPath, err)
		}

		outputPath := filepath.Join(outDir, step.output)
		sink, err := os.Create(outputPath)
		if err != nil {
			_ = source.Close()
			return fmt.Errorf("could not create %q: %w", outputPath, err)
		}

		convertErr := step.convert(source, sink)
		_ = source.Close()
		closeErr := sink.Close()

		if convertErr != nil {
			return fmt.Errorf("could not analyse %s: %w", step.name, convertErr)
		}
		if closeErr != nil {
			return fmt.Errorf("could not close %q: %w", outputPath, closeErr)
		}

		if _, err := fmt.Fprintf(os.Stdout, "%s -> %s\n", step.input, outputPath); err != nil {
			return err
		}
		analysed++
	}

	if analysed == 0 {
		return fmt.Errorf("no results to analyse in %q", outDir)
	}
	return nil
}

func convertCoverage(source io.Reader, sink io.Writer) error {
	records, err := analysis.ReadRecords(source)
	if err != nil {
		return err
	}

	// The broker considers every vendor, so it can only fail where no vendor
	// could have served. A non-zero count is a defect, not a result, and the
	// paper should not be written around numbers that carry one.
	if missed := analysis.BrokerMissed(records); missed != 0 {
		return fmt.Errorf("the broker missed %d requests a baseline served", missed)
	}

	return analysis.WriteCoverageCSV(sink, analysis.Coverage(records))
}

func convertSweep(source io.Reader, sink io.Writer) error {
	records, err := analysis.ReadRecords(source)
	if err != nil {
		return err
	}
	return analysis.WriteSweepCSV(sink, analysis.Sweep(records))
}

func convertTiming(source io.Reader, sink io.Writer) error {
	samples, err := analysis.ReadTimingSamples(source)
	if err != nil {
		return err
	}
	return analysis.WriteTimingCSV(sink, analysis.Timing(samples))
}
