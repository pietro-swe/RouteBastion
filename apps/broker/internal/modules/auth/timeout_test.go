package auth

import (
	"context"
	"testing"
	"time"
)

type slowValidator struct {
	delay  time.Duration
	result Result
}

func (s *slowValidator) Validate(ctx context.Context, _ string) (Result, error) {
	select {
	case <-time.After(s.delay):
		return s.result, nil
	case <-ctx.Done():
		return Result{}, ctx.Err()
	}
}

func TestWithTimeout_ExceedsDeadline(t *testing.T) {
	inner := &slowValidator{delay: 50 * time.Millisecond, result: Result{Status: Active}}
	validator := WithTimeout(inner, 5*time.Millisecond)

	_, err := validator.Validate(context.Background(), "rb_token")

	if err == nil {
		t.Fatal("expected a timeout error when the inner call exceeds the deadline, got nil")
	}
}

func TestWithTimeout_CompletesUnderDeadline(t *testing.T) {
	want := Result{Status: Active, CustomerID: "customer-1", APIKeyID: "key-1"}
	inner := &slowValidator{delay: 1 * time.Millisecond, result: want}
	validator := WithTimeout(inner, 50*time.Millisecond)

	got, err := validator.Validate(context.Background(), "rb_token")

	if err != nil {
		t.Fatalf("unexpected error for a call under the deadline: %v", err)
	}
	if got != want {
		t.Errorf("got %+v, want %+v (no premature failure when under timeout)", got, want)
	}
}
