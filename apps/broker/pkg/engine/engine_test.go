package engine

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"sort"
	"sync"
	"testing"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/customerrors"
)

type fakeVendorConfigSource struct {
	configs []*VendorConfig
	err     error
}

func (f *fakeVendorConfigSource) FetchVendorConfigs(context.Context) ([]*VendorConfig, error) {
	return f.configs, f.err
}

func newTestEngine(t *testing.T, configs ...*VendorConfig) *Engine {
	t.Helper()

	engine := NewEngine(&fakeVendorConfigSource{configs: configs}, nil)
	if err := engine.Initialize(context.Background()); err != nil {
		t.Fatalf("failed to initialize engine: %v", err)
	}
	return engine
}

func testConfig(id string, mutate func(*VendorConfig)) *VendorConfig {
	config := &VendorConfig{
		ID:                     id,
		Name:                   id,
		ConnectionMethod:       Http,
		ConnectionURL:          "https://" + id + ".example.com",
		SupportsTextualAddress: true,
		MaxSyncWaypoints:       100,
		MaxAsyncWaypoints:      1000,
		PriceType:              PerRequest,
		Price:                  1,
		SLA:                    99.9,
	}
	if mutate != nil {
		mutate(config)
	}
	return config
}

func defaultInput() SelectVendorInput {
	return SelectVendorInput{
		WaypointsCount: 10,
		MinimumSLA:     99.0,
		Weights:        Weights{Price: 0.5, Latency: 0.3, NetworkHops: 0.2},
	}
}

func TestInitializePropagatesSourceFailure(t *testing.T) {
	sourceErr := errors.New("redis unreachable")
	engine := NewEngine(&fakeVendorConfigSource{err: sourceErr}, nil)

	err := engine.Initialize(context.Background())
	if err == nil {
		t.Fatal("expected Initialize to fail when the source fails")
	}
	if !errors.Is(err, sourceErr) {
		t.Errorf("expected the source error to be wrapped, got %v", err)
	}
}

func TestSelectMostSuitableVendorRejectsInvalidWeights(t *testing.T) {
	engine := newTestEngine(t, testConfig("only", nil))

	input := defaultInput()
	input.Weights = Weights{Price: 0.2, Latency: 0.2, NetworkHops: 0.2}

	_, _, err := engine.SelectMostSuitableVendor(context.Background(), input)
	if !customerrors.IsCode(err, customerrors.ErrCodeInvalidInput) {
		t.Errorf("expected ErrCodeInvalidInput, got %v", err)
	}
}

func TestSelectMostSuitableVendorReturnsNotFoundWhenAllAreFilteredOut(t *testing.T) {
	engine := newTestEngine(t, testConfig("small", func(c *VendorConfig) {
		c.MaxSyncWaypoints = 5
		c.SupportsAsync = false
	}))

	input := defaultInput()
	input.WaypointsCount = 5000

	_, _, err := engine.SelectMostSuitableVendor(context.Background(), input)
	if !customerrors.IsCode(err, customerrors.ErrCodeNotFound) {
		t.Errorf("expected ErrCodeNotFound, got %v", err)
	}
}

func TestSelectMostSuitableVendorReturnsTheOnlySurvivor(t *testing.T) {
	engine := newTestEngine(t,
		testConfig("fits", nil),
		testConfig("offline-later", nil),
	)
	engine.SetOfflineStatus("offline-later", true)

	got, _, err := engine.SelectMostSuitableVendor(context.Background(), defaultInput())
	if err != nil {
		t.Fatalf("expected a selection, got %v", err)
	}
	if got.ID != "fits" {
		t.Errorf("expected \"fits\", got %q", got.ID)
	}
}

func TestSelectMostSuitableVendorPicksTheHighestScore(t *testing.T) {
	engine := newTestEngine(t,
		testConfig("expensive-and-slow", func(c *VendorConfig) { c.Price = 10 }),
		testConfig("cheap-and-fast", func(c *VendorConfig) { c.Price = 1 }),
	)
	engine.ObserveLatency("expensive-and-slow", 400)
	engine.ObserveLatency("cheap-and-fast", 40)
	engine.ObserveNetworkHops("expensive-and-slow", 12)
	engine.ObserveNetworkHops("cheap-and-fast", 3)

	got, _, err := engine.SelectMostSuitableVendor(context.Background(), defaultInput())
	if err != nil {
		t.Fatalf("expected a selection, got %v", err)
	}
	if got.ID != "cheap-and-fast" {
		t.Errorf("expected \"cheap-and-fast\", got %q", got.ID)
	}
}

