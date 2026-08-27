package vendorcatalog

import (
	"bytes"
	"context"
	"errors"
	"log"
	"strings"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
)

var errTransport = errors.New("dial tcp 127.0.0.1:6379: connect: connection refused")

// reply is one scripted answer from the cache. The stub replays them in
// order and repeats the last one forever, so a test states only what it cares
// about.
type reply struct {
	payload string
	err     error
}

type stubReader struct {
	replies []reply
	calls   int
	keys    []string
}

func (s *stubReader) Get(_ context.Context, key string) (string, error) {
	s.keys = append(s.keys, key)

	index := s.calls
	if index >= len(s.replies) {
		index = len(s.replies) - 1
	}
	s.calls++

	return s.replies[index].payload, s.replies[index].err
}

func absent() reply { return reply{err: redis.Nil} }

func payload(t *testing.T, entries ...map[string]any) reply {
	t.Helper()
	return reply{payload: string(envelopeOf(t, entries...))}
}

// emptyPayload is a catalogue that was published and lists no vendors — the
// "present but empty" case, which is not the same as an absent key.
func emptyPayload() reply {
	return reply{payload: `{"version":1,"publishedAt":"2026-08-26T14:03:11.482Z","vendors":[]}`}
}

// newTestSource zeroes the retry delay: the budget is asserted by call count,
// and TestRedisSourceUsesTheSpecifiedBootRetryBudget pins the real figures, so
// no test needs to sleep ten seconds to prove them.
func newTestSource(t *testing.T, reader CatalogueReader, enableFake bool) *RedisSource {
	t.Helper()

	source := NewRedisSource(reader, DefaultKey, enableFake)
	source.bootRetryDelay = 0
	return source
}

func captureLogs(t *testing.T) *bytes.Buffer {
	t.Helper()

	var captured bytes.Buffer
	previousWriter, previousFlags := log.Writer(), log.Flags()
	log.SetOutput(&captured)
	log.SetFlags(0)
	t.Cleanup(func() {
		log.SetOutput(previousWriter)
		log.SetFlags(previousFlags)
	})

	return &captured
}

func fetch(t *testing.T, source *RedisSource) []string {
	t.Helper()

	configs, err := source.FetchVendorConfigs(context.Background())
	if err != nil {
		t.Fatalf("expected a catalogue, got %v", err)
	}

	ids := make([]string, 0, len(configs))
	for _, config := range configs {
		ids = append(ids, config.ID)
	}
	return ids
}

// VCAT-13: the boot budget is 5 attempts, 2s apart. Every other test zeroes
// the delay, so without this the "2s apart" half would go unasserted.
func TestRedisSourceUsesTheSpecifiedBootRetryBudget(t *testing.T) {
	source := NewRedisSource(&stubReader{replies: []reply{absent()}}, DefaultKey, false)

	if source.bootAttempts != 5 {
		t.Errorf("expected 5 boot attempts, got %d", source.bootAttempts)
	}
	if source.bootRetryDelay != 2*time.Second {
		t.Errorf("expected the boot attempts 2s apart, got %s", source.bootRetryDelay)
	}
}

// VCAT-13: an absent key at boot is retried the whole budget, then the broker
// starts with an EMPTY pool rather than exiting — the next valid publish heals
// it with no human.
func TestRedisSourceRetriesAnAbsentKeyAtBootThenStartsEmpty(t *testing.T) {
	reader := &stubReader{replies: []reply{absent()}}
	source := newTestSource(t, reader, false)

	configs, err := source.FetchVendorConfigs(context.Background())
	if err != nil {
		t.Fatalf("an absent key must not fail the boot, got %v", err)
	}
	if len(configs) != 0 {
		t.Errorf("expected an empty pool, got %d vendors", len(configs))
	}
	if reader.calls != 5 {
		t.Errorf("expected 5 boot attempts, got %d", reader.calls)
	}
	if reader.keys[0] != DefaultKey {
		t.Errorf("expected the source to read %q, got %q", DefaultKey, reader.keys[0])
	}
}

