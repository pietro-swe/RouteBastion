package auth

import (
	"context"
	"fmt"

	keyvalidationv1 "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/grpc/gen/keyvalidationv1"
)

type Status int

const (
	Active Status = iota
	Revoked
	NotFound
)

type Result struct {
	CustomerID string
	APIKeyID   string
	Status     Status
}

// KeyValidator validates a RouteBastion API key against admin-api, the
// single owner of API keys. A non-nil error (transport failure, timeout,
// or an unexpected status) means the caller could not obtain a
// validation result and must fail closed.
type KeyValidator interface {
	Validate(ctx context.Context, token string) (Result, error)
}

type grpcKeyValidator struct {
	client keyvalidationv1.KeyValidationServiceClient
}

// NewKeyValidator returns a KeyValidator backed by the admin-api
// KeyValidationService gRPC client.
func NewKeyValidator(client keyvalidationv1.KeyValidationServiceClient) KeyValidator {
	return &grpcKeyValidator{client: client}
}

func (v *grpcKeyValidator) Validate(ctx context.Context, token string) (Result, error) {
	resp, err := v.client.Validate(ctx, &keyvalidationv1.ValidateRequest{Token: token})
	if err != nil {
		return Result{}, err
	}

	switch resp.GetStatus() {
	case keyvalidationv1.KeyStatus_KEY_STATUS_ACTIVE:
		return Result{
			Status:     Active,
			CustomerID: resp.GetCustomerId(),
			APIKeyID:   resp.GetApiKeyId(),
		}, nil
	case keyvalidationv1.KeyStatus_KEY_STATUS_REVOKED:
		return Result{Status: Revoked}, nil
	case keyvalidationv1.KeyStatus_KEY_STATUS_NOT_FOUND:
		return Result{Status: NotFound}, nil
	default:
		return Result{}, fmt.Errorf("key validation: unexpected status %v", resp.GetStatus())
	}
}
