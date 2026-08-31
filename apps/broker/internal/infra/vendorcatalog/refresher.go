package vendorcatalog

import (
	"context"
	"log"
	"sync"
	"time"
)

const (
	// DefaultRefreshInterval is what the worker ticks at when the
	// environment says nothing. It is applied in code and not by viper:
	// this repo sets no viper defaults and app.env is gitignored, so an
	// absent CATALOG_REFRESH_INTERVAL_S arrives as 0 — which as a ticker
	// period is not "slow", it is a busy loop against Redis.
	DefaultRefreshInterval = 30 * time.Second

	// MinRefreshInterval is the floor under which a configured value is not
	// honoured. It bounds how much load a fat-fingered environment can put
	// on the cache; nothing about the catalogue rewards polling faster.
	MinRefreshInterval = 5 * time.Second
)

// CatalogueRefresher is the engine seam this worker drives. Depending on the
// one method rather than on *engine.Engine is what lets the worker's own
// tests substitute a target that fails on demand — and lets the real engine
// be used, unmocked, where the assertion is about the pool it holds.
type CatalogueRefresher interface {
	Refresh(ctx context.Context) error
}

// Refresher re-reads the published catalogue on a timer so a price or an SLA
// edited in the Admin API reaches routing without a deploy (VCAT-22).
//
// It never touches the pool itself: it calls Refresh and reports what came
// back. A failed refresh is therefore a no-op on the engine's side by
// construction — the generation in use stays in use (VCAT-11).
type Refresher struct {
	target CatalogueRefresher

	// newTicker is the clock seam. Production hands back a real time.Ticker;
	// a test hands back a channel it drives itself, so proving the worker's
	// behaviour costs no wall-clock time.
	newTicker func(time.Duration) (<-chan time.Time, func())

	stop     chan struct{}
	wg       sync.WaitGroup
	interval time.Duration
}

// NewRefresher resolves the effective interval once, at construction, so the
// value the ticker runs on is the value every caller can see.
func NewRefresher(target CatalogueRefresher, interval time.Duration) *Refresher {
	return &Refresher{
		target:   target,
		interval: effectiveInterval(interval),
		newTicker: func(d time.Duration) (<-chan time.Time, func()) {
			ticker := time.NewTicker(d)
			return ticker.C, ticker.Stop
		},
		stop: make(chan struct{}),
	}
}

// effectiveInterval keeps a misconfigured environment from hammering the
// cache. Non-positive means "nothing was configured", which takes the
// default; anything positive but under the floor is raised to it.
func effectiveInterval(configured time.Duration) time.Duration {
	if configured <= 0 {
		return DefaultRefreshInterval
	}
	if configured < MinRefreshInterval {
		return MinRefreshInterval
	}
	return configured
}

// Start launches the single ticker goroutine. It follows the UsageRecorder
// shape: the goroutine is tracked by a WaitGroup so Stop can prove it exited
// rather than assume it.
func (r *Refresher) Start() {
	ticks, stopTicker := r.newTicker(r.interval)

	r.wg.Add(1)
	go func() {
		defer r.wg.Done()
		defer stopTicker()

		for {
			select {
			case <-r.stop:
				return
			case <-ticks:
				r.refreshOnce()
			}
		}
	}()
}

// refreshOnce logs a failure and returns. Nothing else is right here: the
// engine kept the generation it had, so the broker keeps serving the
// previous catalogue and the next tick tries again (VCAT-11). Emptying the
// pool on a cache blip would turn a stale catalogue into an outage.
func (r *Refresher) refreshOnce() {
	if err := r.target.Refresh(context.Background()); err != nil {
		log.Printf(
			"[Broker] the vendor catalogue refresh failed, still serving the previous catalogue: %v",
			err,
		)
	}
}

// Stop closes the worker down and waits for it to exit, bounded by ctx.
// Callers must not call it twice.
func (r *Refresher) Stop(ctx context.Context) {
	close(r.stop)

	done := make(chan struct{})
	go func() {
		r.wg.Wait()
		close(done)
	}()

	select {
	case <-done:
	case <-ctx.Done():
	}
}
