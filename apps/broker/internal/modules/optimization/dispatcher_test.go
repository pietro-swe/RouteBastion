package optimization

import (
	"context"
	"errors"
	"testing"

	vendorrouter "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/vendor_router"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/customerrors"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

// --- test doubles -----------------------------------------------------

type stubVendor struct {
	name  string
	out   []shared.OptimizationRequestOutput
	err   error
	calls int
}

func (s *stubVendor) Name() string { return s.name }

func (s *stubVendor) OptimizeSync(
	context.Context,
	shared.OptimizationRequestInput,
) ([]shared.OptimizationRequestOutput, error) {
	s.calls++
	return s.out, s.err
}

type stubSource struct{ configs []*engine.VendorConfig }

func (s *stubSource) FetchVendorConfigs(context.Context) ([]*engine.VendorConfig, error) {
	return s.configs, nil
}

func vendorConfig(id string, price float64) *engine.VendorConfig {
	return &engine.VendorConfig{
		ID:                     id,
		Name:                   id,
		Adapter:                id,
		SupportsTextualAddress: true,
		MaxSyncWaypoints:       1000,
		MaxAsyncWaypoints:      1000,
		PriceType:              engine.PerRequest,
		Price:                  price,
		SLA:                    99.9,
	}
}

func testDefaults() engine.Weights {
	return engine.Weights{Price: 1, Latency: 0, NetworkHops: 0}
}

func newTestDispatcher(t *testing.T, configs []*engine.VendorConfig, clients ...vendorrouter.VendorClient) (*Dispatcher, *engine.Engine) {
	t.Helper()

	e := engine.NewEngine(&stubSource{configs: configs}, nil)
	if err := e.Initialize(context.Background()); err != nil {
		t.Fatalf("failed to initialize the engine: %v", err)
	}

	return NewDispatcher(e, testDefaults(), clients...), e
}

func twoShipmentRequest() OptimizeSyncRequest {
	return OptimizeSyncRequest{
		OptimizationRequestInput: shared.OptimizationRequestInput{
			Shipments: []shared.Shipment{{
				ID:       "s1",
				Pickup:   shared.Point{Latitude: 1, Longitude: 1},
				Delivery: shared.Point{Latitude: 2, Longitude: 2},
			}},
			Vehicles: []shared.Vehicle{{ID: "v1", Start: shared.Point{Latitude: 0, Longitude: 0}}},
		},
	}
}

// Refusals are built through a real vendor so the dispatcher is tested
// against the same error shapes production produces. An empty operation is
// refused during translation, before any dialling, so this stays offline.
func vendorrouterRefusal() error {
	_, err := vendorrouter.NewGoogleRoutesClient().OptimizeSync(
		context.Background(),
		shared.OptimizationRequestInput{},
	)
	return err
}

func vendorrouterFailure() error {
	return errors.New("connection refused")
}

// --- tests ------------------------------------------------------------

func TestDispatcherRoutesToTheWinningVendor(t *testing.T) {
	cheap := &stubVendor{name: "cheap", out: []shared.OptimizationRequestOutput{{VehicleID: "v1"}}}
	pricey := &stubVendor{name: "pricey", out: []shared.OptimizationRequestOutput{{VehicleID: "v1"}}}

	dispatcher, _ := newTestDispatcher(t,
		[]*engine.VendorConfig{vendorConfig("cheap", 1), vendorConfig("pricey", 90)},
		cheap, pricey,
	)

	got, err := dispatcher.OptimizeSync(context.Background(), twoShipmentRequest())
	if err != nil {
		t.Fatalf("expected a route, got %v", err)
	}
	if len(got) != 1 {
		t.Fatalf("expected 1 route, got %d", len(got))
	}

	if cheap.calls != 1 {
		t.Errorf("expected the cheapest vendor to be called once, got %d", cheap.calls)
	}
	if pricey.calls != 0 {
		t.Errorf("expected the pricier vendor not to be called, got %d", pricey.calls)
	}
}

// The whole point of ranking rather than picking one.
func TestDispatcherFallsThroughToTheNextRankedVendorOnARefusal(t *testing.T) {
	refuser := &stubVendor{name: "cheap", err: vendorrouterRefusal()}
	backup := &stubVendor{name: "pricey", out: []shared.OptimizationRequestOutput{{VehicleID: "v1"}}}

	dispatcher, _ := newTestDispatcher(t,
		[]*engine.VendorConfig{vendorConfig("cheap", 1), vendorConfig("pricey", 90)},
		refuser, backup,
	)

	if _, err := dispatcher.OptimizeSync(context.Background(), twoShipmentRequest()); err != nil {
		t.Fatalf("expected the backup vendor to serve the request, got %v", err)
	}

	if refuser.calls != 1 {
		t.Errorf("expected the winner to be tried once, got %d", refuser.calls)
	}
	if backup.calls != 1 {
		t.Errorf("expected the runner-up to be tried once, got %d", backup.calls)
	}
}

// A network failure may already have been billed. Do not retry elsewhere.
func TestDispatcherDoesNotFallThroughOnAFailure(t *testing.T) {
	broken := &stubVendor{name: "cheap", err: vendorrouterFailure()}
	backup := &stubVendor{name: "pricey", out: []shared.OptimizationRequestOutput{{VehicleID: "v1"}}}

	dispatcher, _ := newTestDispatcher(t,
		[]*engine.VendorConfig{vendorConfig("cheap", 1), vendorConfig("pricey", 90)},
		broken, backup,
	)

	if _, err := dispatcher.OptimizeSync(context.Background(), twoShipmentRequest()); err == nil {
		t.Fatal("expected the failure to be propagated")
	}

	if backup.calls != 0 {
		t.Errorf("expected no retry after a real failure, got %d calls", backup.calls)
	}
}

func TestDispatcherReportsWhenEveryVendorRefuses(t *testing.T) {
	first := &stubVendor{name: "cheap", err: vendorrouterRefusal()}
	second := &stubVendor{name: "pricey", err: vendorrouterRefusal()}

	dispatcher, _ := newTestDispatcher(t,
		[]*engine.VendorConfig{vendorConfig("cheap", 1), vendorConfig("pricey", 90)},
		first, second,
	)

	_, err := dispatcher.OptimizeSync(context.Background(), twoShipmentRequest())
	if err == nil {
		t.Fatal("expected an error when nobody can serve the request")
	}
	if !customerrors.IsCode(err, customerrors.ErrCodeInvalidInput) {
		t.Errorf("expected an invalid-input error, got %v", err)
	}

	if first.calls != 1 || second.calls != 1 {
		t.Errorf("expected every ranked vendor to be tried, got %d and %d", first.calls, second.calls)
	}
}

func TestDispatcherPropagatesTheEngineFailureWhenNoVendorSurvives(t *testing.T) {
	tiny := vendorConfig("tiny", 1)
	tiny.MaxSyncWaypoints = 1
	tiny.SupportsAsync = false

	vendor := &stubVendor{name: "tiny"}
	dispatcher, _ := newTestDispatcher(t, []*engine.VendorConfig{tiny}, vendor)

	_, err := dispatcher.OptimizeSync(context.Background(), twoShipmentRequest())
	if err == nil {
		t.Fatal("expected the selection to fail")
	}
	if vendor.calls != 0 {
		t.Errorf("expected no vendor call when selection fails, got %d", vendor.calls)
	}
}

func TestDispatcherRejectsInvalidWeights(t *testing.T) {
	vendor := &stubVendor{name: "cheap"}
	dispatcher, _ := newTestDispatcher(t, []*engine.VendorConfig{vendorConfig("cheap", 1)}, vendor)

	req := twoShipmentRequest()
	req.Weights = &WeightsPayload{Price: 0.2, Latency: 0.2, NetworkHops: 0.2}

	if _, err := dispatcher.OptimizeSync(context.Background(), req); err == nil {
		t.Fatal("expected weights that do not sum to 1 to be rejected")
	}
}

func TestDispatcherFailsWhenTheWinningVendorHasNoRegisteredClient(t *testing.T) {
	dispatcher, _ := newTestDispatcher(t, []*engine.VendorConfig{vendorConfig("orphan", 1)})

	if _, err := dispatcher.OptimizeSync(context.Background(), twoShipmentRequest()); err == nil {
		t.Fatal("expected a selected vendor with no client to be an error, not a silent success")
	}
}

// Position zero of the ranking must be the vendor the engine picked, or the
// fallback would start somewhere other than the winner.
func TestRankedVendorIDsStartsWithTheEngineWinner(t *testing.T) {
	e := engine.NewEngine(&stubSource{configs: []*engine.VendorConfig{
		vendorConfig("b-cheap", 1),
		vendorConfig("a-cheap", 1), // ties with b-cheap; lowest ID wins
		vendorConfig("pricey", 90),
	}}, nil)
	if err := e.Initialize(context.Background()); err != nil {
		t.Fatalf("failed to initialize: %v", err)
	}

	winner, trace, err := e.SelectMostSuitableVendor(context.Background(), engine.SelectVendorInput{
		WaypointsCount: 2,
		MinimumSLA:     99,
		Weights:        testDefaults(),
	})
	if err != nil {
		t.Fatalf("expected a selection, got %v", err)
	}

	ranked := rankedVendorIDs(trace)
	if len(ranked) != 3 {
		t.Fatalf("expected 3 ranked vendors, got %d", len(ranked))
	}
	if ranked[0] != winner.ID {
		t.Errorf("expected the ranking to start at the winner %q, got %q", winner.ID, ranked[0])
	}
}

// --- latency feedback -------------------------------------------------

// latencyScoreOf returns the vendor's scorecard for the latency axis.
//
// The engine exposes no getter for runtime telemetry, so the observation is
// verified through its effect. NormalizedLatency is the honest discriminator:
// with a single candidate, a sampled vendor ties with itself and normalizes
// to 1, while an unsampled one gets the 0.5 neutral (AD-016). Raw LatencyMs
// alone could not tell "sampled at 0ms" from "never sampled".
func latencyScoreOf(t *testing.T, e *engine.Engine, vendorID string) engine.CandidateScore {
	t.Helper()

	_, trace, err := e.SelectMostSuitableVendor(context.Background(), engine.SelectVendorInput{
		WaypointsCount: 2,
		MinimumSLA:     99,
		Weights:        engine.Weights{Price: 0, Latency: 1, NetworkHops: 0},
	})
	if err != nil {
		t.Fatalf("expected a selection, got %v", err)
	}

	for _, score := range trace.Scores {
		if score.VendorID == vendorID {
			return score
		}
	}
	t.Fatalf("vendor %q not scored", vendorID)
	return engine.CandidateScore{}
}

func TestDispatcherFeedsLatencyBackOnSuccess(t *testing.T) {
	vendor := &stubVendor{name: "cheap", out: []shared.OptimizationRequestOutput{{VehicleID: "v1"}}}
	dispatcher, e := newTestDispatcher(t, []*engine.VendorConfig{vendorConfig("cheap", 1)}, vendor)

	if _, err := dispatcher.OptimizeSync(context.Background(), twoShipmentRequest()); err != nil {
		t.Fatalf("expected a route, got %v", err)
	}

	got := latencyScoreOf(t, e, "cheap")
	if got.NormalizedLatency != 1 {
		t.Errorf("expected a sampled vendor to normalize to 1, got %v (0.5 means no sample)", got.NormalizedLatency)
	}
	if got.LatencyMs <= 0 {
		t.Errorf("expected a positive latency sample, got %v", got.LatencyMs)
	}
}

// A connection refused returns in about a millisecond. Feeding that to the
// average would make a broken vendor look like the fastest in the pool and
// hand it all the traffic — a mistake that reinforces itself.
func TestDispatcherDoesNotFeedLatencyBackOnFailure(t *testing.T) {
	vendor := &stubVendor{name: "cheap", err: vendorrouterFailure()}
	dispatcher, e := newTestDispatcher(t, []*engine.VendorConfig{vendorConfig("cheap", 1)}, vendor)

	if _, err := dispatcher.OptimizeSync(context.Background(), twoShipmentRequest()); err == nil {
		t.Fatal("expected the failure to be propagated")
	}

	got := latencyScoreOf(t, e, "cheap")
	if got.NormalizedLatency != 0.5 {
		t.Errorf("expected an unsampled vendor to get the 0.5 neutral, got %v", got.NormalizedLatency)
	}
	if got.LatencyMs != 0 {
		t.Errorf("expected no latency sample after a failed call, got %v", got.LatencyMs)
	}
}
