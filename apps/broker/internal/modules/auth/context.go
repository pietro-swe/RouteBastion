package auth

import "context"

type contextKey int

const (
	customerIDKey contextKey = iota
	apiKeyIDKey
)

// SetIdentity attaches the validated caller's identity to ctx.
func SetIdentity(ctx context.Context, customerID, apiKeyID string) context.Context {
	ctx = context.WithValue(ctx, customerIDKey, customerID)
	ctx = context.WithValue(ctx, apiKeyIDKey, apiKeyID)

	return ctx
}

// CustomerID returns the validated caller's customer ID, if any.
func CustomerID(ctx context.Context) (string, bool) {
	v, ok := ctx.Value(customerIDKey).(string)

	return v, ok
}

// APIKeyID returns the validated caller's API key ID, if any.
func APIKeyID(ctx context.Context) (string, bool) {
	v, ok := ctx.Value(apiKeyIDKey).(string)

	return v, ok
}
