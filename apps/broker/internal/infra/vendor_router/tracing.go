package vendorrouter

import (
	"context"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	oteltrace "go.opentelemetry.io/otel/trace"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
)

// TracedVendorClient wraps any VendorClient in a span.
//
// It is a decorator rather than instrumentation inside each provider so
// that the providers stay free of observability code, any future provider
// is covered for free, and the call duration is measured in exactly one
// place — which is also where the engine's latency feedback will be fed
// from once dispatch is wired up.
type TracedVendorClient struct {
	inner  VendorClient
	tracer oteltrace.Tracer
}

func NewTracedVendorClient(inner VendorClient, tracer oteltrace.Tracer) *TracedVendorClient {
	return &TracedVendorClient{inner: inner, tracer: tracer}
}

func (c *TracedVendorClient) Name() string { return c.inner.Name() }

func (c *TracedVendorClient) OptimizeSync(
	ctx context.Context,
	input shared.RouteRequestInput,
) (shared.RouteOutput, error) {
	ctx, span := c.tracer.Start(ctx, "vendor."+c.inner.Name()+".OptimizeSync")
	defer span.End()

	span.SetAttributes(
		attribute.String("vendor.name", c.inner.Name()),
		attribute.Int("vendor.request.intermediaries", len(input.Intermediaries)),
		attribute.Bool("vendor.request.uses_address", input.UsesTextualAddress()),
	)

	start := time.Now()
	out, err := c.inner.OptimizeSync(ctx, input)
	span.SetAttributes(attribute.Float64("vendor.duration_ms", float64(time.Since(start).Microseconds())/1000))

	switch {
	case err == nil:
		span.SetAttributes(
			attribute.String("vendor.outcome", "ok"),
			attribute.Int("vendor.response.stops", len(out.Stops)),
		)

	case IsUnsupportedOperation(err):
		// The vendor declined an operation it cannot model (AD-019). That
		// is correct behaviour, not a failure — recorded so the decision is
		// visible, but deliberately not an error status.
		span.SetAttributes(attribute.String("vendor.outcome", "unsupported"))
		span.RecordError(err)

	default:
		span.SetAttributes(attribute.String("vendor.outcome", "failed"))
		span.RecordError(err)
		span.SetStatus(codes.Error, err.Error())
	}

	return out, err
}
