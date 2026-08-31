package main

import (
	"context"
	"io"
	"log"
	"net/http"
	"os/signal"
	"syscall"
	"time"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/vendorcatalog"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/modules/auth"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/env"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/instrumentation"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/server"
	"go.opentelemetry.io/otel"
)

func gracefulShutdown(
	apiServer *http.Server,
	grpcConn io.Closer,
	usage auth.UsageRecorder,
	refresher *vendorcatalog.Refresher,
	done chan bool,
) {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	<-ctx.Done()

	log.Println("[Broker] shutting down gracefully, press Ctrl+C again to force")

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := apiServer.Shutdown(ctx); err != nil {
		log.Printf("[Broker] server forced to shutdown with error: %v", err)
	}

	usage.Stop(ctx)
	refresher.Stop(ctx)

	if err := grpcConn.Close(); err != nil {
		log.Printf("[Broker] admin-api grpc connection close error: %v", err)
	}

	log.Println("[Broker] server exiting")

	done <- true
}

func main() {
	ctx := context.Background()

	config, err := env.LoadConfig(".")
	if err != nil {
		log.Fatalf("[Broker] could not load config: %v", err)
	}

	exporter, err := instrumentation.InitExporter(config)
	if err != nil {
		log.Fatalf("[Broker] failed to initialize exporter: %v", err)
	}

	tracerProvider := instrumentation.InitTracer(exporter)
	otel.SetTracerProvider(tracerProvider)

	tracer := tracerProvider.Tracer("github.com/pietro-swe/RouteBastion/apps/broker")

	defer func() {
		if err := exporter.Shutdown(ctx); err != nil {
			log.Printf("[Broker] failed to shut down exporter: %v", err)
		}
		if err := tracerProvider.Shutdown(ctx); err != nil {
			log.Printf("[Broker] failed to shut down tracer provider: %v", err)
		}
	}()

	server, grpcConn, usage, refresher := server.NewHTTPServer(config, tracer)
	usage.Start()
	refresher.Start()

	done := make(chan bool, 1)

	go gracefulShutdown(server, grpcConn, usage, refresher, done)

	serverErr := server.ListenAndServe()
	if serverErr != nil && serverErr != http.ErrServerClosed {
		log.Fatalf("[Broker] http server error: %s", serverErr)
	}

	log.Printf("[Broker] Server running at 0.0.0.0:%s, waiting for graceful shutdown...", config.ServerPort)

	<-done
	log.Println("[Broker] graceful shutdown complete.")
}
