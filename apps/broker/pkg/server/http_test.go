package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/modules/auth"
	"go.opentelemetry.io/otel/trace/noop"
)

type fakeDBProvider struct{}

func (f *fakeDBProvider) GetConn() *pgxpool.Pool    { return nil }
func (f *fakeDBProvider) Health() map[string]string { return map[string]string{"status": "up"} }
func (f *fakeDBProvider) Close() error              { return nil }

type fakeValidator struct {
	result auth.Result
	err    error
}

func (f *fakeValidator) Validate(_ context.Context, _ string) (auth.Result, error) {
	return f.result, f.err
}

type fakeUsageRecorder struct{}

func (f *fakeUsageRecorder) Record(_ string)        {}
func (f *fakeUsageRecorder) Start()                 {}
func (f *fakeUsageRecorder) Stop(_ context.Context) {}

const validToken = "rb_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA-_"

func newTestServer(v auth.KeyValidator) *Server {
	return &Server{
		Port:      8090,
		DB:        &fakeDBProvider{},
		Trace:     noop.NewTracerProvider().Tracer("test"),
		Validator: v,
		Usage:     &fakeUsageRecorder{},
	}
}

func TestRegisterRoutes_HealthIsPublic(t *testing.T) {
	s := newTestServer(&fakeValidator{})
	router := s.registerRoutes()

	req := httptest.NewRequest(http.MethodGet, "/health", nil)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Errorf("GET /health status = %d, want %d (no key required)", rec.Code, http.StatusOK)
	}
}

func TestRegisterRoutes_OptimizationsRequireAValidKey(t *testing.T) {
	s := newTestServer(&fakeValidator{})
	router := s.registerRoutes()

	req := httptest.NewRequest(http.MethodGet, "/v1/optimizations/sync", nil)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusUnauthorized {
		t.Errorf("GET /v1/optimizations/sync (no key) status = %d, want %d", rec.Code, http.StatusUnauthorized)
	}
}

func TestRegisterRoutes_OptimizationsAllowActiveKey(t *testing.T) {
	s := newTestServer(&fakeValidator{result: auth.Result{Status: auth.Active, CustomerID: "c1", APIKeyID: "k1"}})
	router := s.registerRoutes()

	req := httptest.NewRequest(http.MethodGet, "/v1/optimizations/sync", nil)
	req.Header.Set("RouteBastion-API-Key", validToken)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Errorf("GET /v1/optimizations/sync (active key) status = %d, want %d", rec.Code, http.StatusOK)
	}
}
