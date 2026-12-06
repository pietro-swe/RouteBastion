package runner

import (
	"context"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"time"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/manifest"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/policy"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/record"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/snapshot"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/workload"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

const sweepFile = "sweep.jsonl"

// SweepConfig is one walk across the weight space.
//
// Only the broker policy runs: the sweep characterizes the SELECTION
// function, and the baselines ignore weights entirely. The Weights in the
// workload config are ignored for the same reason — each point supplies its
// own.
type SweepConfig struct {
	Snapshot *snapshot.Snapshot

	RunID  string
	OutDir string

	Workload workload.Config

	WorkloadSeed int64

	// Step is the granularity of the walk: 0.05 visits every weight in
	// hundredths of five.
	Step float64

	Force bool
}

// WeightVectors enumerates every non-negative weight vector that sums to 1 at
// the given step.
//
// The last component is COMPUTED from the other two rather than accumulated,
// so the sum closes exactly instead of drifting: adding 0.05 twenty times does
// not land on 1, and the engine rejects a vector that misses it by more than
// 1e-6.
func WeightVectors(step float64) ([]engine.Weights, error) {
	if step <= 0 || step > 1 {
		return nil, fmt.Errorf("weight step %v must be greater than 0 and at most 1", step)
	}

	steps := int(math.Round(1 / step))
	if math.Abs(float64(steps)*step-1) > 1e-9 {
		return nil, fmt.Errorf("weight step %v does not divide 1 evenly", step)
	}

	vectors := make([]engine.Weights, 0, (steps+1)*(steps+2)/2)

	for i := 0; i <= steps; i++ {
		for j := 0; i+j <= steps; j++ {
			price := float64(i) * step
			latency := float64(j) * step

			hops := 1 - price - latency
			// Float error can leave a hair below zero on the boundary where
			// price and latency already account for the whole budget.
			if hops < 0 {
				hops = 0
			}

			vector := engine.Weights{Price: price, Latency: latency, NetworkHops: hops}
			if err := vector.Validate(); err != nil {
				return nil, fmt.Errorf("generated weights %+v are invalid: %w", vector, err)
			}

			vectors = append(vectors, vector)
		}
	}

	return vectors, nil
}

// RunSweep evaluates one workload at every point of the weight space, so the
// only thing varying between points is the weights.
func RunSweep(ctx context.Context, cfg SweepConfig) (summary Summary, err error) {
	recordsPath := filepath.Join(cfg.OutDir, sweepFile)

	if err := prepare(cfg.OutDir, recordsPath, cfg.Force); err != nil {
		return Summary{}, err
	}

	vectors, err := WeightVectors(cfg.Step)
	if err != nil {
		return Summary{}, err
	}

	engines, err := policy.NewEngines(ctx, cfg.Snapshot)
	if err != nil {
		return Summary{}, fmt.Errorf("could not build the engines: %w", err)
	}
	broker := policy.NewBroker(engines.Full)

	// One workload, walked at every point. Redrawing per point would confound
	// a change of weights with a change of requests.
	requests := workload.New(cfg.Workload, cfg.WorkloadSeed).Generate()

	file, err := os.OpenFile(recordsPath, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return Summary{}, fmt.Errorf("could not open %q: %w", recordsPath, err)
	}
	defer func() {
		if closeErr := file.Close(); closeErr != nil && err == nil {
			summary, err = Summary{}, fmt.Errorf("could not close %q: %w", recordsPath, closeErr)
		}
	}()

	writer := record.NewWriter(file)
	written := 0

	for _, vector := range vectors {
		for _, request := range requests {
			input := request.Input
			input.Weights = vector

			decision := broker.Decide(ctx, input)
			if err := fatalAt(decision, vector, request.ID); err != nil {
				return Summary{}, err
			}

			meta := record.Meta{RunID: cfg.RunID, Policy: broker.Name(), RequestID: request.ID}

			if err := writer.Write(
				record.New(meta, input, decision.VendorID, decision.Trace, decision.Err),
			); err != nil {
				return Summary{}, fmt.Errorf("could not write a record: %w", err)
			}
			written++
		}
	}

	manifestPath := filepath.Join(cfg.OutDir, "sweep-"+manifestFile)
	if err := manifest.Write(manifestPath, manifest.New(manifest.Params{
		StartedAt:      time.Now().UTC(),
		Snapshot:       cfg.Snapshot,
		RunID:          cfg.RunID,
		Mode:           "sweep",
		Commit:         manifest.Revision(),
		WorkloadConfig: cfg.Workload,
		WorkloadSeed:   cfg.WorkloadSeed,
		Repetitions:    1,
	})); err != nil {
		return Summary{}, err
	}

	return Summary{RecordsPath: recordsPath, ManifestPath: manifestPath, Records: written}, nil
}

// fatalAt names the offending weight vector. A point silently skipped would
// leave a hole in the swept space that nobody would notice in the results.
func fatalAt(decision policy.Decision, vector engine.Weights, requestID string) error {
	if decision.Err == nil || policy.IsNoVendorAvailable(decision.Err) {
		return nil
	}
	return fmt.Errorf(
		"weights %+v failed on request %s: %w",
		vector, requestID, decision.Err,
	)
}