func TestSelectMostSuitableVendorBreaksTiesDeterministically(t *testing.T) {
	engine := newTestEngine(t,
		testConfig("zebra", nil),
		testConfig("alpha", nil),
		testConfig("middle", nil),
	)

	// Identical configs and no telemetry => a three-way tie every time.
	for range 20 {
		got, _, err := engine.SelectMostSuitableVendor(context.Background(), defaultInput())
		if err != nil {
			t.Fatalf("expected a selection, got %v", err)
		}
		if got.ID != "alpha" {
			t.Fatalf("expected ties to resolve to \"alpha\", got %q", got.ID)
		}
	}
}

// This is the test the whole refactor exists for: selections must not
// interfere with each other, and must not drain the shared pool.
func TestConcurrentSelectionsDoNotDrainThePool(t *testing.T) {
	engine := newTestEngine(t,
		testConfig("sync-only", func(c *VendorConfig) {
			c.MaxSyncWaypoints = 10
			c.SupportsAsync = false
		}),
		testConfig("async-capable", func(c *VendorConfig) {
			c.MaxSyncWaypoints = 10
			c.SupportsAsync = true
			c.MaxAsyncWaypoints = 10000
		}),
	)

	var wg sync.WaitGroup
	for i := range 50 {
		wg.Add(1)
		go func() {
			defer wg.Done()

			input := defaultInput()
			// Half the requests filter "sync-only" out; if narrowing mutated
			// shared state, the other half would start failing.
			if i%2 == 0 {
				input.WaypointsCount = 5000
			} else {
				input.WaypointsCount = 5
			}

			if _, _, err := engine.SelectMostSuitableVendor(context.Background(), input); err != nil {
				t.Errorf("selection %d failed: %v", i, err)
			}
		}()
	}
	wg.Wait()

	// The pool must be intact after 50 selections.
	input := defaultInput()
	input.WaypointsCount = 5
	if _, _, err := engine.SelectMostSuitableVendor(context.Background(), input); err != nil {
		t.Errorf("pool was drained by concurrent selections: %v", err)
	}
}

func TestObserveLatencyDoesNotMutateSharedConfig(t *testing.T) {
	config := testConfig("vendor", nil)
	engine := newTestEngine(t, config)

	engine.ObserveLatency("vendor", 250)

	got, _, err := engine.SelectMostSuitableVendor(context.Background(), defaultInput())
	if err != nil {
		t.Fatalf("expected a selection, got %v", err)
	}
	if got != config {
		t.Error("expected the engine to hand back the shared config pointer unchanged")
	}
}

// A single survivor is the common case after narrowing, and it is exactly
// when max == min on every criterion. Without the normalization guard this
// produces NaN scores and the selection silently fails.
func TestSelectMostSuitableVendorWithASinglePooledVendor(t *testing.T) {
	config := testConfig("lonely", nil)
	engine := newTestEngine(t, config)
	engine.ObserveLatency("lonely", 90)
	engine.ObserveNetworkHops("lonely", 4)

	got, _, err := engine.SelectMostSuitableVendor(context.Background(), defaultInput())
	if err != nil {
		t.Fatalf("expected the only vendor to be selected, got %v", err)
	}
	if got.ID != "lonely" {
		t.Errorf("expected \"lonely\", got %q", got.ID)
	}
}

func TestEngineVendorConfigLookup(t *testing.T) {
	wanted := testConfig("wanted", nil)
	engine := newTestEngine(t, wanted, testConfig("other", nil))

	got, found := engine.VendorConfig("wanted")
	if !found {
		t.Fatal("expected the config to be found")
	}
	if got != wanted {
		t.Error("expected the shared config pointer back")
	}

	if _, found := engine.VendorConfig("never-existed"); found {
		t.Error("expected an unknown id to report not found")
	}
}

// refreshableEngine builds an engine whose catalogue can be republished, so a
// refresh reads something different from what the boot read.
func refreshableEngine(t *testing.T, configs ...*VendorConfig) (*Engine, *fakeVendorConfigSource) {
	t.Helper()

	source := &fakeVendorConfigSource{configs: configs}
	engine := NewEngine(source, nil)
	if err := engine.Initialize(context.Background()); err != nil {
		t.Fatalf("failed to initialize engine: %v", err)
	}
	return engine, source
}

func republish(t *testing.T, engine *Engine, source *fakeVendorConfigSource, configs ...*VendorConfig) {
	t.Helper()

	source.configs = configs
	if err := engine.Refresh(context.Background()); err != nil {
		t.Fatalf("expected the refresh to succeed, got %v", err)
	}
}

func candidateIDs(engine *Engine) []string {
	ids := make([]string, 0)
	for _, candidate := range engine.snapshotCandidates() {
		ids = append(ids, candidate.config.ID)
	}
	sort.Strings(ids)
	return ids
}

