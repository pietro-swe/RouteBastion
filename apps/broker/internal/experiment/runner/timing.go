package runner

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/manifest"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/policy"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/workload"
)

const timingFile = "timing.jsonl"

// TimingSample is one measurement of the decision itself.
//
// The pool size and the waypoint count travel with it because the cost of a
// selection scales with both: the funnel walks the pool, and the effective
// price of a per-waypoint vendor depends on the route (AD-017). A single
// aggregate number over mixed inputs would hide that.
type TimingSample struct {
	RequestID string `json:"requestId"`

	DurationNs     int64 `json:"durationNs"`
	WaypointsCount int64 `json:"waypointsCount"`

	Repetition int `json:"repetition"`
	PoolSize   int `json:"poolSize"`
}

// RunTiming measures what the decision costs, and nothing else.
//
// Only SelectMostSuitableVendor is inside the clock: generating the workload
// and writing the results are the harness's own overhead, and folding them in
// would inflate a number the paper reports as the cost of brokering.
//
// Samples go to their own file so the decision records stay byte-identical
// between runs — timing is inherently not reproducible, and mixing it into the
// records would destroy the one property that makes them comparable.
func RunTiming(ctx context.Context, cfg Config) (summary Summary, err error) {
	samplesPath := filepath.Join(cfg.OutDir, timingFile)

	if err := prepare(cfg.OutDir, samplesPath, cfg.Force); err != nil {
		return Summary{}, err
	}

	engines, err := policy.NewEngines(ctx, cfg.Snapshot)
	if err != nil {
		return Summary{}, fmt.Errorf("could not build the engines: %w", err)
	}
	broker := policy.NewBroker(engines.Full)

	file, err := os.OpenFile(samplesPath, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return Summary{}, fmt.Errorf("could not open %q: %w", samplesPath, err)
	}
	defer func() {
		if closeErr := file.Close(); closeErr != nil && err == nil {
			summary, err = Summary{}, fmt.Errorf("could not close %q: %w", samplesPath, closeErr)
		}
	}()

	encoder := json.NewEncoder(file)
	written := 0

	for repetition := range cfg.Repetitions {
		requests := workload.
			New(cfg.Workload, workload.SubSeed(cfg.WorkloadSeed, repetition)).
			Generate()

		for _, request := range requests {
			started := time.Now()
			decision := broker.Decide(ctx, request.Input)
			elapsed := time.Since(started)

			if err := fatal(decision, broker.Name(), request.ID); err != nil {
				return Summary{}, err
			}

			poolSize := 0
			if decision.Trace != nil {
				poolSize = decision.Trace.PoolSize
			}

			sample := TimingSample{
				RequestID:      request.ID,
				DurationNs:     elapsed.Nanoseconds(),
				WaypointsCount: request.Input.WaypointsCount,
				Repetition:     repetition,
				PoolSize:       poolSize,
			}

			if err := encoder.Encode(sample); err != nil {
				return Summary{}, fmt.Errorf("could not write a timing sample: %w", err)
			}
			written++
		}
	}

	manifestPath := filepath.Join(cfg.OutDir, "timing-"+manifestFile)
	if err := manifest.Write(manifestPath, manifest.New(manifest.Params{
		StartedAt:      time.Now().UTC(),
		Snapshot:       cfg.Snapshot,
		RunID:          cfg.RunID,
		Mode:           "timing",
		Commit:         manifest.Revision(),
		WorkloadConfig: cfg.Workload,
		WorkloadSeed:   cfg.WorkloadSeed,
		Repetitions:    cfg.Repetitions,
	})); err != nil {
		return Summary{}, err
	}

	return Summary{RecordsPath: samplesPath, ManifestPath: manifestPath, Records: written}, nil
}
