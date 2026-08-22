/*
Package vendorrouter holds everything needed to talk to a route optimization
provider: the connection (gRPC/HTTP) and the translation between this
project's internal request/response shapes and each provider's own.

Every implementation keeps transport and translation apart — OptimizeSync
dials and calls, while the build/map helpers are pure functions that can be
tested without a network.
*/
package vendorrouter

import (
	"context"

	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/customerrors"
)

// Adapter names identify which integration code serves a vendor. They are
// the value carried by VendorConfig.Adapter and reported by Name().
const (
	AdapterGoogleFleetRouting = "google-fleet-routing"
	AdapterGoogleRoutes       = "google-routes"
	AdapterFake               = "fake"
)

// VendorClient is what every route optimization provider implements.
type VendorClient interface {
	// Name is the vendor's stable identifier, used to label spans and to
	// match a VendorConfig to the implementation that serves it.
	Name() string

	OptimizeSync(
		ctx context.Context,
		input shared.OptimizationRequestInput,
	) ([]shared.OptimizationRequestOutput, error)
}

// newUnsupportedOperationError reports that the provider genuinely cannot
// serve this shape of request — not that it failed. It is a fault of the
// request as addressed to THIS vendor, so it carries ErrCodeInvalidInput
// (HTTP 400); the dispatcher may reasonably try a different provider.
func newUnsupportedOperationError(vendorName, reason string) error {
	return customerrors.NewDomainError(
		customerrors.ErrCodeInvalidInput,
		"vendor "+vendorName+" cannot serve this operation: "+reason,
		nil,
	)
}

// newVendorCallError reports that the provider was asked correctly but the
// call failed. Distinct from an unsupported operation: retrying elsewhere
// or marking the vendor degraded is sensible, returning 400 is not.
func newVendorCallError(vendorName string, err error) error {
	return customerrors.NewInfrastructureError(
		customerrors.ErrUnknown,
		"vendor "+vendorName+" call failed",
		err,
	)
}

// IsUnsupportedOperation reports whether err says the vendor cannot serve
// the request, as opposed to having failed while trying.
func IsUnsupportedOperation(err error) bool {
	return customerrors.IsCode(err, customerrors.ErrCodeInvalidInput)
}
