package vendorrouter

import (
	"errors"
	"testing"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/customerrors"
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
