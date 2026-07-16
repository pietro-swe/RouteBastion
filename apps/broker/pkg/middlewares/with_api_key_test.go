package middlewares

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/modules/auth"
)

const validToken = "rb_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA-_"

type fakeValidator struct {
	result auth.Result
	err    error
	calls  int
}

func (f *fakeValidator) Validate(_ context.Context, _ string) (auth.Result, error) {
	f.calls++
	return f.result, f.err
}

type fakeUsageRecorder struct {
	recorded []string
}

func (f *fakeUsageRecorder) Record(apiKeyID string) {
	f.recorded = append(f.recorded, apiKeyID)
}

func (f *fakeUsageRecorder) Start()                 {}
func (f *fakeUsageRecorder) Stop(_ context.Context) {}

func newTestRouter(v auth.KeyValidator, u auth.UsageRecorder, ran *bool, gotCustomerID, gotAPIKeyID *string) *gin.Engine {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(WithValidAPIKey(v, u))
	router.GET("/probe", func(c *gin.Context) {
		*ran = true
		if cid, ok := auth.CustomerID(c.Request.Context()); ok {
			*gotCustomerID = cid
		}
		if kid, ok := auth.APIKeyID(c.Request.Context()); ok {
			*gotAPIKeyID = kid
		}
		c.Status(http.StatusOK)
	})

	return router
}

func doRequest(router *gin.Engine, header string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/probe", nil)
	if header != "" {
		req.Header.Set(apiKeyHeader, header)
	}
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	return rec
}

func TestWithValidAPIKey_MissingHeader(t *testing.T) {
	var ran bool
	validator := &fakeValidator{}
	usage := &fakeUsageRecorder{}
	router := newTestRouter(validator, usage, &ran, new(string), new(string))

	rec := doRequest(router, "")

	if rec.Code != http.StatusUnauthorized {
		t.Errorf("status = %d, want %d", rec.Code, http.StatusUnauthorized)
	}
	if validator.calls != 0 {
		t.Errorf("validator.calls = %d, want 0 (no RPC for missing header)", validator.calls)
	}
	if ran {
		t.Error("probe handler ran, want it to never run")
	}
	if len(usage.recorded) != 0 {
		t.Errorf("usage.recorded = %v, want empty (no usage on a failed request)", usage.recorded)
	}
}

func TestWithValidAPIKey_MalformedHeader(t *testing.T) {
	var ran bool
	validator := &fakeValidator{}
	usage := &fakeUsageRecorder{}
	router := newTestRouter(validator, usage, &ran, new(string), new(string))

	rec := doRequest(router, "not-a-valid-token")

	if rec.Code != http.StatusUnauthorized {
		t.Errorf("status = %d, want %d", rec.Code, http.StatusUnauthorized)
	}
	if validator.calls != 0 {
		t.Errorf("validator.calls = %d, want 0 (no RPC for malformed header)", validator.calls)
	}
	if ran {
		t.Error("probe handler ran, want it to never run")
	}
	if len(usage.recorded) != 0 {
		t.Errorf("usage.recorded = %v, want empty (no usage on a failed request)", usage.recorded)
	}
}

func TestWithValidAPIKey_Active(t *testing.T) {
	var ran bool
	var gotCustomerID, gotAPIKeyID string
	validator := &fakeValidator{
		result: auth.Result{Status: auth.Active, CustomerID: "customer-1", APIKeyID: "key-1"},
	}
	usage := &fakeUsageRecorder{}
	router := newTestRouter(validator, usage, &ran, &gotCustomerID, &gotAPIKeyID)

	rec := doRequest(router, validToken)

	if rec.Code != http.StatusOK {
		t.Errorf("status = %d, want %d", rec.Code, http.StatusOK)
	}
	if !ran {
		t.Fatal("probe handler did not run, want it to run for an active key")
	}
	if gotCustomerID != "customer-1" || gotAPIKeyID != "key-1" {
		t.Errorf("context identity = (%q, %q), want (\"customer-1\", \"key-1\")", gotCustomerID, gotAPIKeyID)
	}
	if len(usage.recorded) != 1 || usage.recorded[0] != "key-1" {
		t.Errorf("usage.recorded = %v, want [\"key-1\"]", usage.recorded)
	}
}

func TestWithValidAPIKey_RevokedAndNotFoundShareIdenticalBody(t *testing.T) {
	var ranRevoked, ranNotFound bool

	revokedValidator := &fakeValidator{result: auth.Result{Status: auth.Revoked}}
	revokedUsage := &fakeUsageRecorder{}
	revokedRouter := newTestRouter(revokedValidator, revokedUsage, &ranRevoked, new(string), new(string))
	revokedRec := doRequest(revokedRouter, validToken)

	notFoundValidator := &fakeValidator{result: auth.Result{Status: auth.NotFound}}
	notFoundUsage := &fakeUsageRecorder{}
	notFoundRouter := newTestRouter(notFoundValidator, notFoundUsage, &ranNotFound, new(string), new(string))
	notFoundRec := doRequest(notFoundRouter, validToken)

	if revokedRec.Code != http.StatusUnauthorized {
		t.Errorf("revoked status = %d, want %d", revokedRec.Code, http.StatusUnauthorized)
	}
	if notFoundRec.Code != http.StatusUnauthorized {
		t.Errorf("not-found status = %d, want %d", notFoundRec.Code, http.StatusUnauthorized)
	}
	if revokedRec.Body.String() != notFoundRec.Body.String() {
		t.Errorf("revoked body %q != not-found body %q, want identical (KEYVAL-06)", revokedRec.Body.String(), notFoundRec.Body.String())
	}
	if ranRevoked || ranNotFound {
		t.Error("probe handler ran on a failed validation, want it to never run")
	}
	if len(revokedUsage.recorded) != 0 || len(notFoundUsage.recorded) != 0 {
		t.Error("usage was recorded on a failed validation, want none")
	}
}

func TestWithValidAPIKey_ValidatorErrorFailsClosed(t *testing.T) {
	var ran bool
	validator := &fakeValidator{err: errors.New("admin-api unreachable")}
	usage := &fakeUsageRecorder{}
	router := newTestRouter(validator, usage, &ran, new(string), new(string))

	rec := doRequest(router, validToken)

	if rec.Code != http.StatusServiceUnavailable {
		t.Errorf("status = %d, want %d", rec.Code, http.StatusServiceUnavailable)
	}
	if ran {
		t.Error("probe handler ran, want it to never run when the validator errors")
	}
	if len(usage.recorded) != 0 {
		t.Errorf("usage.recorded = %v, want empty when the validator errors", usage.recorded)
	}
}
