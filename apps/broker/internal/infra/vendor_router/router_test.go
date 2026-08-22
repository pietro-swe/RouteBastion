package vendorrouter

import (
	"context"
	"errors"
	"testing"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/customerrors"
)

// Nothing consumes VendorClient yet — the dispatcher is a later step — so
// these assertions are what keeps the implementations from drifting away
// from the interface in the meantime.
var (
	_ VendorClient = (*GoogleFleetRoutingClient)(nil)
	_ VendorClient = (*GoogleRoutesClient)(nil)
	_ VendorClient = (*FakeRouteOptimizer)(nil)
)

func TestUnsupportedOperationErrorIsInvalidInput(t *testing.T) {
	err := newUnsupportedOperationError("google-routes", "handles a single vehicle")

	if !customerrors.IsCode(err, customerrors.ErrCodeInvalidInput) {
		t.Errorf("expected ErrCodeInvalidInput, got %v", err)
	}
	if !IsUnsupportedOperation(err) {
		t.Error("expected IsUnsupportedOperation to recognise the error")
	}
}

func TestVendorCallErrorWrapsTheCause(t *testing.T) {
	cause := errors.New("connection refused")
	err := newVendorCallError("google-fleet-routing", cause)

	if !errors.Is(err, cause) {
		t.Errorf("expected the cause to be wrapped, got %v", err)
	}
	if IsUnsupportedOperation(err) {
		t.Error("a transport failure must not be reported as an unsupported operation")
	}
}

func TestEveryVendorRefusesAnEmptyOperationWithoutDialling(t *testing.T) {
	// An empty operation is rejected during translation, before any client
	// is constructed, so this runs offline for the real vendors too.
	vendors := map[string]VendorClient{
		"fleet-routing": NewGoogleFleetRoutingClient("test-project"),
		"routes":        NewGoogleRoutesClient(),
		"fake":          NewFakeRouteOptimizer(),
	}

	for name, vendor := range vendors {
		t.Run(name, func(t *testing.T) {
			_, err := vendor.OptimizeSync(context.Background(), shared.OptimizationRequestInput{})
			if err == nil {
				t.Error("expected an empty operation to be refused")
			}
		})
	}
}

func TestEveryVendorReportsAStableName(t *testing.T) {
	tests := []struct {
		vendor VendorClient
		want   string
	}{
		{NewGoogleFleetRoutingClient("p"), "google-fleet-routing"},
		{NewGoogleRoutesClient(), "google-routes"},
		{NewFakeRouteOptimizer(), "fake"},
	}

	seen := make(map[string]bool)
	for _, tt := range tests {
		got := tt.vendor.Name()
		if got != tt.want {
			t.Errorf("expected %q, got %q", tt.want, got)
		}
		if seen[got] {
			t.Errorf("vendor name %q is not unique", got)
		}
		seen[got] = true
	}
}

func TestAdapterConstantsMatchVendorNames(t *testing.T) {
	tests := []struct {
		vendor  VendorClient
		adapter string
	}{
		{NewGoogleFleetRoutingClient("p"), AdapterGoogleFleetRouting},
		{NewGoogleRoutesClient(), AdapterGoogleRoutes},
		{NewFakeRouteOptimizer(), AdapterFake},
	}

	for _, tt := range tests {
		if tt.vendor.Name() != tt.adapter {
			t.Errorf("adapter constant %q does not match vendor name %q", tt.adapter, tt.vendor.Name())
		}
	}
}
