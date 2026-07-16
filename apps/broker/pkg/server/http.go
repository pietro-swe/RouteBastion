/*
Package server provides an unified interface that represents the application Server
*/
package server

import (
	"fmt"
	"io"
	"log"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gin-gonic/gin/binding"
	"github.com/go-playground/validator/v10"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/db"
	grpcinfra "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/grpc"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/modules/auth"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/modules/health"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/modules/optimization"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/env"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/httputils"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/middlewares"

	"go.opentelemetry.io/otel/trace"
)

type Server struct {
	Port int

	EncryptionKey []byte
	Trace         trace.Tracer
	DB            db.DBProvider
	Validator     auth.KeyValidator
	Usage         auth.UsageRecorder
}

func NewHTTPServer(config env.AppEnvConfig, trace trace.Tracer) (*http.Server, io.Closer, auth.UsageRecorder) {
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

	newServer := &Server{
		Port:          port,
		EncryptionKey: config.EncryptionKeyBytes,
		Trace:         trace,
		DB:            provider,
		Validator:     validator,
		Usage:         usage,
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

	return server, closer, usage
}

func (s *Server) registerCustomValidators() {
	if v, ok := binding.Validator.Engine().(*validator.Validate); ok {
		v.RegisterValidation("cargoKind", httputils.IsCargoKindValid)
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
			optimizations.GET(
				"/sync",
				optimization.OptimizeSyncHandler(s.Trace),
			)
		}
	}

	return router
}
