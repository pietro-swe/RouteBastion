package engine

import (
	"context"
	"testing"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
)

// recordingTracer wires an in-memory span recorder. Nothing is exported;
// the suite stays offline.
func recordingTracer(t *testing.T) (*tracetest.SpanRecorder, *sdktrace.TracerProvider) {
	t.Helper()

	recorder := tracetest.NewSpanRecorder()
	provider := sdktrace.NewTracerProvider(sdktrace.WithSpanProcessor(recorder))
	t.Cleanup(func() { _ = provider.Shutdown(context.Background()) })

	return recorder, provider
}

func attributeOf(t *testing.T, span sdktrace.ReadOnlySpan, key string) (attribute.Value, bool) {
	t.Helper()

	for _, kv := range span.Attributes() {
		if string(kv.Key) == key {
			return kv.Value, true
		}
	}
	return attribute.Value{}, false
}

func TestSelectMostSuitableVendorReturnsATraceOnSuccess(t *testing.T) {
	engine := newTestEngine(t,
		testConfig("cheap", func(c *VendorConfig) { c.Price = 1 }),
		testConfig("pricey", func(c *VendorConfig) { c.Price = 50 }),
	)

	got, trace, err := engine.SelectMostSuitableVendor(context.Background(), defaultInput())
	if err != nil {
		t.Fatalf("expected a selection, got %v", err)
	}
	if trace == nil {
		t.Fatal("expected a trace")
	}

	if trace.PoolSize != 2 {
		t.Errorf("expected a pool of 2, got %d", trace.PoolSize)
	}
	if trace.WinnerID != got.ID {
		t.Errorf("expected the trace winner %q to match the returned vendor %q", trace.WinnerID, got.ID)
	}
	if len(trace.Filters) != 5 {
		t.Errorf("expected all 5 narrowing passes recorded, got %d", len(trace.Filters))
	}
	if len(trace.Scores) != 2 {
		t.Errorf("expected 2 scorecards, got %d", len(trace.Scores))
	}
}

// This is the case the whole trace exists for.
func TestSelectMostSuitableVendorReturnsATraceWhenNothingSurvives(t *testing.T) {
	engine := newTestEngine(t, testConfig("too-small", func(c *VendorConfig) {
		c.MaxSyncWaypoints = 5
		c.SupportsAsync = false
	}))

	input := defaultInput()
	input.WaypointsCount = 5000

	_, trace, err := engine.SelectMostSuitableVendor(context.Background(), input)
	if err == nil {
		t.Fatal("expected the selection to fail")
	}
	if trace == nil {
		t.Fatal("expected a trace even on failure — this is when it matters most")
	}

	filter, found := trace.EliminatedBy("too-small")
	if !found {
		t.Fatal("expected the trace to name the filter that eliminated the vendor")
	}
	if filter != FilterWaypointsNumber {
		t.Errorf("expected %q, got %q", FilterWaypointsNumber, filter)
	}
}

func TestSelectMostSuitableVendorReturnsANonNilTraceOnInvalidWeights(t *testing.T) {
	engine := newTestEngine(t, testConfig("only", nil))

	input := defaultInput()
	input.Weights = Weights{Price: 0.2, Latency: 0.2, NetworkHops: 0.2}

	_, trace, err := engine.SelectMostSuitableVendor(context.Background(), input)
	if err == nil {
		t.Fatal("expected invalid weights to be rejected")
	}
	if trace == nil {
		t.Error("expected a non-nil trace so callers never have to nil-check")
	}
}

func TestSelectMostSuitableVendorRecordsASpan(t *testing.T) {
	recorder, provider := recordingTracer(t)

	engine := NewEngine(
		&fakeVendorConfigSource{configs: []*VendorConfig{
			testConfig("winner", func(c *VendorConfig) { c.Price = 1 }),
			testConfig("loser", func(c *VendorConfig) { c.Price = 90 }),
		}},
		provider.Tracer("test"),
	)
	if err := engine.Initialize(context.Background()); err != nil {
		t.Fatalf("failed to initialize: %v", err)
	}

	if _, _, err := engine.SelectMostSuitableVendor(context.Background(), defaultInput()); err != nil {
		t.Fatalf("expected a selection, got %v", err)
	}

	spans := recorder.Ended()
	if len(spans) != 1 {
		t.Fatalf("expected exactly 1 span, got %d", len(spans))
	}

	span := spans[0]
	if span.Name() != "engine.SelectMostSuitableVendor" {
		t.Errorf("unexpected span name %q", span.Name())
	}

	winner, ok := attributeOf(t, span, "engine.winner.vendor_id")
	if !ok {
		t.Fatal("expected the winning vendor on the span")
	}
	if winner.AsString() != "winner" {
		t.Errorf("expected \"winner\", got %q", winner.AsString())
	}

	if _, ok := attributeOf(t, span, "engine.pool_size"); !ok {
		t.Error("expected the pool size on the span")
	}

	// One event per narrowing pass makes the funnel readable in a trace UI.
	if len(span.Events()) < 5 {
		t.Errorf("expected an event per narrowing pass, got %d", len(span.Events()))
	}
}

func TestSelectMostSuitableVendorMarksTheSpanFailedWhenNothingSurvives(t *testing.T) {
	recorder, provider := recordingTracer(t)

	engine := NewEngine(
		&fakeVendorConfigSource{configs: []*VendorConfig{
			testConfig("too-small", func(c *VendorConfig) {
				c.MaxSyncWaypoints = 5
				c.SupportsAsync = false
			}),
		}},
		provider.Tracer("test"),
	)
	if err := engine.Initialize(context.Background()); err != nil {
		t.Fatalf("failed to initialize: %v", err)
	}

	input := defaultInput()
	input.WaypointsCount = 5000

	if _, _, err := engine.SelectMostSuitableVendor(context.Background(), input); err == nil {
		t.Fatal("expected the selection to fail")
	}

	spans := recorder.Ended()
	if len(spans) != 1 {
		t.Fatalf("expected exactly 1 span, got %d", len(spans))
	}
	if spans[0].Status().Code != codes.Error {
		t.Errorf("expected the span marked as an error, got %v", spans[0].Status().Code)
	}
}

func TestNewEngineToleratesANilTracer(t *testing.T) {
	engine := NewEngine(&fakeVendorConfigSource{configs: []*VendorConfig{testConfig("a", nil)}}, nil)
	if err := engine.Initialize(context.Background()); err != nil {
		t.Fatalf("failed to initialize: %v", err)
	}

	if _, _, err := engine.SelectMostSuitableVendor(context.Background(), defaultInput()); err != nil {
		t.Errorf("expected a nil tracer to be harmless, got %v", err)
	}
}
