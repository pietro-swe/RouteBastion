package auth

import (
	"context"
	"log"
	"sync"
	"time"

	keyvalidationv1 "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/grpc/gen/keyvalidationv1"
)

const (
	defaultUsageQueueCapacity = 256
	defaultUsageWorkers       = 2
	usageCallTimeout          = 2 * time.Second
)

// UsageRecorder records key usage best-effort, off the request hot path.
type UsageRecorder interface {
	// Record enqueues a usage update for apiKeyID. It never blocks: if the
	// internal queue is full, the update is dropped and logged.
	Record(apiKeyID string)

	// Start launches the worker pool that drains the queue.
	Start()

	// Stop closes the queue to new work and waits for in-flight items to
	// drain, bounded by ctx. Callers must ensure no further Record calls
	// happen once Stop is invoked (e.g. call it after the HTTP server has
	// finished shutting down).
	Stop(ctx context.Context)
}

type grpcUsageRecorder struct {
	client  keyvalidationv1.KeyValidationServiceClient
	queue   chan string
	workers int
	wg      sync.WaitGroup
}

// NewUsageRecorder returns a UsageRecorder backed by the admin-api
// KeyValidationService gRPC client. capacity and workers fall back to
// sensible defaults when <= 0.
func NewUsageRecorder(client keyvalidationv1.KeyValidationServiceClient, capacity, workers int) UsageRecorder {
	if capacity <= 0 {
		capacity = defaultUsageQueueCapacity
	}
	if workers <= 0 {
		workers = defaultUsageWorkers
	}

	return &grpcUsageRecorder{
		client:  client,
		queue:   make(chan string, capacity),
		workers: workers,
	}
}

func (r *grpcUsageRecorder) Record(apiKeyID string) {
	select {
	case r.queue <- apiKeyID:
	default:
		log.Printf("[Broker] usage queue full, dropping usage update for key %s", apiKeyID)
	}
}

func (r *grpcUsageRecorder) Start() {
	r.wg.Add(r.workers)

	for range r.workers {
		go func() {
			defer r.wg.Done()

			for apiKeyID := range r.queue {
				r.recordUsage(apiKeyID)
			}
		}()
	}
}

func (r *grpcUsageRecorder) recordUsage(apiKeyID string) {
	ctx, cancel := context.WithTimeout(context.Background(), usageCallTimeout)
	defer cancel()

	_, err := r.client.RecordUsage(ctx, &keyvalidationv1.RecordUsageRequest{ApiKeyId: apiKeyID})
	if err != nil {
		log.Printf("[Broker] failed to record usage for key %s: %v", apiKeyID, err)
	}
}

func (r *grpcUsageRecorder) Stop(ctx context.Context) {
	close(r.queue)

	done := make(chan struct{})
	go func() {
		r.wg.Wait()
		close(done)
	}()

	select {
	case <-done:
	case <-ctx.Done():
	}
}
