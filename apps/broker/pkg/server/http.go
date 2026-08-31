/*
Package server provides an unified interface that represents the application Server
*/
package server

import (
	"context"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gin-gonic/gin/binding"
	"github.com/go-playground/validator/v10"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/db"
	grpcinfra "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/grpc"
	vendorrouter "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/vendor_router"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/vendorcatalog"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/modules/auth"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/modules/health"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/modules/optimization"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/env"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/httputils"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/middlewares"
	"github.com/redis/go-redis/v9"

	"go.opentelemetry.io/otel/trace"
)

type Server struct {
	Trace      trace.Tracer
	DB         db.DBProvider
	Validator  auth.KeyValidator
	Usage      auth.UsageRecorder
	Dispatcher *optimization.Dispatcher
	Port       int
}

func NewHTTPServer(
	config env.AppEnvConfig,
	trace trace.Tracer,
) (*http.Server, io.Closer, auth.UsageRecorder, *vendorcatalog.Refresher) {
	port, err := strconv.Atoi(config.ServerPort)
	if err != nil {
		log.Fatalf("could not cast server port: %v", err)
	}

	provider := db.NewPgxProvider(
		config.DBDatabase,
		config.DBPassword,
		config.DBUsername,
		config.DBPort,
		config.DBHost,
		config.DBSchema,
	)

	client, closer, err := grpcinfra.NewClient(config.AdminAPIGRPCAddr)
	if err != nil {
		log.Fatalf("could not dial admin-api grpc: %v", err)
	}

	validator := auth.WithTimeout(
		auth.NewKeyValidator(client),
		time.Duration(config.ValidateTimeoutMs)*time.Millisecond,
	)

	usage := auth.NewUsageRecorder(client, 0, 0)

	// defaultWeights is the broker's decision profile when a request does
	// not carry its own. Price-led, with latency a close second.
	defaultWeights := engine.Weights{Price: 0.5, Latency: 0.3, NetworkHops: 0.2}

	cache := redis.NewClient(&redis.Options{
		Addr:     net.JoinHostPort(config.RedisHost, config.RedisPort),
		Password: config.RedisPassword,
	})

	selectionEngine := engine.NewEngine(
		vendorcatalog.NewRedisSource(
			vendorcatalog.NewRedisReader(cache),
			vendorcatalog.DefaultKey,
			config.EnableFakeVendor,
		),
		trace,
	)

	// The error is deliberately fatal. The source has already applied the
	// boot policy by the time it gets here: an absent or undecodable
	// catalogue was retried and degraded to an empty pool, and with
	// ENABLE_FAKE_VENDOR on even an unreachable cache degrades to the fake
	// alone (VCAT-19). What is left is an unreachable cache with the flag
	// off, which is production missing its catalogue — a broker that routes
	// nothing should say so and exit, not serve 404s.
	if err := selectionEngine.Initialize(context.Background()); err != nil {
		log.Fatalf("could not load the vendor catalogue: %v", err)
	}

	refresher := vendorcatalog.NewRefresher(
		selectionEngine,
		time.Duration(config.CatalogRefreshIntervalS)*time.Second,
	)

	// The catalogue and the client registry read the same flag, so a vendor
	// in the pool always has an implementation behind it.
	vendors := []vendorrouter.VendorClient{
		vendorrouter.NewTracedVendorClient(
			vendorrouter.NewGoogleFleetRoutingClient(config.GoogleCloudProject), trace),
		vendorrouter.NewTracedVendorClient(
			vendorrouter.NewGoogleRoutesClient(), trace),
	}
	if config.EnableFakeVendor {
		vendors = append(vendors, vendorrouter.NewTracedVendorClient(
			vendorrouter.NewFakeRouteOptimizer(), trace))
	}

	newServer := &Server{
		Port:       port,
		Trace:      trace,
		DB:         provider,
		Validator:  validator,
		Usage:      usage,
		Dispatcher: optimization.NewDispatcher(selectionEngine, defaultWeights, vendors...),
	}

	newServer.registerCustomValidators()

	serverAddress := fmt.Sprintf("0.0.0.0:%d", newServer.Port)

	server := &http.Server{
		Addr:         serverAddress,
		Handler:      newServer.registerRoutes(),
		IdleTimeout:  time.Minute,
		ReadTimeout:  15 * time.Second,
		WriteTimeout: 30 * time.Second,
	}

	return server, closer, usage, refresher
}

func (s *Server) registerCustomValidators() {
	if v, ok := binding.Validator.Engine().(*validator.Validate); ok {
		httputils.RegisterWaypointValidation(v)
	}
}

func (s *Server) registerRoutes() http.Handler {
	router := gin.New()

	// router.Use(otelgin.Middleware("Broker-REST-API"))

	router.GET(
		"/health",
		health.HealthCheckHandler(s.DB),
	)

	v1 := router.Group("/v1")
	{
		optimizations := v1.Group("/optimizations")
		optimizations.Use(middlewares.WithValidAPIKey(s.Validator, s.Usage))
		{
			optimizations.POST(
				"/sync",
				optimization.OptimizeSyncHandler(s.Dispatcher, s.Trace),
			)
		}
	}

	return router
}
