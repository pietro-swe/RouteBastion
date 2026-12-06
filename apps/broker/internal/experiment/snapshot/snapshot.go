// Package snapshot loads the vendor pool an experiment runs against.
//
// The pool is read from a file rather than from Redis, but it is decoded by
// the SAME decoder production uses (AD-043): the catalogue bytes are served
// through a vendorcatalog.CatalogueReader, so a snapshot that would not decode
// in production does not decode here either.
//
// Telemetry lives in a SEPARATE file on purpose. The published envelope is
// decoded with DisallowUnknownFields, so an extra key inside it would break the
// production decoder — and keeping the seed outside the catalogue is also what
// keeps it visible that those latency and hop figures are synthetic, never
// observed.
package snapshot

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"

	vendorrouter "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/vendor_router"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/vendorcatalog"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

// CatalogueKey matches the key production publishes under. The file reader
// ignores it, but passing the real one keeps the source configured exactly as
// it is in the broker.
const CatalogueKey = "vendorcatalog:v1"

// VendorTelemetry is the synthetic runtime seed for one vendor.
//
// Both fields are pointers because absent and zero are different states, and
// the difference is the whole point: an absent criterion leaves the vendor with
// no sample, which AD-016 scores as neutral rather than as a zero. A plain
// float64 would silently turn "not seeded" into "observed 0 ms".
type VendorTelemetry struct {
	LatencyMs   *float64 `json:"latencyMs"`
	NetworkHops *float64 `json:"networkHops"`
}

// Snapshot is one loaded, validated pool plus the telemetry seed that goes
// with it.
type Snapshot struct {
	Telemetry map[string]VendorTelemetry

	CatalogueSHA256 string
	TelemetrySHA256 string

	catalogueBytes []byte
	vendors        []*engine.VendorConfig
}

// fileReader serves catalogue bytes already held in memory.
//
// It can never return redis.Nil: the bytes were read and decoded by Load, so
// "the key is absent" is not a state that reaches here. That matters because
// redis.Nil is the one sentinel RedisSource treats as "nothing published yet"
// and absorbs with a boot retry — a missing snapshot must fail loudly at Load
// instead of quietly producing an empty pool.
type fileReader struct {
	payload string
}

func (r fileReader) Get(context.Context, string) (string, error) {
	return r.payload, nil
}

// Load reads both files, decodes the catalogue through the production decoder
// and validates the resulting pool.
func Load(cataloguePath, telemetryPath string) (*Snapshot, error) {
	catalogueBytes, err := os.ReadFile(cataloguePath)
	if err != nil {
		return nil, fmt.Errorf("could not read the catalogue at %q: %w", cataloguePath, err)
	}

	telemetryBytes, err := os.ReadFile(telemetryPath)
	if err != nil {
		return nil, fmt.Errorf("could not read the telemetry seed at %q: %w", telemetryPath, err)
	}

	var telemetry map[string]VendorTelemetry
	if err := json.Unmarshal(telemetryBytes, &telemetry); err != nil {
		return nil, fmt.Errorf("could not decode the telemetry seed at %q: %w", telemetryPath, err)
	}

	snapshot := &Snapshot{
		catalogueBytes:  catalogueBytes,
		CatalogueSHA256: sum(catalogueBytes),
		TelemetrySHA256: sum(telemetryBytes),
		Telemetry:       telemetry,
	}

	source := vendorcatalog.NewRedisSource(snapshot.Reader(), CatalogueKey, false)

	vendors, err := source.FetchVendorConfigs(context.Background())
	if err != nil {
		return nil, fmt.Errorf("could not decode the catalogue at %q: %w", cataloguePath, err)
	}

	if err := validate(catalogueBytes, vendors); err != nil {
		return nil, err
	}

	snapshot.vendors = vendors
	return snapshot, nil
}

// validate separates the two ways a run can end up with nothing to select
// from, because they call for different fixes: an empty catalogue is a file
// that lists no vendors, while an empty pool is a file whose vendors all
// failed to decode. Reporting either as "0% coverage" would be a silent
// result rather than an error.
func validate(catalogueBytes []byte, vendors []*engine.VendorConfig) error {
	if len(vendors) == 0 {
		published, err := publishedCount(catalogueBytes)
		if err != nil {
			return err
		}
		if published == 0 {
			return fmt.Errorf("the catalogue lists no vendors")
		}
		return fmt.Errorf("all %d vendors in the catalogue failed to decode", published)
	}

	for _, vendor := range vendors {
		if vendor.Adapter == vendorrouter.AdapterFake {
			return fmt.Errorf(
				"vendor %q uses the %q adapter, which serves invented routes and must not enter an experiment",
				vendor.ID, vendorrouter.AdapterFake,
			)
		}
	}

	return nil
}

// publishedCount counts the entries the envelope carries, without decoding
// them — it exists only to tell an empty catalogue from one that decoded to
// nothing.
func publishedCount(catalogueBytes []byte) (int, error) {
	var envelope struct {
		Vendors []json.RawMessage `json:"vendors"`
	}
	if err := json.Unmarshal(catalogueBytes, &envelope); err != nil {
		return 0, fmt.Errorf("could not count the vendors in the catalogue: %w", err)
	}
	return len(envelope.Vendors), nil
}

// Reader serves the loaded catalogue bytes as a vendorcatalog.CatalogueReader.
func (s *Snapshot) Reader() vendorcatalog.CatalogueReader {
	return fileReader{payload: string(s.catalogueBytes)}
}

// Source builds a fresh engine.VendorConfigSource over this snapshot.
func (s *Snapshot) Source() engine.VendorConfigSource {
	return vendorcatalog.NewRedisSource(s.Reader(), CatalogueKey, false)
}

// Vendors returns the decoded pool. The configs are the production decoder's
// output and are treated as immutable, exactly as the engine treats them.
func (s *Snapshot) Vendors() []*engine.VendorConfig {
	return s.vendors
}

// VendorIDs returns the ids of the decoded pool, in catalogue order.
func (s *Snapshot) VendorIDs() []string {
	ids := make([]string, 0, len(s.vendors))
	for _, vendor := range s.vendors {
		ids = append(ids, vendor.ID)
	}
	return ids
}

// Seed applies the synthetic telemetry to an engine.
//
// It MUST run after the engine has been initialized: ObserveLatency returns
// early for a vendor with no runtime entry, and Refresh is what creates those
// entries. Seeding first would be silently discarded.
//
// A vendor absent from the seed, or a criterion absent from its entry, is left
// with no sample on purpose — that is the state AD-016 scores as neutral, and
// experiments need to be able to exercise it.
func (s *Snapshot) Seed(target *engine.Engine) {
	for vendorID, telemetry := range s.Telemetry {
		if telemetry.LatencyMs != nil {
			target.ObserveLatency(vendorID, *telemetry.LatencyMs)
		}
		if telemetry.NetworkHops != nil {
			target.ObserveNetworkHops(vendorID, *telemetry.NetworkHops)
		}
	}
}

func sum(payload []byte) string {
	digest := sha256.Sum256(payload)
	return hex.EncodeToString(digest[:])
}
