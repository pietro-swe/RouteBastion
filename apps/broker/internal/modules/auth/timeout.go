package auth

import (
	"context"
	"time"
)

type timeoutValidator struct {
	inner   KeyValidator
	timeout time.Duration
}

// WithTimeout wraps v so every Validate call is bounded by timeout.
// Exceeding it surfaces as a context-deadline error, which the caller
// (the middleware) treats as unreachable and fails closed (KEYVAL-07, A6).
func WithTimeout(v KeyValidator, timeout time.Duration) KeyValidator {
	return &timeoutValidator{inner: v, timeout: timeout}
}

func (v *timeoutValidator) Validate(ctx context.Context, token string) (Result, error) {
	ctx, cancel := context.WithTimeout(ctx, v.timeout)
	defer cancel()

	return v.inner.Validate(ctx, token)
}
