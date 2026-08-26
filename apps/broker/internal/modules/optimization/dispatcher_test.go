package optimization

import (
	"bytes"
	"context"
	"errors"
	"log"
	"strings"
	"testing"

	vendorrouter "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/vendor_router"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/customerrors"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
)

// --- test doubles -----------------------------------------------------

type stubVendor struct {
	name  string
	out   shared.RouteOutput
	err   error
	calls int
}

func (s *stubVendor) Name() string { return s.name }

func (s *stubVendor) OptimizeSync(
	context.Context,
	shared.RouteRequestInput,
) (shared.RouteOutput, error) {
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

func ptr[T any](v T) *T { return &v }

func coord(id string, lat, lng float64) shared.Waypoint {
	return shared.Waypoint{ID: id, Latitude: ptr(lat), Longitude: ptr(lng)}
}

func aRoute() shared.RouteOutput {
	return shared.RouteOutput{
		Stops:                     []shared.RouteStop{{Position: 0, Waypoint: coord("start", 0, 0)}},
		TotalDistanceInKilometers: 1,
	}
}

func twoStopRequest() OptimizeSyncRequest {
	return OptimizeSyncRequest{
		RouteRequestInput: shared.RouteRequestInput{
			Start:          coord("start", 0, 0),
			Intermediaries: []shared.Waypoint{coord("a", 1, 1), coord("b", 2, 2)},
		},
	}
}

// Refusals are built through a real vendor so the dispatcher is tested
// against the same error shapes production produces. An empty operation is
// refused during translation, before any dialling, so this stays offline.
func vendorrouterRefusal() error {
	_, err := vendorrouter.NewGoogleRoutesClient().OptimizeSync(
		context.Background(),
		shared.RouteRequestInput{},
	)
	return err
}

func vendorrouterFailure() error {
	return errors.New("connection refused")
}

// --- tests ------------------------------------------------------------

func TestDispatcherRoutesToTheWinningVendor(t *testing.T) {
	cheap := &stubVendor{name: "cheap", out: aRoute()}
	pricey := &stubVendor{name: "pricey", out: aRoute()}

	dispatcher, _ := newTestDispatcher(t,
		[]*engine.VendorConfig{vendorConfig("cheap", 1), vendorConfig("pricey", 90)},
		cheap, pricey,
	)

	got, err := dispatcher.OptimizeSync(context.Background(), twoStopRequest())
	if err != nil {
		t.Fatalf("expected a route, got %v", err)
	}
	if len(got.Stops) == 0 {
		t.Fatal("expected the route to carry stops")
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
	backup := &stubVendor{name: "pricey", out: aRoute()}

	dispatcher, _ := newTestDispatcher(t,
		[]*engine.VendorConfig{vendorConfig("cheap", 1), vendorConfig("pricey", 90)},
		refuser, backup,
	)

	if _, err := dispatcher.OptimizeSync(context.Background(), twoStopRequest()); err != nil {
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
	backup := &stubVendor{name: "pricey", out: aRoute()}

	dispatcher, _ := newTestDispatcher(t,
		[]*engine.VendorConfig{vendorConfig("cheap", 1), vendorConfig("pricey", 90)},
		broken, backup,
	)

	if _, err := dispatcher.OptimizeSync(context.Background(), twoStopRequest()); err == nil {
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

	_, err := dispatcher.OptimizeSync(context.Background(), twoStopRequest())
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
	tiny.MaxSyncWaypoints = 1 // the request carries two intermediaries
	tiny.SupportsAsync = false

	vendor := &stubVendor{name: "tiny"}
	dispatcher, _ := newTestDispatcher(t, []*engine.VendorConfig{tiny}, vendor)

	_, err := dispatcher.OptimizeSync(context.Background(), twoStopRequest())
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

	req := twoStopRequest()
	req.Weights = &WeightsPayload{Price: 0.2, Latency: 0.2, NetworkHops: 0.2}

	if _, err := dispatcher.OptimizeSync(context.Background(), req); err == nil {
		t.Fatal("expected weights that do not sum to 1 to be rejected")
	}
}

// VCAT-23: with nothing left to fall through to, the cause reaches the
// caller — and names which vendor and which adapter, not merely that
// something went wrong.
func TestDispatcherFailsWhenTheWinningVendorHasNoRegisteredClient(t *testing.T) {
	dispatcher, _ := newTestDispatcher(t, []*engine.VendorConfig{unservable()})

	_, err := dispatcher.OptimizeSync(context.Background(), twoStopRequest())
	if err == nil {
		t.Fatal("expected a selected vendor with no client to be an error, not a silent success")
	}
	if !customerrors.IsCode(err, customerrors.ErrCodeInvalidData) {
		t.Errorf("expected an invalid-data error, got %v", err)
	}
	if !strings.Contains(err.Error(), "orphan") {
		t.Errorf("expected the cause to name the vendor, got %v", err)
	}
	if !strings.Contains(err.Error(), "google-fleet-routing") {
		t.Errorf("expected the cause to name the adapter, got %v", err)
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
	vendor := &stubVendor{name: "cheap", out: aRoute()}
	dispatcher, e := newTestDispatcher(t, []*engine.VendorConfig{vendorConfig("cheap", 1)}, vendor)

	if _, err := dispatcher.OptimizeSync(context.Background(), twoStopRequest()); err != nil {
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

	if _, err := dispatcher.OptimizeSync(context.Background(), twoStopRequest()); err == nil {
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

// AD-026: a request carrying an address can only be served by a provider
// that speaks them, so the broker sets the requirement itself rather than
// trusting the caller to have flagged it.
func TestDispatcherDerivesTheTextualAddressRequirement(t *testing.T) {
	speaksAddresses := vendorConfig("speaks-addresses", 90)
	speaksAddresses.SupportsTextualAddress = true

	coordsOnly := vendorConfig("coords-only", 1) // cheaper, would otherwise win
	coordsOnly.SupportsTextualAddress = false

	wanted := &stubVendor{name: "speaks-addresses", out: aRoute()}
	unwanted := &stubVendor{name: "coords-only", out: aRoute()}

	dispatcher, _ := newTestDispatcher(t,
		[]*engine.VendorConfig{speaksAddresses, coordsOnly},
		wanted, unwanted,
	)

	req := twoStopRequest()
	req.Intermediaries[0] = shared.Waypoint{ID: "a", Address: ptr("Av. Paulista, 1000")}
	if req.RequiresTextualAddress {
		t.Fatal("the fixture must leave the caller's flag off")
	}

	if _, err := dispatcher.OptimizeSync(context.Background(), req); err != nil {
		t.Fatalf("expected the address-capable vendor to serve the request, got %v", err)
	}

	if wanted.calls != 1 {
		t.Errorf("expected the address-capable vendor to be called, got %d calls", wanted.calls)
	}
	if unwanted.calls != 0 {
		t.Errorf("expected the cheaper coordinates-only vendor to be filtered out, got %d calls", unwanted.calls)
	}
}

// Waypoints reach the provider already labelled, so a response can echo the
// caller's own ids without the provider knowing they were optional.
func TestDispatcherNormalizesWaypointIDsBeforeDispatching(t *testing.T) {
	var seen shared.RouteRequestInput

	vendor := &recordingVendor{stubVendor: stubVendor{name: "cheap", out: aRoute()}, seen: &seen}
	dispatcher, _ := newTestDispatcher(t, []*engine.VendorConfig{vendorConfig("cheap", 1)}, vendor)

	req := twoStopRequest()
	req.Intermediaries[1].ID = "" // caller omitted this one

	if _, err := dispatcher.OptimizeSync(context.Background(), req); err != nil {
		t.Fatalf("expected a route, got %v", err)
	}

	if seen.Intermediaries[0].ID != "a" {
		t.Errorf("expected the caller's id to survive, got %q", seen.Intermediaries[0].ID)
	}
	if seen.Intermediaries[1].ID != "1" {
		t.Errorf("expected the origin index as a fallback id, got %q", seen.Intermediaries[1].ID)
	}
}

type recordingVendor struct {
	stubVendor
	seen *shared.RouteRequestInput
}

func (r *recordingVendor) OptimizeSync(
	ctx context.Context,
	input shared.RouteRequestInput,
) (shared.RouteOutput, error) {
	*r.seen = input
	return r.stubVendor.OptimizeSync(ctx, input)
}

// --- VCAT-23: a vendor nothing can dispatch ---------------------------

// recordingSpan starts a real span the dispatcher can attach events to, the
// way the HTTP handler does, and returns the recorder holding it. The
// returned end must be called before the span is inspected.
func recordingSpan(t *testing.T) (context.Context, *tracetest.SpanRecorder, func()) {
	t.Helper()

	recorder := tracetest.NewSpanRecorder()
	provider := sdktrace.NewTracerProvider(sdktrace.WithSpanProcessor(recorder))
	t.Cleanup(func() { _ = provider.Shutdown(context.Background()) })

	ctx, span := provider.Tracer("test").Start(context.Background(), "optimization.OptimizeSync")

	return ctx, recorder, func() { span.End() }
}

func captureLogs(t *testing.T) *bytes.Buffer {
	t.Helper()

	var captured bytes.Buffer
	previousWriter, previousFlags := log.Writer(), log.Flags()
	log.SetOutput(&captured)
	log.SetFlags(0)
	t.Cleanup(func() {
		log.SetOutput(previousWriter)
		log.SetFlags(previousFlags)
	})

	return &captured
}

func eventNamed(t *testing.T, recorder *tracetest.SpanRecorder, name string) sdktrace.Event {
	t.Helper()

	for _, span := range recorder.Ended() {
		for _, event := range span.Events() {
			if event.Name == name {
				return event
			}
		}
	}

	t.Fatalf("no %q event was recorded on any span", name)
	return sdktrace.Event{}
}

func eventAttribute(t *testing.T, event sdktrace.Event, key string) string {
	t.Helper()

	for _, kv := range event.Attributes {
		if string(kv.Key) == key {
			return kv.Value.AsString()
		}
	}

	t.Fatalf("event %q carries no %q attribute", event.Name, key)
	return ""
}

// unservable is a provider published against an adapter this broker has no
// client for. The adapter deliberately differs from the id, so an assertion
// on one cannot pass by reading the other.
func unservable() *engine.VendorConfig {
	config := vendorConfig("orphan", 1) // cheapest, so it is ranked first
	config.Adapter = "google-fleet-routing"
	return config
}

// VCAT-23: the decisive case. The request is served, so nothing is returned
// to the caller about the skip — if it is not recorded where it happens, the
// misconfigured pool is invisible for exactly as long as something else can
// cover for it.
func TestDispatcherRecordsAnUnservableVendorEvenWhenALaterVendorSucceeds(t *testing.T) {
	logs := captureLogs(t)
	ctx, recorder, endSpan := recordingSpan(t)

	backup := &stubVendor{name: "pricey", out: aRoute()}
	dispatcher, _ := newTestDispatcher(t,
		[]*engine.VendorConfig{unservable(), vendorConfig("pricey", 90)},
		backup,
	)

	if _, err := dispatcher.OptimizeSync(ctx, twoStopRequest()); err != nil {
		t.Fatalf("expected the servable vendor to answer the request, got %v", err)
	}
	if backup.calls != 1 {
		t.Fatalf("expected the runner-up to serve the request, got %d calls", backup.calls)
	}

	endSpan()

	event := eventNamed(t, recorder, "dispatch.vendor_unservable")
	if got := eventAttribute(t, event, "vendor.id"); got != "orphan" {
		t.Errorf("event vendor.id = %q, want %q", got, "orphan")
	}
	if got := eventAttribute(t, event, "vendor.adapter"); got != "google-fleet-routing" {
		t.Errorf("event vendor.adapter = %q, want %q", got, "google-fleet-routing")
	}

	logged := logs.String()
	if !strings.Contains(logged, "orphan") {
		t.Errorf("expected the skipped vendor id in the log, got %q", logged)
	}
	if !strings.Contains(logged, "google-fleet-routing") {
		t.Errorf("expected the unservable adapter in the log, got %q", logged)
	}
}
