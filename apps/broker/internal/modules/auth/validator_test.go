package auth

import (
	"context"
	"errors"
	"testing"

	keyvalidationv1 "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/grpc/gen/keyvalidationv1"
	"google.golang.org/grpc"
)

type fakeKeyValidationClient struct {
	validateResp *keyvalidationv1.ValidateResponse
	validateErr  error
}

func (f *fakeKeyValidationClient) Validate(
	_ context.Context,
	_ *keyvalidationv1.ValidateRequest,
	_ ...grpc.CallOption,
) (*keyvalidationv1.ValidateResponse, error) {
	return f.validateResp, f.validateErr
}

func (f *fakeKeyValidationClient) RecordUsage(
	_ context.Context,
	_ *keyvalidationv1.RecordUsageRequest,
	_ ...grpc.CallOption,
) (*keyvalidationv1.RecordUsageResponse, error) {
	return &keyvalidationv1.RecordUsageResponse{}, nil
}

func TestGrpcKeyValidator_Validate(t *testing.T) {
	tests := []struct {
		name    string
		resp    *keyvalidationv1.ValidateResponse
		err     error
		want    Result
		wantErr bool
	}{
		{
			name: "active status maps to Active with identity",
			resp: &keyvalidationv1.ValidateResponse{
				Status:     keyvalidationv1.KeyStatus_KEY_STATUS_ACTIVE,
				CustomerId: "customer-1",
				ApiKeyId:   "key-1",
			},
			want: Result{Status: Active, CustomerID: "customer-1", APIKeyID: "key-1"},
		},
		{
			name: "revoked status maps to Revoked",
			resp: &keyvalidationv1.ValidateResponse{
				Status: keyvalidationv1.KeyStatus_KEY_STATUS_REVOKED,
			},
			want: Result{Status: Revoked},
		},
		{
			name: "not found status maps to NotFound",
			resp: &keyvalidationv1.ValidateResponse{
				Status: keyvalidationv1.KeyStatus_KEY_STATUS_NOT_FOUND,
			},
			want: Result{Status: NotFound},
		},
		{
			name:    "unspecified status is an error",
			resp:    &keyvalidationv1.ValidateResponse{Status: keyvalidationv1.KeyStatus_KEY_STATUS_UNSPECIFIED},
			wantErr: true,
		},
		{
			name:    "transport error surfaces as an error",
			err:     errors.New("connection refused"),
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			client := &fakeKeyValidationClient{validateResp: tt.resp, validateErr: tt.err}
			validator := NewKeyValidator(client)

			got, err := validator.Validate(context.Background(), "rb_token")

			if tt.wantErr {
				if err == nil {
					t.Fatalf("expected an error, got nil (result=%+v)", got)
				}
				return
			}

			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}

			if got != tt.want {
				t.Errorf("got %+v, want %+v", got, tt.want)
			}
		})
	}
}

func TestIdentityContext(t *testing.T) {
	ctx := SetIdentity(context.Background(), "customer-1", "key-1")

	customerID, ok := CustomerID(ctx)
	if !ok || customerID != "customer-1" {
		t.Errorf("CustomerID(ctx) = (%q, %v), want (\"customer-1\", true)", customerID, ok)
	}

	apiKeyID, ok := APIKeyID(ctx)
	if !ok || apiKeyID != "key-1" {
		t.Errorf("APIKeyID(ctx) = (%q, %v), want (\"key-1\", true)", apiKeyID, ok)
	}

	_, ok = CustomerID(context.Background())
	if ok {
		t.Error("CustomerID(context.Background()) should be absent, got present")
	}
}
