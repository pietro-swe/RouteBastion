// Package grpc holds broker-side gRPC clients for service-to-service calls
// (e.g. admin-api's KeyValidationService).
package grpc

import (
	"io"

	keyvalidationv1 "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/grpc/gen/keyvalidationv1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

// NewClient dials admin-api's KeyValidationService at addr. Channel
// security is a deployment concern (network policy / mesh mTLS, per A8);
// the channel itself is plaintext.
func NewClient(addr string) (keyvalidationv1.KeyValidationServiceClient, io.Closer, error) {
	conn, err := grpc.NewClient(addr, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		return nil, nil, err
	}

	return keyvalidationv1.NewKeyValidationServiceClient(conn), conn, nil
}
