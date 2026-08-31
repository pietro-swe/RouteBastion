/*
Package vendorcatalog serves the engine the vendor catalogue the Admin API
publishes to Redis.

The Admin API rewrites one key with the full provider snapshot on every
mutation and once at its own bootstrap; this package reads that key, decodes
it, and hands the result to the engine. There is no hand-written catalogue
here any more — only the development fake, gated by ENABLE_FAKE_VENDOR.
*/
package vendorcatalog

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"sync"
	"time"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
	"github.com/redis/go-redis/v9"
)

const (
	// DefaultKey is the single key the Admin API publishes to. The version
	// lives in the key name so two broker versions can coexist during a
	// rollout, and the full-snapshot rewrite means a deleted provider needs
	// no tombstone.
	DefaultKey = "vendorcatalog:v1"

	// bootReadAttempts and bootRetryDelay bound the boot-time wait for the
	// Admin API's own bootstrap publish. ~10s absorbs that race without
	// holding the container's health gate hostage (VCAT-13).
	bootReadAttempts = 5
	bootRetryDelay   = 2 * time.Second
)

// errCatalogueUnavailable marks the two conditions the boot retry absorbs:
// the key is absent, or its payload does not decode. Both heal on the next
// valid publish with no human involved, which is why neither is fatal. A
// transport error is NOT one of them — it never carries this sentinel, so it
// is never retried and never mistaken for an empty catalogue.
var errCatalogueUnavailable = errors.New("the vendor catalogue is absent or undecodable")

// CatalogueReader is the narrow slice of Redis this source needs. Depending on
// one method rather than on *redis.Client is what lets every test here run
// with no Redis server and no extra test dependency.
type CatalogueReader interface {
	// Get returns the value at key. It MUST return redis.Nil, unwrapped or
	// wrapped, when the key is absent — that sentinel is the only thing
	// separating "nothing published yet" from "the cache is unreachable".
	Get(ctx context.Context, key string) (string, error)
}

type redisReader struct {
	client *redis.Client
}

// NewRedisReader adapts a go-redis client to CatalogueReader. It is
// deliberately thin: it forwards Get and nothing else, so redis.Nil reaches
// the source intact.
func NewRedisReader(client *redis.Client) CatalogueReader {
	return &redisReader{client: client}
}

func (r *redisReader) Get(ctx context.Context, key string) (string, error) {
	return r.client.Get(ctx, key).Result()
}

// RedisSource implements engine.VendorConfigSource against the published key.
//
// The first read is the boot read and carries the boot budget; every later
// read is a refresh and fails fast, because a refresh that fails must leave
// the previous generation in place (VCAT-11) rather than spend ten seconds
// discovering the same thing.
type RedisSource struct {
	reader CatalogueReader
	key    string

	// lastVendors is the serialized vendors array of the generation in use.
	// The publisher guarantees it is byte-stable for identical content, so
	// comparing it is how a real change is told from a mere republish.
	lastVendors json.RawMessage

	bootAttempts   int
	bootRetryDelay time.Duration
	mu             sync.Mutex
	enableFake     bool
	booted         bool
}

func NewRedisSource(reader CatalogueReader, key string, enableFakeVendor bool) *RedisSource {
	return &RedisSource{
		reader:         reader,
		key:            key,
		enableFake:     enableFakeVendor,
		bootAttempts:   bootReadAttempts,
		bootRetryDelay: bootRetryDelay,
	}
}

func (s *RedisSource) FetchVendorConfigs(ctx context.Context) ([]*engine.VendorConfig, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	booting := !s.booted
	s.booted = true

	var (
		decoded *catalogue
		err     error
	)
	if booting {
		decoded, err = s.readAtBoot(ctx)
	} else {
		decoded, err = s.readOnce(ctx)
	}

	if err != nil {
		// The flag beats the fatal: running locally with no infrastructure is
		// the whole purpose of ENABLE_FAKE_VENDOR, so at boot ANY read
		// failure — transport included — degrades to the fake alone instead
		// of exiting. On a refresh the error propagates, and the caller keeps
		// the previous generation (VCAT-11).
		if booting && s.enableFake {
			log.Printf(
				"[Broker] could not read the vendor catalogue at boot (%v); "+
					"ENABLE_FAKE_VENDOR is on, continuing with the development fake alone",
				err,
			)
			return []*engine.VendorConfig{fakeVendorConfig()}, nil
		}
		return nil, err
	}

	s.logCatalogue(decoded)

	configs := decoded.Vendors
	if s.enableFake {
		configs = append(configs, fakeVendorConfig())
	}
	return configs, nil
}

