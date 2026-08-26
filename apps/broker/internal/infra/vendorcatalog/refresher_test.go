package vendorcatalog

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

var errRefreshFailed = errors.New("could not read key \"vendorcatalog:v1\": connection refused")

// --- test doubles -----------------------------------------------------

// scriptedCatalogue is an engine.VendorConfigSource that replays scripted
// answers in order and repeats the last one, so a test states only the reads
// it cares about. The engine is deliberately the real one: VCAT-11 is a
// statement about the pool, and only a real pool can prove it.
type scriptedCatalogue struct {
	replies []catalogueReply
	calls   int
}

type catalogueReply struct {
	configs []*engine.VendorConfig
	err     error
}

func (s *scriptedCatalogue) FetchVendorConfigs(context.Context) ([]*engine.VendorConfig, error) {
	index := s.calls
	if index >= len(s.replies) {
		index = len(s.replies) - 1
	}
	s.calls++

	return s.replies[index].configs, s.replies[index].err
}

func served(configs ...*engine.VendorConfig) catalogueReply {
	return catalogueReply{configs: configs}
}

func unreadable() catalogueReply { return catalogueReply{err: errRefreshFailed} }

func vendorNamed(id string, price float64) *engine.VendorConfig {
	return &engine.VendorConfig{
		ID:      id,
		Name:    id,
		Adapter: "google-routes",

		ConnectionMethod: engine.Http,

		MaxSyncWaypoints: 100,

		PriceType: engine.PerRequest,
		Price:     price,

		SLA: 99.9,
	}
}

// refreshSignal reports the outcome of each refresh so a test can wait for
// the worker to have finished one, rather than sleeping and hoping.
type refreshSignal struct {
	inner CatalogueRefresher
	done  chan error
}

func (s *refreshSignal) Refresh(ctx context.Context) error {
	err := s.inner.Refresh(ctx)
	s.done <- err
	return err
}

// blockingTarget parks inside Refresh until it is released, which is how the
// "Stop is bounded by ctx" case is set up without a real slow dependency.
type blockingTarget struct {
	entered chan struct{}
	release chan struct{}
}

func (b *blockingTarget) Refresh(context.Context) error {
	b.entered <- struct{}{}
	<-b.release
	return nil
}

type noopTarget struct{}

func (noopTarget) Refresh(context.Context) error { return nil }

// manualClock replaces the ticker so the worker's behaviour costs no
// wall-clock time, and records the period it was asked for — which is how
// the interval floor is observed where it actually matters.
type manualClock struct {
	ticks   chan time.Time
	period  time.Duration
	stopped bool
}

func newManualClock() *manualClock {
	return &manualClock{ticks: make(chan time.Time)}
}

func (c *manualClock) install(r *Refresher) {
	r.newTicker = func(d time.Duration) (<-chan time.Time, func()) {
		c.period = d
		return c.ticks, func() { c.stopped = true }
	}
}

// --- helpers ----------------------------------------------------------

// startRefresher wires a worker onto the real engine with a manual clock and
// a completion signal, and guarantees it is stopped when the test ends. The
// returned stop is idempotent, so a test may stop the worker early — which
// is what makes a log buffer safe to read — without the cleanup stopping it
// twice.
func startRefresher(
	t *testing.T,
	e *engine.Engine,
) (func(), *manualClock, chan error) {
	t.Helper()

	signal := &refreshSignal{inner: e, done: make(chan error, 1)}
	refresher := NewRefresher(signal, time.Hour)

	clock := newManualClock()
	clock.install(refresher)

	refresher.Start()

	var once sync.Once
	stop := func() { once.Do(func() { refresher.Stop(context.Background()) }) }
	t.Cleanup(stop)

	return stop, clock, signal.done
}

// tickAndWait drives exactly one refresh and blocks until it has completed,
// returning what it produced.
func tickAndWait(t *testing.T, clock *manualClock, done chan error) error {
	t.Helper()

	clock.ticks <- time.Now()

	select {
	case err := <-done:
		return err
	case <-time.After(2 * time.Second):
		t.Fatal("the worker did not complete a refresh after a tick")
		return nil
	}
}

func newInitializedEngine(t *testing.T, replies ...catalogueReply) *engine.Engine {
	t.Helper()

	e := engine.NewEngine(&scriptedCatalogue{replies: replies}, nil)
	if err := e.Initialize(context.Background()); err != nil {
		t.Fatalf("failed to seed the engine: %v", err)
	}

	return e
}

func mustBeInThePool(t *testing.T, e *engine.Engine, id string, wantPrice float64) {
	t.Helper()

	config, found := e.VendorConfig(id)
	if !found {
		t.Fatalf("vendor %q is no longer in the pool", id)
	}
	if config.Price != wantPrice {
		t.Errorf("vendor %q price = %v, want %v", id, config.Price, wantPrice)
	}
}

// --- tests ------------------------------------------------------------

// VCAT-22: the worker re-reads the catalogue, and what it reads reaches the
// pool. Without this a broker would still need a restart to see an edit.
func TestRefresherAppliesTheRefreshedCatalogueOnATick(t *testing.T) {
	e := newInitializedEngine(t,
		served(vendorNamed("alpha", 1)),
		served(vendorNamed("alpha", 7), vendorNamed("beta", 2)),
	)

	_, clock, done := startRefresher(t, e)

	if err := tickAndWait(t, clock, done); err != nil {
		t.Fatalf("expected the refresh to succeed, got %v", err)
	}

	mustBeInThePool(t, e, "alpha", 7)
	mustBeInThePool(t, e, "beta", 2)
}

