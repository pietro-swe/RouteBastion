// Package manifest makes a run reproducible and every figure traceable back to
// the run that produced it.
//
// The telemetry seed travels by VALUE, not only as a digest. The engine's
// scorecards record a criterion's value but not whether it had a sample at
// all, so "no observation" and "observed zero" are indistinguishable in the
// trace. Listing every vendor here — with nulls where nothing was seeded — is
// what lets the analysis tell the two apart, and what keeps visible that these
// figures are synthetic parameters rather than measurements.
package manifest

import (
	"encoding/json"
	"fmt"
	"os"
	"runtime/debug"
	"time"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/snapshot"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/experiment/workload"
)

// Manifest is everything needed to run the same experiment again and get the
// same numbers.
type Manifest struct {
	StartedAt time.Time `json:"startedAt"`

	TelemetrySeed map[string]snapshot.VendorTelemetry `json:"telemetrySeed"`

	RunID           string `json:"runId"`
	Mode            string `json:"mode"`
	Commit          string `json:"commit"`
	CatalogueSHA256 string `json:"catalogueSha256"`
	TelemetrySHA256 string `json:"telemetrySha256"`

	WorkloadConfig workload.Config `json:"workloadConfig"`

	WorkloadSeed int64 `json:"workloadSeed"`
	PolicySeed   int64 `json:"policySeed"`

	Repetitions int `json:"repetitions"`
}

// Params is what the caller knows; the snapshot supplies the rest.
type Params struct {
	StartedAt time.Time

	Snapshot *snapshot.Snapshot

	RunID  string
	Mode   string
	Commit string

	WorkloadConfig workload.Config

	WorkloadSeed int64
	PolicySeed   int64

	Repetitions int
}

// New fills a manifest, listing EVERY vendor in the pool under TelemetrySeed —
// including the ones the seed file never mentioned, which appear with null
// criteria. An unseeded vendor is scored neutral by AD-016 rather than as a
// zero, and that distinction has to survive into the record of the run or the
// analysis cannot make it.
func New(params Params) Manifest {
	seed := make(map[string]snapshot.VendorTelemetry, len(params.Snapshot.VendorIDs()))
	for _, vendorID := range params.Snapshot.VendorIDs() {
		seed[vendorID] = params.Snapshot.Telemetry[vendorID]
	}

	return Manifest{
		StartedAt:       params.StartedAt,
		TelemetrySeed:   seed,
		RunID:           params.RunID,
		Mode:            params.Mode,
		Commit:          params.Commit,
		CatalogueSHA256: params.Snapshot.CatalogueSHA256,
		TelemetrySHA256: params.Snapshot.TelemetrySHA256,
		WorkloadConfig:  params.WorkloadConfig,
		WorkloadSeed:    params.WorkloadSeed,
		PolicySeed:      params.PolicySeed,
		Repetitions:     params.Repetitions,
	}
}

// Write saves the manifest beside the results it describes.
func Write(path string, m Manifest) error {
	payload, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return fmt.Errorf("could not encode the manifest: %w", err)
	}

	if err := os.WriteFile(path, append(payload, '\n'), 0o600); err != nil {
		return fmt.Errorf("could not write the manifest to %q: %w", path, err)
	}
	return nil
}

// Revision reports the commit the binary was built from, so a figure can be
// traced to the code that produced it. It is "unknown" when the build carries
// no VCS stamp, which is the case under `go test`.
func Revision() string {
	info, ok := debug.ReadBuildInfo()
	if !ok {
		return "unknown"
	}

	for _, setting := range info.Settings {
		if setting.Key == "vcs.revision" && setting.Value != "" {
			return setting.Value
		}
	}
	return "unknown"
}
