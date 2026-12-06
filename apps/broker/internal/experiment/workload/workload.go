// Package workload generates, deterministically, the requests one experiment
// run evaluates.
//
// The engine consumes only counts and flags — waypoint count, whether the
// route needs textual addresses, the minimum SLA and the required
// certificates. It never sees a coordinate. So the generator produces no
// geometry at all: for a selection experiment the geography is irrelevant,
// which is a limitation to declare in the paper rather than a shortcut taken
// here.
package workload

import (
	"fmt"
	"math/rand/v2"
	"sort"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

// Config is every knob of the generated workload. The waypoint bounds and the
// textual-address share are explicit parameters because they are what decides
// which vendors can serve a request at all — the whole subject of the coverage
// experiment.
type Config struct {
	RequiredCertificates []engine.SecurityCertificate

	// WaypointDistribution, when non-empty, replaces the uniform draw with a
	// sample from an empirical distribution, and MinWaypoints/MaxWaypoints are
	// then ignored. It travels by value so a manifest records the exact shape a
	// run used, not a reference to a file that may since have changed.
	WaypointDistribution []WaypointBin

	Weights engine.Weights

	// TextualAddressShare is the fraction of requests carrying at least one
	// textual address, in [0, 1].
	TextualAddressShare float64

	MinimumSLA float64

	MinWaypoints int64
	MaxWaypoints int64

	Count int
}

// WaypointBin is one point of an empirical waypoint-count distribution:
// Weight is the share of routes observed with exactly Waypoints stops.
type WaypointBin struct {
	Waypoints int64   `json:"waypoints"`
	Weight    float64 `json:"weight"`
}

// Request is one generated selection, with an id stable across policies so the
// same request can be compared between them.
type Request struct {
	ID    string
	Input engine.SelectVendorInput
}

type Generator struct {
	rng *rand.Rand

	// cumulative is the CDF of cfg.WaypointDistribution, normalized so the last
	// entry is exactly 1. Normalizing here rather than demanding an exact sum
	// lets the distribution file carry rounded weights, which is what a derived
	// distribution actually has.
	cumulative []float64

	cfg Config
}

func New(cfg Config, seed int64) *Generator {
	return &Generator{
		rng:        rand.New(rand.NewPCG(uint64(seed), 0)),
		cumulative: buildCumulative(cfg.WaypointDistribution),
		cfg:        cfg,
	}
}

func buildCumulative(bins []WaypointBin) []float64 {
	if len(bins) == 0 {
		return nil
	}

	cumulative := make([]float64, len(bins))
	running := 0.0
	for i, bin := range bins {
		running += bin.Weight
		cumulative[i] = running
	}

	if running <= 0 {
		return nil
	}

	for i := range cumulative {
		cumulative[i] /= running
	}
	// The division leaves the last entry at 1 only up to rounding, and a draw
	// above it would fall through the search below.
	cumulative[len(cumulative)-1] = 1

	return cumulative
}

// drawWaypoints samples the empirical distribution when one is configured, and
// otherwise falls back to the uniform draw over the configured bounds.
func (g *Generator) drawWaypoints() int64 {
	if g.cumulative != nil {
		u := g.rng.Float64()
		index := sort.SearchFloat64s(g.cumulative, u)
		if index >= len(g.cfg.WaypointDistribution) {
			index = len(g.cfg.WaypointDistribution) - 1
		}
		return g.cfg.WaypointDistribution[index].Waypoints
	}

	span := g.cfg.MaxWaypoints - g.cfg.MinWaypoints + 1
	if span <= 1 {
		return g.cfg.MinWaypoints
	}
	return g.cfg.MinWaypoints + g.rng.Int64N(span)
}

// Generate produces the whole workload in one pass. The same config and seed
// always produce the same slice, which is what lets a run be reproduced from a
// single number.
func (g *Generator) Generate() []Request {
	requests := make([]Request, 0, g.cfg.Count)

	for i := range g.cfg.Count {
		waypoints := g.drawWaypoints()

		requests = append(requests, Request{
			ID: fmt.Sprintf("req-%06d", i),
			Input: engine.SelectVendorInput{
				RequiredCertificates:   g.cfg.RequiredCertificates,
				Weights:                g.cfg.Weights,
				WaypointsCount:         waypoints,
				MinimumSLA:             g.cfg.MinimumSLA,
				RequiresTextualAddress: g.rng.Float64() < g.cfg.TextualAddressShare,
			},
		})
	}

	return requests
}

// SubSeed derives the seed of one repetition from the run's single seed, so a
// run stays reproducible from that one number while repetitions still differ
// from each other.
//
// The mixing matters: deriving by addition would make repetition 1 of seed 1
// identical to repetition 0 of seed 2, quietly correlating runs that are meant
// to be independent samples.
func SubSeed(seed int64, repetition int) int64 {
	const (
		goldenGamma = 0x9E3779B97F4A7C15
		mixA        = 0xBF58476D1CE4E5B9
		mixB        = 0x94D049BB133111EB
	)

	state := uint64(seed) + uint64(repetition+1)*goldenGamma
	state ^= state >> 30
	state *= mixA
	state ^= state >> 27
	state *= mixB
	state ^= state >> 31

	return int64(state)
}