// readAtBoot absorbs the race with the Admin API's bootstrap publish. An
// absent or undecodable payload is retried; a transport error is returned
// straight away, because it is the one failure that needs a human.
func (s *RedisSource) readAtBoot(ctx context.Context) (*catalogue, error) {
	var lastErr error

	for attempt := 1; attempt <= s.bootAttempts; attempt++ {
		decoded, err := s.readOnce(ctx)
		if err == nil {
			return decoded, nil
		}
		if !errors.Is(err, errCatalogueUnavailable) {
			return nil, err
		}

		lastErr = err
		if attempt == s.bootAttempts {
			break
		}

		log.Printf(
			"[Broker] the vendor catalogue is not readable yet (attempt %d/%d): %v",
			attempt, s.bootAttempts, err,
		)
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(s.bootRetryDelay):
		}
	}

	// The budget is spent and nothing valid was published. Starting empty is
	// deliberate: the next valid publish heals it with no human, whereas
	// exiting would let one publisher bug take down every broker that
	// restarts.
	log.Printf(
		"[Broker] gave up reading the vendor catalogue after %d attempts (%v); "+
			"starting with an EMPTY vendor pool — the next valid publish heals it",
		s.bootAttempts, lastErr,
	)
	return &catalogue{Vendors: []*engine.VendorConfig{}}, nil
}

// readOnce performs exactly one GET and one decode.
func (s *RedisSource) readOnce(ctx context.Context) (*catalogue, error) {
	payload, err := s.reader.Get(ctx, s.key)
	if err != nil {
		if errors.Is(err, redis.Nil) {
			return nil, fmt.Errorf("key %q is absent: %w", s.key, errCatalogueUnavailable)
		}
		return nil, fmt.Errorf("could not read key %q: %w", s.key, err)
	}

	decoded, err := decodeCatalogue([]byte(payload))
	if err != nil {
		return nil, fmt.Errorf("%w: %w", err, errCatalogueUnavailable)
	}
	return decoded, nil
}

// logCatalogue reports a catalogue whose content actually changed, with its
// publication time and age (VCAT-17). There is deliberately no threshold and
// no staleness warning: with mutation-only publishing, the age means "time
// since the last provider edit", so any threshold would fire on a healthy but
// quiet system. Unchanged content says nothing at all.
func (s *RedisSource) logCatalogue(decoded *catalogue) {
	if bytes.Equal(s.lastVendors, decoded.VendorsRaw) {
		return
	}
	s.lastVendors = decoded.VendorsRaw

	// This line describes the CATALOGUE as published, not the pool the engine
	// ends up with: it fires even when the injected fake leaves that pool
	// non-empty, so dev and production say the same thing about the same
	// data, and an empty pool is never read as "everyone was filtered out".
	if len(decoded.Vendors) == 0 {
		log.Printf(
			"[Broker] the published vendor catalogue is EMPTY: it lists 0 vendors "+
				"(published at %s, %s ago). This is the catalogue as published, "+
				"not the result of filtering",
			decoded.PublishedAt.Format(time.RFC3339), ageOf(decoded.PublishedAt),
		)
		return
	}

	log.Printf(
		"[Broker] the vendor catalogue changed: %d vendors (published at %s, %s ago)",
		len(decoded.Vendors), decoded.PublishedAt.Format(time.RFC3339), ageOf(decoded.PublishedAt),
	)
}

func ageOf(publishedAt time.Time) time.Duration {
	return time.Since(publishedAt).Round(time.Second)
}
