package optimization

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/customerrors"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/trace"
)

func OptimizeSyncHandler(
	dispatcher *Dispatcher,
	tracer trace.Tracer,
) gin.HandlerFunc {
	return func(c *gin.Context) {
		ctx, span := tracer.Start(c.Request.Context(), "optimization.OptimizeSync")
		defer span.End()

		var req OptimizeSyncRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			span.RecordError(err)
			span.SetStatus(codes.Error, err.Error())

			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}

		routes, err := dispatcher.OptimizeSync(ctx, req)
		if err != nil {
			span.RecordError(err)
			span.SetStatus(codes.Error, err.Error())

			// ToHttpStatus already maps the typed errors: a refusal is
			// ErrCodeInvalidInput (400), an empty narrowing funnel is
			// ErrCodeNotFound (404).
			c.JSON(customerrors.ToHttpStatus(err), gin.H{"error": err.Error()})
			return
		}

		c.JSON(http.StatusOK, gin.H{"routes": routes})
	}
}
