package instrumentation

import (
	"testing"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/env"
	"go.opentelemetry.io/otel/exporters/stdout/stdouttrace"
)

// The repository ships with no OTEL_ENDPOINT and no collector, so this is
// the branch that actually runs on a developer machine. Without it every
// span is handed to an OTLP exporter pointing at "" and vanishes.
func TestInitExporterFallsBackToStdoutWithoutAnEndpoint(t *testing.T) {
	exporter, err := InitExporter(env.AppEnvConfig{OtelEndpoint: ""})
	if err != nil {
		t.Fatalf("expected an exporter, got %v", err)
	}
	t.Cleanup(func() { _ = exporter.Shutdown(t.Context()) })

	if _, ok := exporter.(*stdouttrace.Exporter); !ok {
		t.Errorf("expected a stdout exporter when no endpoint is configured, got %T", exporter)
	}
}

func TestInitTracerAcceptsAnySpanExporter(t *testing.T) {
	exporter, err := InitExporter(env.AppEnvConfig{OtelEndpoint: ""})
	if err != nil {
		t.Fatalf("expected an exporter, got %v", err)
	}

	provider := InitTracer(exporter)
	if provider == nil {
		t.Fatal("expected a tracer provider")
	}
	t.Cleanup(func() { _ = provider.Shutdown(t.Context()) })

	if provider.Tracer("test") == nil {
		t.Error("expected the provider to hand out tracers")
	}
}
