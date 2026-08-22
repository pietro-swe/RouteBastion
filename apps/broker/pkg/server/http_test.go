package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	vendorrouter "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/vendor_router"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/vendorcatalog"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/modules/auth"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/modules/optimization"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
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

// newTestDispatcher registers ONLY the fake vendor: route tests must never
// reach Google. The two Google vendors stay in the catalogue, so the
// dispatcher skips them for want of a client and falls through to the fake
// — exercising the fallback path for free.
func newTestDispatcher(t *testing.T) *optimization.Dispatcher {
	t.Helper()

	e := engine.NewEngine(vendorcatalog.NewStaticSource(true), nil)
	if err := e.Initialize(context.Background()); err != nil {
		t.Fatalf("failed to initialize the engine: %v", err)
	}

	return optimization.NewDispatcher(
		e,
		engine.Weights{Price: 0.5, Latency: 0.3, NetworkHops: 0.2},
		vendorrouter.NewFakeRouteOptimizer(),
	)
}

func newTestServer(t *testing.T, v auth.KeyValidator) *Server {
	t.Helper()

	return &Server{
		Port:       8090,
		DB:         &fakeDBProvider{},
		Trace:      noop.NewTracerProvider().Tracer("test"),
		Validator:  v,
		Usage:      &fakeUsageRecorder{},
		Dispatcher: newTestDispatcher(t),
	}
}

const validRequestBody = `{
	"shipments": [{
		"id": "s1",
		"Pickup": {"latitude": -23.55, "longitude": -46.63},
		"Delivery": {"latitude": -23.56, "longitude": -46.65}
	}],
	"vehicles": [{
		"id": "v1",
		"start": {"latitude": -23.54, "longitude": -46.62}
	}]
}`

func optimizationRequest(withKey bool) *http.Request {
	req := httptest.NewRequest(http.MethodPost, "/v1/optimizations/sync", strings.NewReader(validRequestBody))
	req.Header.Set("Content-Type", "application/json")
	if withKey {
		req.Header.Set("RouteBastion-API-Key", validToken)
	}
	return req
}

func TestRegisterRoutes_HealthIsPublic(t *testing.T) {
	s := newTestServer(t, &fakeValidator{})
	router := s.registerRoutes()

	req := httptest.NewRequest(http.MethodGet, "/health", nil)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Errorf("GET /health status = %d, want %d (no key required)", rec.Code, http.StatusOK)
	}
}

func TestRegisterRoutes_OptimizationsRequireAValidKey(t *testing.T) {
	s := newTestServer(t, &fakeValidator{})
	rec := httptest.NewRecorder()
	s.registerRoutes().ServeHTTP(rec, optimizationRequest(false))

	if rec.Code != http.StatusUnauthorized {
		t.Errorf("POST /v1/optimizations/sync (no key) status = %d, want %d", rec.Code, http.StatusUnauthorized)
	}
}

func TestRegisterRoutes_OptimizationsAllowActiveKey(t *testing.T) {
	s := newTestServer(t, &fakeValidator{result: auth.Result{Status: auth.Active, CustomerID: "c1", APIKeyID: "k1"}})
	rec := httptest.NewRecorder()
	s.registerRoutes().ServeHTTP(rec, optimizationRequest(true))

	if rec.Code != http.StatusOK {
		t.Errorf("POST /v1/optimizations/sync (active key) status = %d, want %d - body: %s", rec.Code, http.StatusOK, rec.Body)
	}
}

func TestRegisterRoutes_OptimizationsRejectAMalformedBody(t *testing.T) {
	s := newTestServer(t, &fakeValidator{result: auth.Result{Status: auth.Active, CustomerID: "c1", APIKeyID: "k1"}})

	req := httptest.NewRequest(http.MethodPost, "/v1/optimizations/sync", strings.NewReader(`{"shipments": []}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("RouteBastion-API-Key", validToken)

	rec := httptest.NewRecorder()
	s.registerRoutes().ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for a body with no vehicles, got %d", rec.Code)
	}
}

// Before `dive` was added to the slice tags, the validator stopped at the
// slice and never inspected its elements — a latitude of 91 inside a
// shipment sailed straight through to a vendor.
func TestRegisterRoutes_OptimizationsRejectABadCoordinateInsideAShipment(t *testing.T) {
	s := newTestServer(t, &fakeValidator{result: auth.Result{Status: auth.Active, CustomerID: "c1", APIKeyID: "k1"}})

	body := strings.Replace(validRequestBody, `"latitude": -23.55`, `"latitude": 91`, 1)

	req := httptest.NewRequest(http.MethodPost, "/v1/optimizations/sync", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("RouteBastion-API-Key", validToken)

	rec := httptest.NewRecorder()
	s.registerRoutes().ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for a latitude of 91, got %d - body: %s", rec.Code, rec.Body)
	}
}

// The equator and the Greenwich meridian are ordinary places.
func TestRegisterRoutes_OptimizationsAcceptZeroCoordinates(t *testing.T) {
	s := newTestServer(t, &fakeValidator{result: auth.Result{Status: auth.Active, CustomerID: "c1", APIKeyID: "k1"}})

	body := strings.Replace(validRequestBody, `"latitude": -23.55`, `"latitude": 0`, 1)

	req := httptest.NewRequest(http.MethodPost, "/v1/optimizations/sync", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("RouteBastion-API-Key", validToken)

	rec := httptest.NewRecorder()
	s.registerRoutes().ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Errorf("expected 200 for a coordinate on the equator, got %d - body: %s", rec.Code, rec.Body)
	}
}
