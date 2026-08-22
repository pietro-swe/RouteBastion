package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	vendorrouter "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/vendor_router"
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

// fakeOnlyCatalogue keeps the route tests offline and the pool honest: the
// only vendor in the catalogue is the only vendor with a client, so nothing
// here can be served by a Google call and nothing is selected that cannot
// be dispatched.
type fakeOnlyCatalogue struct{}

func (fakeOnlyCatalogue) FetchVendorConfigs(context.Context) ([]*engine.VendorConfig, error) {
	return []*engine.VendorConfig{{
		ID:      "fake",
		Name:    "Fake Route Optimizer",
		Adapter: vendorrouter.AdapterFake,

		SupportsTextualAddress: false,
		MaxSyncWaypoints:       500,

		PriceType: engine.PerRequest,
		Price:     0,
		SLA:       99.0,
	}}, nil
}

func newTestDispatcher(t *testing.T) *optimization.Dispatcher {
	t.Helper()

	e := engine.NewEngine(fakeOnlyCatalogue{}, nil)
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

	server := &Server{
		Port:       8090,
		DB:         &fakeDBProvider{},
		Trace:      noop.NewTracerProvider().Tracer("test"),
		Validator:  v,
		Usage:      &fakeUsageRecorder{},
		Dispatcher: newTestDispatcher(t),
	}

	// The waypoint rule is struct-level and only exists once registered.
	// Skipping this would let the route tests pass against weaker
	// validation than the real server runs.
	server.registerCustomValidators()

	return server
}

const validRequestBody = `{
	"start": {"latitude": -23.54, "longitude": -46.62},
	"intermediaries": [
		{"id": "a", "latitude": -23.55, "longitude": -46.63},
		{"id": "b", "latitude": -23.57, "longitude": -46.64}
	],
	"end": {"latitude": -23.60, "longitude": -46.70}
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

	req := httptest.NewRequest(http.MethodPost, "/v1/optimizations/sync", strings.NewReader(`{"intermediaries": []}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("RouteBastion-API-Key", validToken)

	rec := httptest.NewRecorder()
	s.registerRoutes().ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for a body with no start and no intermediaries, got %d", rec.Code)
	}
}

// Without `dive` on the slice tag the validator stops at the slice and never
// inspects its elements, letting a latitude of 91 sail through to a vendor.
func TestRegisterRoutes_OptimizationsRejectABadCoordinateInsideAnIntermediary(t *testing.T) {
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

// AD-026 and AD-023 acting together over the real HTTP path: the broker
// derives the address requirement, the engine narrows the pool to providers
// that speak addresses, and — since these tests register only the fake,
// which does not — the dispatcher exhausts the ranking and reports 400.
func TestRegisterRoutes_OptimizationsRejectAnAddressWithNoCapableVendor(t *testing.T) {
	s := newTestServer(t, &fakeValidator{result: auth.Result{Status: auth.Active, CustomerID: "c1", APIKeyID: "k1"}})

	body := strings.Replace(
		validRequestBody,
		`{"id": "a", "latitude": -23.55, "longitude": -46.63}`,
		`{"id": "a", "address": "Av. Paulista, 1000"}`,
		1,
	)

	req := httptest.NewRequest(http.MethodPost, "/v1/optimizations/sync", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("RouteBastion-API-Key", validToken)

	rec := httptest.NewRecorder()
	s.registerRoutes().ServeHTTP(rec, req)

	// No vendor in the pool speaks addresses, so the engine's narrowing
	// empties the funnel before anything is called: 404, not 400.
	if rec.Code != http.StatusNotFound {
		t.Errorf("expected 404 when no vendor can serve addresses, got %d - body: %s", rec.Code, rec.Body)
	}
}