// VCAT-13: an undecodable payload takes the SAME path as an absent key. A bad
// payload is usually a publisher on the wrong version, and the next valid
// publish fixes it.
func TestRedisSourceRetriesAnUndecodablePayloadAtBootThenStartsEmpty(t *testing.T) {
	reader := &stubReader{replies: []reply{{payload: `{"version":1,"surprise":true}`}}}
	source := newTestSource(t, reader, false)

	configs, err := source.FetchVendorConfigs(context.Background())
	if err != nil {
		t.Fatalf("an undecodable payload must not fail the boot, got %v", err)
	}
	if len(configs) != 0 {
		t.Errorf("expected an empty pool, got %d vendors", len(configs))
	}
	if reader.calls != 5 {
		t.Errorf("expected 5 boot attempts on an undecodable payload, got %d", reader.calls)
	}
}

// VCAT-13: the retry is there to absorb a race, so it stops the moment the
// catalogue appears.
func TestRedisSourceStopsRetryingOnceTheCatalogueAppears(t *testing.T) {
	reader := &stubReader{replies: []reply{
		absent(),
		absent(),
		payload(t, entry("vendor-a")),
	}}
	source := newTestSource(t, reader, false)

	if got := fetch(t, source); !slicesEqual(got, []string{"vendor-a"}) {
		t.Errorf("expected the published vendor, got %v", got)
	}
	if reader.calls != 3 {
		t.Errorf("expected the retry to stop on the third attempt, got %d calls", reader.calls)
	}
}

// VCAT-13: a transport error is NEVER retried and NEVER mistaken for an empty
// catalogue — it is the one failure that needs a human, so it surfaces as an
// error and the composition root makes it fatal.
func TestRedisSourceNeverRetriesATransportErrorAtBoot(t *testing.T) {
	reader := &stubReader{replies: []reply{{err: errTransport}}}
	source := newTestSource(t, reader, false)

	configs, err := source.FetchVendorConfigs(context.Background())
	if err == nil {
		t.Fatalf("expected a transport error to surface, got %d vendors", len(configs))
	}
	if !errors.Is(err, errTransport) {
		t.Errorf("expected the transport cause to survive, got %v", err)
	}
	if errors.Is(err, errCatalogueUnavailable) {
		t.Error("a transport error must never be reported as an absent catalogue")
	}
	if reader.calls != 1 {
		t.Errorf("expected exactly one attempt on a transport error, got %d", reader.calls)
	}
}

// VCAT-11 / VCAT-13: the budget is a BOOT budget. A refresh that cannot read
// fails immediately so the caller keeps the previous generation, instead of
// spending ten seconds discovering the same thing.
func TestRedisSourceDoesNotRetryOnARefresh(t *testing.T) {
	reader := &stubReader{replies: []reply{
		payload(t, entry("vendor-a")),
		absent(),
	}}
	source := newTestSource(t, reader, false)

	fetch(t, source)
	callsAfterBoot := reader.calls

	if _, err := source.FetchVendorConfigs(context.Background()); err == nil {
		t.Fatal("expected a refresh over an absent key to fail so the previous pool is kept")
	}
	if reader.calls-callsAfterBoot != 1 {
		t.Errorf("expected one attempt on a refresh, got %d", reader.calls-callsAfterBoot)
	}
}

// VCAT-19: the fake is appended to EVERY read. Injecting it only at boot would
// make it vanish at the first refresh, which is the bug this asserts against.
func TestRedisSourceAppendsTheFakeVendorToEveryRead(t *testing.T) {
	reader := &stubReader{replies: []reply{
		payload(t, entry("vendor-a")),
		payload(t, entry("vendor-b")),
	}}
	source := newTestSource(t, reader, true)

	if got := fetch(t, source); !slicesEqual(got, []string{"vendor-a", FakeVendorID}) {
		t.Errorf("boot: expected the published vendor plus the fake, got %v", got)
	}
	if got := fetch(t, source); !slicesEqual(got, []string{"vendor-b", FakeVendorID}) {
		t.Errorf("refresh: expected the fake to survive the refresh, got %v", got)
	}
}

