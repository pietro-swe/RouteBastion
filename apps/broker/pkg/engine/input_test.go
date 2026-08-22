package engine

import (
	"testing"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/customerrors"
)

func TestWeightsValidate(t *testing.T) {
	tests := []struct {
		name    string
		weights Weights
		wantErr bool
	}{
		{"sums to one", Weights{Price: 0.5, Latency: 0.3, NetworkHops: 0.2}, false},
		{"tolerates float drift", Weights{Price: 1.0 / 3, Latency: 1.0 / 3, NetworkHops: 1.0 / 3}, false},
		{"sums below one", Weights{Price: 0.2, Latency: 0.2, NetworkHops: 0.2}, true},
		{"sums above one", Weights{Price: 0.6, Latency: 0.6, NetworkHops: 0.6}, true},
		{"rejects negative weight", Weights{Price: 1.4, Latency: -0.2, NetworkHops: -0.2}, true},
		{"rejects all zero", Weights{}, true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := tt.weights.Validate()
			if tt.wantErr {
				if err == nil {
					t.Fatal("expected an error, got nil")
				}
				if !customerrors.IsCode(err, customerrors.ErrCodeInvalidInput) {
					t.Errorf("expected ErrCodeInvalidInput, got %v", err)
				}
				return
			}
			if err != nil {
				t.Errorf("expected no error, got %v", err)
			}
		})
	}
}