// VCAT-07: the pool is replaced WHOLESALE, so a provider that was
// soft-deleted stops being a candidate. The previous key-by-key Set could
// only ever add, which made this fail silently.
func TestRefreshDropsAVendorAbsentFromTheNewCatalogue(t *testing.T) {
	kept, dropped := testConfig("kept", nil), testConfig("dropped", nil)
	engine, source := refreshableEngine(t, kept, dropped)

	republish(t, engine, source, kept)

	if got := candidateIDs(engine); !reflect.DeepEqual(got, []string{"kept"}) {
		t.Errorf("expected only \"kept\" to remain a candidate, got %v", got)
	}
	if _, found := engine.VendorConfig("dropped"); found {
		t.Error("expected the dropped vendor's config to be gone from the pool")
	}

	_, trace, err := engine.SelectMostSuitableVendor(context.Background(), defaultInput())
	if err != nil {
		t.Fatalf("expected a selection over the refreshed pool, got %v", err)
	}
	if trace.PoolSize != 1 {
		t.Errorf("expected a pool of 1 after the refresh, got %d", trace.PoolSize)
	}
}

// VCAT-06: the new catalogue lands as one generation. A vendor added and a
// vendor removed by the same refresh must both take effect together.
func TestRefreshReplacesTheWholeGenerationAtOnce(t *testing.T) {
	engine, source := refreshableEngine(t, testConfig("old-a", nil), testConfig("old-b", nil))

	republish(t, engine, source, testConfig("new-a", nil), testConfig("new-b", nil))

	want := []string{"new-a", "new-b"}
	if got := candidateIDs(engine); !reflect.DeepEqual(got, want) {
		t.Errorf("expected the pool to be replaced by %v, got %v", want, got)
	}
}

// VCAT-03 / AD-013: telemetry this broker observed itself survives a
// catalogue refresh unchanged. This is the feature's central invariant and it
// is asserted on the VALUE, not merely on the vendor still existing.
func TestRefreshPreservesAnObservedLatencyEWMA(t *testing.T) {
	engine, source := refreshableEngine(t, testConfig("vendor", nil))

	engine.ObserveLatency("vendor", 250)
	engine.ObserveNetworkHops("vendor", 7)
	engine.SetOfflineStatus("vendor", true)

	before, _ := engine.runtimes.Get("vendor")
	if before.LatencyMs.Value() != 250 {
		t.Fatalf("setup: expected the sample to be recorded as 250, got %v", before.LatencyMs.Value())
	}

	// The vendor is republished as a DIFFERENT config value, so the refresh
	// genuinely replaced its administered data.
	republish(t, engine, source, testConfig("vendor", func(c *VendorConfig) { c.Price = 42 }))

	after, exists := engine.runtimes.Get("vendor")
	if !exists {
		t.Fatal("expected the runtime to survive the refresh")
	}
	if after.LatencyMs.Value() != 250 {
		t.Errorf("expected the latency EWMA to survive at 250, got %v", after.LatencyMs.Value())
	}
	if after.NetworkHops.Value() != 7 {
		t.Errorf("expected the network hops EWMA to survive at 7, got %v", after.NetworkHops.Value())
	}
	if !after.IsOffline {
		t.Error("expected the observed offline flag to survive the refresh")
	}

	config, _ := engine.VendorConfig("vendor")
	if config.Price != 42 {
		t.Errorf("expected the refreshed config to carry the new price 42, got %v", config.Price)
	}
}

// VCAT-25: a vendor a refresh INTRODUCES gets a runtime seeded, so its first
// observed latency is recorded rather than discarded. ObserveLatency returns
// early on a missing runtime, so without the seeding this vendor would never
// accumulate telemetry — silently, and forever.
func TestRefreshSeedsARuntimeForANewlyPublishedVendor(t *testing.T) {
	engine, source := refreshableEngine(t, testConfig("incumbent", nil))

	republish(t, engine, source, testConfig("incumbent", nil), testConfig("newcomer", nil))

	engine.ObserveLatency("newcomer", 120)

	runtime, exists := engine.runtimes.Get("newcomer")
	if !exists {
		t.Fatal("expected the refresh to seed a runtime for the newly published vendor")
	}
	if !runtime.LatencyMs.HasSample() {
		t.Fatal("expected the first latency sample to be recorded, not discarded")
	}
	if runtime.LatencyMs.Value() != 120 {
		t.Errorf("expected the recorded latency to be 120, got %v", runtime.LatencyMs.Value())
	}
}

