package engine

import (
	"context"
	"errors"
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
