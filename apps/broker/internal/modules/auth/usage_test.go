package auth

import (
	"context"
	"errors"
	"testing"
	"time"

	keyvalidationv1 "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/grpc/gen/keyvalidationv1"
	"google.golang.org/grpc"
)

type fakeUsageClient struct {
	calls chan string
	err   error
}

func (f *fakeUsageClient) Validate(
	context.Context,
	*keyvalidationv1.ValidateRequest,
	...grpc.CallOption,
) (*keyvalidationv1.ValidateResponse, error) {
	panic("Validate not used by usage tests")
}

func (f *fakeUsageClient) RecordUsage(
	_ context.Context,
	in *keyvalidationv1.RecordUsageRequest,
	_ ...grpc.CallOption,
) (*keyvalidationv1.RecordUsageResponse, error) {
	f.calls <- in.GetApiKeyId()

	return &keyvalidationv1.RecordUsageResponse{}, f.err
}

func TestUsageRecorder_RecordEnqueuesAndWorkerCallsClient(t *testing.T) {
	client := &fakeUsageClient{calls: make(chan string, 1)}
	recorder := NewUsageRecorder(client, 8, 1)
	recorder.Start()
	defer recorder.Stop(context.Background())

	recorder.Record("key-1")

	select {
	case got := <-client.calls:
		if got != "key-1" {
			t.Errorf("RecordUsage called with %q, want %q", got, "key-1")
		}
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for the worker to call RecordUsage")
	}
}

func TestUsageRecorder_RecordNeverBlocksWhenQueueIsFull(t *testing.T) {
	client := &fakeUsageClient{calls: make(chan string, 1)}
	recorder := NewUsageRecorder(client, 1, 1)
	// Workers are never started: the queue fills and stays full.

	done := make(chan struct{})
	go func() {
		recorder.Record("key-1")
		recorder.Record("key-2") // queue is full; must drop, not block
		recorder.Record("key-3")
		close(done)
	}()

	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("Record blocked on a full queue, want a non-blocking drop")
	}
}

func TestUsageRecorder_RPCErrorIsLoggedAndWorkerKeepsRunning(t *testing.T) {
	client := &fakeUsageClient{calls: make(chan string, 2), err: errors.New("admin-api unreachable")}
	recorder := NewUsageRecorder(client, 8, 1)
	recorder.Start()
	defer recorder.Stop(context.Background())

	recorder.Record("key-1")

	select {
	case <-client.calls:
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for the first (erroring) call")
	}

	// The worker must not have crashed/exited after the error.
	recorder.Record("key-2")

	select {
	case got := <-client.calls:
		if got != "key-2" {
			t.Errorf("RecordUsage called with %q, want %q", got, "key-2")
		}
	case <-time.After(time.Second):
		t.Fatal("worker stopped processing after an RPC error, want it to keep running")
	}
}