// VCAT-25 (ordering): runtimes are seeded BEFORE the generation becomes
// visible, never after. Once Refresh has returned the two orders are
// indistinguishable — every vendor holds a runtime either way — so the
// difference is only observable while the refresh is in flight. This probes
// that window: any config reachable through the pool must already have its
// runtime.
//
// Seeding after the swap opens exactly the gap VCAT-25 exists to close. The
// vendor is selectable, ObserveLatency finds no runtime key and returns
// early, and that vendor's first latency sample is discarded with no error
// anywhere. The generation is deliberately large so that a post-swap seeding
// loop would leave a window wide enough to observe, rather than a race this
// test would usually miss.
func TestRefreshSeedsRuntimesBeforeThePoolBecomesVisible(t *testing.T) {
	const (
		generationSize  = 500
		generationCount = 8
	)

	engine, source := refreshableEngine(t)

	stop := make(chan struct{})
	unseeded := make(chan string, 1)

	var probe sync.WaitGroup
	probe.Add(1)
	go func() {
		defer probe.Done()
		for {
			for _, config := range *engine.configs.Load() {
				if _, seeded := engine.runtimes.Get(config.ID); !seeded {
					select {
					case unseeded <- config.ID:
					default:
					}
					return
				}
			}
			select {
			case <-stop:
				return
			default:
			}
		}
	}()

	// Several generations, each introducing vendors the previous one did not
	// have, so the probe gets repeated independent chances to catch an
	// unseeded window. One generation alone caught a post-swap seeding loop
	// in only 18 of 20 runs, which is not a gate.
	var err error
	for generation := range generationCount {
		published := make([]*VendorConfig, 0, generationSize)
		for i := range generationSize {
			published = append(
				published,
				testConfig(fmt.Sprintf("vendor-%d-%03d", generation, i), nil),
			)
		}
		source.configs = published

		if err = engine.Refresh(context.Background()); err != nil {
			break
		}
	}
	close(stop)
	probe.Wait()

	if err != nil {
		t.Fatalf("expected the refresh to succeed, got %v", err)
	}

	select {
	case id := <-unseeded:
		t.Fatalf(
			"vendor %q was reachable in the pool before its runtime was seeded: a refresh "+
				"must seed runtimes before it swaps the generation, or that vendor's first "+
				"latency sample is silently discarded",
			id,
		)
	default:
	}
}

// VCAT-14: a selection completes against the snapshot it already took. The
// refresh publishes a different generation; the working set in flight is
// untouched by it.
func TestSelectionCompletesAgainstTheSnapshotItAlreadyTook(t *testing.T) {
	engine, source := refreshableEngine(t, testConfig("in-flight", nil))

	inFlight := engine.snapshotCandidates()

	republish(t, engine, source, testConfig("published-later", nil))

	if len(inFlight) != 1 || inFlight[0].config.ID != "in-flight" {
		t.Fatalf("expected the in-flight snapshot to be untouched by the refresh, got %v", inFlight)
	}
	if got := candidateIDs(engine); !reflect.DeepEqual(got, []string{"published-later"}) {
		t.Errorf("expected the refresh to have landed for the next selection, got %v", got)
	}
}

// VCAT-06 / VCAT-14: refreshes landing under concurrent selections never
// produce an error and never yield a vendor from no generation at all — which
// is what a half-applied pool would look like. Run with -race.
func TestConcurrentSelectionsSurviveRefreshes(t *testing.T) {
	engine, source := refreshableEngine(t, testConfig("generation-0", nil))

	generations := make(chan []*VendorConfig)
	var refreshing sync.WaitGroup
	refreshing.Add(1)
	go func() {
		defer refreshing.Done()
		for configs := range generations {
			source.configs = configs
			if err := engine.Refresh(context.Background()); err != nil {
				t.Errorf("refresh failed: %v", err)
			}
		}
	}()

	known := map[string]bool{"generation-0": true}
	for generation := 1; generation <= 20; generation++ {
		id := fmt.Sprintf("generation-%d", generation)
		known[id] = true
		generations <- []*VendorConfig{testConfig(id, nil)}

		var selecting sync.WaitGroup
		for range 10 {
			selecting.Add(1)
			go func() {
				defer selecting.Done()

				winner, _, err := engine.SelectMostSuitableVendor(context.Background(), defaultInput())
				if err != nil {
					t.Errorf("selection failed during a refresh: %v", err)
					return
				}
				if !known[winner.ID] {
					t.Errorf("selection returned %q, which belongs to no published generation", winner.ID)
				}
			}()
		}
		selecting.Wait()
	}

	close(generations)
	refreshing.Wait()
}

// VCAT-11: a refresh that cannot read the catalogue leaves the previous
// generation in place. The pool is never emptied by a cache blip.
func TestRefreshFailurePreservesThePreviousGeneration(t *testing.T) {
	engine, source := refreshableEngine(t, testConfig("incumbent", nil))

	source.err = errors.New("redis unreachable")
	if err := engine.Refresh(context.Background()); err == nil {
		t.Fatal("expected the refresh to report the source failure")
	}

	if got := candidateIDs(engine); !reflect.DeepEqual(got, []string{"incumbent"}) {
		t.Errorf("expected the previous generation to be kept, got %v", got)
	}
}
