// Package runner orchestrates one experiment: it builds the pool, generates
// the workload, walks it through every policy and writes the decisions.
package runner

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/manifest"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/policy"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/record"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/snapshot"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/workload"
)

const (
	coverageFile = "coverage.jsonl"
	manifestFile = "manifest.json"
)

// Config is one coverage run.
type Config struct {
	Snapshot *snapshot.Snapshot

	RunID  string
	OutDir string

	Workload workload.Config

	WorkloadSeed int64
	PolicySeed   int64

	Repetitions int

	// Force overwrites results already sitting in OutDir. Without it an
	// existing run is left alone: silently replacing the numbers a figure was
	// drawn from is how a paper ends up citing data nobody can reproduce.
	Force bool
}

// Summary is what a finished run reports back.
type Summary struct {
	RecordsPath  string
	ManifestPath string
	Records      int
}

// RunCoverage measures what fraction of the workload each policy can serve.
//
// The workload is generated once per repetition and walked by every policy, so
// the policies are compared on identical requests rather than on separately
// drawn ones — otherwise a difference in coverage could be a difference in
// workload.
func RunCoverage(ctx context.Context, cfg Config) (summary Summary, err error) {
	recordsPath := filepath.Join(cfg.OutDir, coverageFile)

	if err := prepare(cfg.OutDir, recordsPath, cfg.Force); err != nil {
		return Summary{}, err
	}

	engines, err := policy.NewEngines(ctx, cfg.Snapshot)
	if err != nil {
		return Summary{}, fmt.Errorf("could not build the engines: %w", err)
	}

	file, err := os.OpenFile(recordsPath, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return Summary{}, fmt.Errorf("could not open %q: %w", recordsPath, err)
	}

	// Close is checked rather than deferred blindly: a failure to flush the
	// last records would otherwise turn into a truncated results file that
	// still reported success.
	defer func() {
		if closeErr := file.Close(); closeErr != nil && err == nil {
			summary, err = Summary{}, fmt.Errorf("could not close %q: %w", recordsPath, closeErr)
		}
	}()

	writer := record.NewWriter(file)
	written := 0

	for repetition := range cfg.Repetitions {
		requests := workload.
			New(cfg.Workload, workload.SubSeed(cfg.WorkloadSeed, repetition)).
			Generate()

		for _, current := range policies(engines, workload.SubSeed(cfg.PolicySeed, repetition)) {
			for _, request := range requests {
				decision := current.Decide(ctx, request.Input)

				if err := fatal(decision, current.Name(), request.ID); err != nil {
					return Summary{}, err
				}

				meta := record.Meta{
					RunID:      cfg.RunID,
					Policy:     current.Name(),
					RequestID:  request.ID,
					Repetition: repetition,
				}

				rec := record.New(meta, request.Input, decision.VendorID, decision.Trace, decision.Err)
				if err := writer.Write(rec); err != nil {
					return Summary{}, fmt.Errorf("could not write a record: %w", err)
				}
				written++
			}
		}
	}

	manifestPath := filepath.Join(cfg.OutDir, manifestFile)
	if err := manifest.Write(manifestPath, manifest.New(manifest.Params{
		StartedAt:      time.Now().UTC(),
		Snapshot:       cfg.Snapshot,
		RunID:          cfg.RunID,
		Mode:           "coverage",
		Commit:         manifest.Revision(),
		WorkloadConfig: cfg.Workload,
		WorkloadSeed:   cfg.WorkloadSeed,
		PolicySeed:     cfg.PolicySeed,
		Repetitions:    cfg.Repetitions,
	})); err != nil {
		return Summary{}, err
	}

	return Summary{RecordsPath: recordsPath, ManifestPath: manifestPath, Records: written}, nil
}

// policies returns the comparison set in a fixed order, so the records file is
// byte-identical between two runs of the same seed.
func policies(engines *policy.Engines, policySeed int64) []policy.Policy {
	all := make([]policy.Policy, 0, len(engines.VendorID)+2)
	all = append(all, policy.NewBroker(engines.Full))

	for _, vendorID := range engines.VendorID {
		all = append(all, policy.NewFixed(vendorID, engines.ByVendor[vendorID]))
	}

	return append(all, policy.NewRandom(engines, policySeed))
}

// fatal separates the result from the fault. A policy that found nobody is the
// very thing this experiment measures, so it is recorded and the run goes on;
// anything else means the experiment is misconfigured and must stop before it
// produces numbers nobody should trust.
func fatal(decision policy.Decision, policyName, requestID string) error {
	if decision.Err == nil || policy.IsNoVendorAvailable(decision.Err) {
		return nil
	}
	return fmt.Errorf("policy %s failed on request %s: %w", policyName, requestID, decision.Err)
}

func prepare(outDir, recordsPath string, force bool) error {
	if err := os.MkdirAll(outDir, 0o750); err != nil {
		return fmt.Errorf("could not create the output directory %q: %w", outDir, err)
	}

	if _, err := os.Stat(recordsPath); err == nil && !force {
		return fmt.Errorf("%q already holds results; pass Force to overwrite them", recordsPath)
	}
	return nil
}
