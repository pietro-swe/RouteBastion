package instrumentation

import (
	"context"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/env"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/exporters/stdout/stdouttrace"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
)

// InitExporter picks where spans go.
//
// With no OTEL_ENDPOINT configured there is no collector to talk to, and an
// OTLP exporter aimed at an empty address drops every span without ever
// reporting a problem. Printing to stdout instead keeps a local run
// observable with no infrastructure at all.
func InitExporter(config env.AppEnvConfig) (sdktrace.SpanExporter, error) {
	if config.OtelEndpoint == "" {
		return stdouttrace.New(stdouttrace.WithPrettyPrint())
	}

	headers := map[string]string{
		"content-type": "application/json",
	}

	return otlptrace.New(
		context.Background(),
		otlptracehttp.NewClient(
			otlptracehttp.WithEndpoint(config.OtelEndpoint),
			otlptracehttp.WithHeaders(headers),
			otlptracehttp.WithInsecure(),
		),
	)
}
