package vendorrouter

import (
	"context"
	"errors"
	"testing"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
	"go.opentelemetry.io/otel/codes"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
)

type stubVendor struct {
	name string
	out  []shared.OptimizationRequestOutput
	err  error
}

func (s *stubVendor) Name() string { return s.name }

func (s *stubVendor) OptimizeSync(
	context.Context,
	shared.OptimizationRequestInput,
) ([]shared.OptimizationRequestOutput, error) {
	return s.out, s.err
}

func recordingTracer(t *testing.T) (*tracetest.SpanRecorder, *sdktrace.TracerProvider) {
	t.Helper()

	recorder := tracetest.NewSpanRecorder()
	provider := sdktrace.NewTracerProvider(sdktrace.WithSpanProcessor(recorder))
	t.Cleanup(func() { _ = provider.Shutdown(context.Background()) })

	return recorder, provider
}

func attributeString(t *testing.T, span sdktrace.ReadOnlySpan, key string) string {
	t.Helper()

	for _, kv := range span.Attributes() {
		if string(kv.Key) == key {
			return kv.Value.AsString()
		}
	}
	t.Fatalf("span carries no attribute %q", key)
	return ""
}

func TestTracedVendorClientRecordsASuccessfulCall(t *testing.T) {
	recorder, provider := recordingTracer(t)

	vendor := NewTracedVendorClient(
		&stubVendor{name: "stub", out: []shared.OptimizationRequestOutput{{VehicleID: "v1"}}},
		provider.Tracer("test"),
	)

	if _, err := vendor.OptimizeSync(context.Background(), singleStopInput()); err != nil {
		t.Fatalf("expected success, got %v", err)
	}

	spans := recorder.Ended()
	if len(spans) != 1 {
		t.Fatalf("expected 1 span, got %d", len(spans))
	}

	span := spans[0]
	if span.Name() != "vendor.stub.OptimizeSync" {
		t.Errorf("unexpected span name %q", span.Name())
	}
	if got := attributeString(t, span, "vendor.outcome"); got != "ok" {
		t.Errorf("expected outcome \"ok\", got %q", got)
	}
	if span.Status().Code == codes.Error {
		t.Error("a successful call must not be marked as an error")
	}
}

// A refusal is the vendor working correctly (AD-019). Marking it as an
// error would raise false alarms on every dashboard.
func TestTracedVendorClientDoesNotMarkARefusalAsAnError(t *testing.T) {
	recorder, provider := recordingTracer(t)

	vendor := NewTracedVendorClient(
		&stubVendor{name: "stub", err: newUnsupportedOperationError("stub", "two vehicles")},
		provider.Tracer("test"),
	)

	if _, err := vendor.OptimizeSync(context.Background(), singleStopInput()); err == nil {
		t.Fatal("expected the refusal to be propagated")
	}

	span := recorder.Ended()[0]
	if got := attributeString(t, span, "vendor.outcome"); got != "unsupported" {
		t.Errorf("expected outcome \"unsupported\", got %q", got)
	}
	if span.Status().Code == codes.Error {
		t.Error("a refusal must not be marked as an error")
	}
}

func TestTracedVendorClientMarksARealFailureAsAnError(t *testing.T) {
	recorder, provider := recordingTracer(t)

	vendor := NewTracedVendorClient(
		&stubVendor{name: "stub", err: newVendorCallError("stub", errors.New("connection refused"))},
		provider.Tracer("test"),
	)

	if _, err := vendor.OptimizeSync(context.Background(), singleStopInput()); err == nil {
		t.Fatal("expected the failure to be propagated")
	}

	span := recorder.Ended()[0]
	if got := attributeString(t, span, "vendor.outcome"); got != "failed" {
		t.Errorf("expected outcome \"failed\", got %q", got)
	}
	if span.Status().Code != codes.Error {
		t.Errorf("expected the span marked as an error, got %v", span.Status().Code)
	}
}

func TestTracedVendorClientPreservesTheVendorName(t *testing.T) {
	_, provider := recordingTracer(t)

	vendor := NewTracedVendorClient(&stubVendor{name: "inner-name"}, provider.Tracer("test"))
	if vendor.Name() != "inner-name" {
		t.Errorf("expected the decorator to report the wrapped vendor's name, got %q", vendor.Name())
	}
}

var _ VendorClient = (*TracedVendorClient)(nil)
