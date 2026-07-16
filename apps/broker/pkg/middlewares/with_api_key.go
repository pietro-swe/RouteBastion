package middlewares

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/modules/auth"
)

const apiKeyHeader = "RouteBastion-API-Key"

// WithValidAPIKey gates a route on a valid, active RouteBastion API key.
// Missing/malformed tokens are rejected locally with no gRPC call; revoked
// and not-found tokens get an identical 401 (KEYVAL-06); a validator error
// (transport failure, timeout, unexpected status) fails closed with 503.
// On success, usage is recorded asynchronously and never blocks the request.
func WithValidAPIKey(v auth.KeyValidator, u auth.UsageRecorder) gin.HandlerFunc {
	return func(c *gin.Context) {
		token := c.GetHeader(apiKeyHeader)

		if token == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "API key is missing"})
			return
		}

		if !auth.IsWellFormed(token) {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "API key is malformed"})
			return
		}

		result, err := v.Validate(c.Request.Context(), token)
		if err != nil {
			c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{"error": "unable to validate API key"})
			return
		}

		if result.Status != auth.Active {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "invalid API key"})
			return
		}

		ctx := auth.SetIdentity(c.Request.Context(), result.CustomerID, result.APIKeyID)
		c.Request = c.Request.WithContext(ctx)
		u.Record(result.APIKeyID)
		c.Next()
	}
}