// VCAT-19: with the flag off the fake stays out of the pool, or production
// would route real work to invented routes.
func TestRedisSourceOmitsTheFakeVendorWhenTheFlagIsOff(t *testing.T) {
	reader := &stubReader{replies: []reply{payload(t, entry("vendor-a"))}}

	if got := fetch(t, newTestSource(t, reader, false)); !slicesEqual(got, []string{"vendor-a"}) {
		t.Errorf("expected the fake to stay out of the pool, got %v", got)
	}
}

// VCAT-19: the flag beats the fatal. With it on, a transport error at boot
// degrades to the fake alone instead of exiting, so local development needs no
// infrastructure at all.
func TestRedisSourceServesTheFakeAloneWhenTheCatalogueCannotBeReadAtBoot(t *testing.T) {
	reader := &stubReader{replies: []reply{{err: errTransport}}}
	source := newTestSource(t, reader, true)

	configs, err := source.FetchVendorConfigs(context.Background())
	if err != nil {
		t.Fatalf("with the fake enabled the boot must not fail, got %v", err)
	}
	if len(configs) != 1 || configs[0].ID != FakeVendorID {
		t.Fatalf("expected the fake vendor alone, got %d vendors", len(configs))
	}
	if configs[0].Adapter == "" {
		t.Error("the injected fake must name an adapter, or it can never be dispatched")
	}
}

// VCAT-17: a catalogue whose vendors changed is logged with its publishedAt
// and its age. No threshold, no staleness warning — just the one line that
// answers "how old is this pool?".
func TestRedisSourceLogsAChangedCatalogueWithItsPublicationAge(t *testing.T) {
	captured := captureLogs(t)
	reader := &stubReader{replies: []reply{
		payload(t, entry("vendor-a")),
		payload(t, entry("vendor-a"), entry("vendor-b")),
	}}
	source := newTestSource(t, reader, false)

	fetch(t, source)
	captured.Reset()
	fetch(t, source)

	logged := captured.String()
	if !strings.Contains(logged, "the vendor catalogue changed") {
		t.Errorf("expected the change to be logged, got %q", logged)
	}
	if !strings.Contains(logged, "2026-08-26T14:03:11Z") {
		t.Errorf("expected the payload's publishedAt in the log, got %q", logged)
	}
	if !strings.Contains(logged, "ago") {
		t.Errorf("expected the catalogue's age in the log, got %q", logged)
	}
	if strings.Contains(strings.ToLower(logged), "stale") {
		t.Errorf("VCAT-17 forbids a staleness warning, got %q", logged)
	}
}

// VCAT-17: unchanged content says nothing. One line per real change is the
// whole budget; a line every interval would be noise.
func TestRedisSourceLogsNothingWhenTheCatalogueIsUnchanged(t *testing.T) {
	captured := captureLogs(t)
	reader := &stubReader{replies: []reply{payload(t, entry("vendor-a"))}}
	source := newTestSource(t, reader, false)

	fetch(t, source)
	captured.Reset()
	fetch(t, source)

	if logged := captured.String(); logged != "" {
		t.Errorf("expected an unchanged catalogue to log nothing, got %q", logged)
	}
}

// VCAT-18: an empty catalogue is logged distinctly, and the line reports the
// CATALOGUE — it fires even though the injected fake leaves the returned pool
// non-empty, so dev and production say the same thing about the same data.
func TestRedisSourceLogsAnEmptyCatalogueAsTheCatalogueNotThePool(t *testing.T) {
	captured := captureLogs(t)
	reader := &stubReader{replies: []reply{emptyPayload()}}
	source := newTestSource(t, reader, true)

	if got := fetch(t, source); !slicesEqual(got, []string{FakeVendorID}) {
		t.Fatalf("expected the fake to leave the pool non-empty, got %v", got)
	}

	logged := captured.String()
	if !strings.Contains(logged, "the published vendor catalogue is EMPTY") {
		t.Errorf("expected the empty catalogue to be logged distinctly, got %q", logged)
	}
	if !strings.Contains(logged, "0 vendors") {
		t.Errorf("expected the log to report the catalogue's own count, got %q", logged)
	}
}

func slicesEqual(got, want []string) bool {
	if len(got) != len(want) {
		return false
	}
	for i := range got {
		if got[i] != want[i] {
			return false
		}
	}
	return true
}
