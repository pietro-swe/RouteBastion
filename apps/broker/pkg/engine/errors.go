package engine

import "github.com/pietro-swe/RouteBastion/apps/broker/pkg/customerrors"

func newNoVendorAvailableError(reason string) error {
	return customerrors.NewDomainError(
		customerrors.ErrCodeNotFound,
		"no vendor satisfies the request criteria: "+reason,
		nil,
	)
}

func newInvalidWeightsError(reason string) error {
	return customerrors.NewApplicationError(
		customerrors.ErrCodeInvalidInput,
		"invalid scoring weights: "+reason,
		nil,
	)
}