// VCAT-11: a cache blip must be a stale catalogue, not an empty one. The
// assertion is on the pool's contents after the failure — "no error escaped"
// would pass just as happily against a worker that wiped it.
func TestRefresherKeepsThePreviousPoolWhenARefreshFails(t *testing.T) {
	logs := captureLogs(t)

	e := newInitializedEngine(t,
		served(vendorNamed("alpha", 1), vendorNamed("beta", 2)),
		unreadable(),
	)

	stop, clock, done := startRefresher(t, e)

	if err := tickAndWait(t, clock, done); err == nil {
		t.Fatal("expected the failing refresh to report an error")
	}

	// Stop first: the worker logs after the refresh returns, so waiting for
	// it to exit is what makes reading the buffer both complete and safe.
	stop()

	mustBeInThePool(t, e, "alpha", 1)
	mustBeInThePool(t, e, "beta", 2)

	logged := logs.String()
	if !strings.Contains(logged, "refresh failed") {
		t.Errorf("expected the failure to be logged, got %q", logged)
	}
	if !strings.Contains(logged, "still serving the previous catalogue") {
		t.Errorf("expected the log to say the previous catalogue is kept, got %q", logged)
	}
	if !strings.Contains(logged, "connection refused") {
		t.Errorf("expected the log to carry the underlying cause, got %q", logged)
	}
}

// VCAT-11 again, one tick later: the worker keeps trying, so the catalogue
// heals on its own once Redis comes back.
func TestRefresherResumesApplyingTheCatalogueAfterAFailure(t *testing.T) {
	e := newInitializedEngine(t,
		served(vendorNamed("alpha", 1)),
		unreadable(),
		served(vendorNamed("alpha", 1), vendorNamed("beta", 2)),
	)

	_, clock, done := startRefresher(t, e)

	if err := tickAndWait(t, clock, done); err == nil {
		t.Fatal("expected the first refresh to fail")
	}
	if err := tickAndWait(t, clock, done); err != nil {
		t.Fatalf("expected the second refresh to succeed, got %v", err)
	}

	mustBeInThePool(t, e, "beta", 2)
}

// VCAT-22: Stop returns only once the goroutine has exited, and the
// goroutine really is gone afterwards.
func TestRefresherStopWaitsForTheWorkerToExit(t *testing.T) {
	refresher := NewRefresher(noopTarget{}, time.Hour)
	clock := newManualClock()
	clock.install(refresher)

	refresher.Start()

	returned := make(chan struct{})
	go func() {
		refresher.Stop(context.Background())
		close(returned)
	}()

	select {
	case <-returned:
	case <-time.After(2 * time.Second):
		t.Fatal("Stop did not return after the worker was told to stop")
	}

	// The ticker is stopped by a defer inside the goroutine, registered after
	// the WaitGroup's own defer and therefore running before it: seeing it
	// stopped proves the goroutine finished before Stop returned.
	if !clock.stopped {
		t.Error("expected the worker to have stopped its ticker before Stop returned")
	}

	// An unbuffered send succeeds only if a receiver is parked on the other
	// side. Taking the default branch is the proof that nothing is left
	// listening for ticks.
	select {
	case clock.ticks <- time.Now():
		t.Error("the worker is still receiving ticks after Stop returned")
	default:
	}
}

// VCAT-22: shutdown is bounded by the context it is given. A refresh that
// will not come back must not hold the process open past its deadline.
func TestRefresherStopIsBoundedByTheShutdownContext(t *testing.T) {
	target := &blockingTarget{
		entered: make(chan struct{}),
		release: make(chan struct{}),
	}
	defer close(target.release)

	refresher := NewRefresher(target, time.Hour)
	clock := newManualClock()
	clock.install(refresher)

	refresher.Start()

	clock.ticks <- time.Now()
	<-target.entered // the worker is now parked inside Refresh

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	returned := make(chan struct{})
	go func() {
		refresher.Stop(ctx)
		close(returned)
	}()

	select {
	case <-returned:
	case <-time.After(2 * time.Second):
		t.Fatal("Stop ignored its context and waited for a refresh that never returns")
	}
}

// VCAT-22: the interval is configurable, defaulted and floored. The period
// asserted is the one handed to the ticker, so clamping a stored field while
// still ticking on the raw value would not pass.
func TestRefresherResolvesTheTickInterval(t *testing.T) {
	cases := []struct {
		name       string
		configured time.Duration
		want       time.Duration
	}{
		{"an unset interval takes the default", 0, 30 * time.Second},
		{"a negative interval takes the default", -1 * time.Second, 30 * time.Second},
		{"an interval below the floor is clamped to it", 1 * time.Second, 5 * time.Second},
		{"the floor itself is honoured", 5 * time.Second, 5 * time.Second},
		{"an interval above the floor is honoured", 45 * time.Second, 45 * time.Second},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			refresher := NewRefresher(noopTarget{}, testCase.configured)
			clock := newManualClock()
			clock.install(refresher)

			refresher.Start()
			refresher.Stop(context.Background())

			if clock.period != testCase.want {
				t.Errorf("ticker period = %v, want %v", clock.period, testCase.want)
			}
		})
	}
}
