package snapshot

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/redis/go-redis/v9"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

// emptyObjectSHA256 is sha256("{}"), stated independently of the code under
// test so the digest assertion cannot pass by recomputing whatever the
// implementation happened to hash.
const emptyObjectSHA256 = "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a"

// entry builds a complete, valid wire entry. Tests mutate the copy they get.
func entry(id, adapter string) map[string]any {
	return map[string]any{
		"id":                     id,
		"name":                   "Vendor " + id,
		"adapter":                adapter,
		"connectionMethod":       "HTTP",
		"connectionUrl":          "https://" + id + ".example",
		"supportsAsync":          false,
		"supportsTextualAddress": true,
		"maxSyncWaypoints":       25,
		"maxAsyncWaypoints":      0,
		"priceType":              "PER_REQUEST",
		"price":                  1.5,
		"sla":                    99.9,
		"securityCertificates":   []string{"SOC2"},
	}
}

func envelopeOf(t *testing.T, entries ...map[string]any) []byte {
	t.Helper()

	raw, err := json.Marshal(map[string]any{
		"version":     1,
		"publishedAt": "2026-08-26T14:03:11.482Z",
		"vendors":     entries,
	})
	if err != nil {
		t.Fatalf("could not build the test envelope: %v", err)
	}
	return raw
}

// write puts the two files on disk and returns their paths.
func write(t *testing.T, catalogue []byte, telemetry string) (string, string) {
	t.Helper()

	dir := t.TempDir()
	cataloguePath := filepath.Join(dir, "catalogue.json")
	telemetryPath := filepath.Join(dir, "telemetry.json")

	if err := os.WriteFile(cataloguePath, catalogue, 0o600); err != nil {
		t.Fatalf("could not write the catalogue: %v", err)
	}
	if err := os.WriteFile(telemetryPath, []byte(telemetry), 0o600); err != nil {
		t.Fatalf("could not write the telemetry seed: %v", err)
	}
	return cataloguePath, telemetryPath
}

func loadTwoVendors(t *testing.T, telemetry string) *Snapshot {
	t.Helper()

	catalogue := envelopeOf(t,
		entry("vendor-a", "google-routes"),
		entry("vendor-b", "google-fleet-routing"),
	)
	cataloguePath, telemetryPath := write(t, catalogue, telemetry)

	snapshot, err := Load(cataloguePath, telemetryPath)
	if err != nil {
		t.Fatalf("Load failed: %v", err)
	}
	return snapshot
}

func TestLoadReportsTheDigestOfEachFileSeparately(t *testing.T) {
	snapshot := loadTwoVendors(t, "{}")

	if snapshot.TelemetrySHA256 != emptyObjectSHA256 {
		t.Errorf(
			"TelemetrySHA256 = %q, want sha256(\"{}\") = %q",
			snapshot.TelemetrySHA256, emptyObjectSHA256,
		)
	}
	if snapshot.CatalogueSHA256 == snapshot.TelemetrySHA256 {
		t.Error("CatalogueSHA256 equals TelemetrySHA256 — the two files were hashed as one")
	}
	if len(snapshot.CatalogueSHA256) != 64 {
		t.Errorf("CatalogueSHA256 = %q, want 64 hex characters", snapshot.CatalogueSHA256)
	}
}

func TestReaderServesTheCatalogueAndNeverReportsAnAbsentKey(t *testing.T) {
	snapshot := loadTwoVendors(t, "{}")

	payload, err := snapshot.Reader().Get(context.Background(), CatalogueKey)
	if err != nil {
		t.Fatalf("Get returned an error: %v", err)
	}
	if errors.Is(err, redis.Nil) {
		t.Fatal("Get reported redis.Nil, which RedisSource absorbs as 'nothing published yet'")
	}
	if payload != string(snapshot.catalogueBytes) {
		t.Errorf("Get returned %q, want the loaded catalogue bytes", payload)
	}
}

func TestLoadFailsWhenTheCatalogueFileIsMissing(t *testing.T) {
	_, telemetryPath := write(t, envelopeOf(t, entry("vendor-a", "google-routes")), "{}")
	missing := filepath.Join(t.TempDir(), "absent.json")

	_, err := Load(missing, telemetryPath)
	if err == nil {
		t.Fatal("Load succeeded with an absent catalogue file, want an error")
	}
	if !strings.Contains(err.Error(), missing) {
		t.Errorf("error %q does not name the missing path %q", err, missing)
	}
}

func TestLoadFailsWhenTheTelemetryFileIsMissing(t *testing.T) {
	cataloguePath, _ := write(t, envelopeOf(t, entry("vendor-a", "google-routes")), "{}")
	missing := filepath.Join(t.TempDir(), "absent.json")

	_, err := Load(cataloguePath, missing)
	if err == nil {
		t.Fatal("Load succeeded with an absent telemetry file, want an error")
	}
	if !strings.Contains(err.Error(), missing) {
		t.Errorf("error %q does not name the missing path %q", err, missing)
	}
}

func TestLoadReportsAnEmptyCatalogueAsTheCatalogueNotThePool(t *testing.T) {
	cataloguePath, telemetryPath := write(t, envelopeOf(t), "{}")

	_, err := Load(cataloguePath, telemetryPath)
	if err == nil {
		t.Fatal("Load succeeded on a catalogue listing no vendors, want an error")
	}
	if !strings.Contains(err.Error(), "lists no vendors") {
		t.Errorf("error %q does not say the catalogue lists no vendors", err)
	}
}

func TestLoadReportsAPoolEmptiedByFailedDecodesAsTheDecodeNotTheCatalogue(t *testing.T) {
	undecodable := entry("vendor-a", "google-routes")
	undecodable["priceType"] = "NOT_A_PRICE_TYPE"

	cataloguePath, telemetryPath := write(t, envelopeOf(t, undecodable), "{}")

	_, err := Load(cataloguePath, telemetryPath)
	if err == nil {
		t.Fatal("Load succeeded on a catalogue whose only vendor failed to decode, want an error")
	}
	if !strings.Contains(err.Error(), "failed to decode") {
		t.Errorf("error %q does not say the vendors failed to decode", err)
	}
}

func TestLoadRefusesAVendorOnTheFakeAdapter(t *testing.T) {
	catalogue := envelopeOf(t,
		entry("vendor-a", "google-routes"),
		entry("invented", "fake"),
	)
	cataloguePath, telemetryPath := write(t, catalogue, "{}")

	_, err := Load(cataloguePath, telemetryPath)
	if err == nil {
		t.Fatal("Load accepted a vendor on the fake adapter, want an error")
	}
	if !strings.Contains(err.Error(), "invented") {
		t.Errorf("error %q does not name the offending vendor", err)
	}
}

func TestVendorIDsReturnsTheDecodedPool(t *testing.T) {
	snapshot := loadTwoVendors(t, "{}")

	got := snapshot.VendorIDs()
	want := []string{"vendor-a", "vendor-b"}

	if len(got) != len(want) {
		t.Fatalf("VendorIDs() = %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("VendorIDs() = %v, want %v", got, want)
		}
	}
}

// TestSeedGivesASampleOnlyToTheSeededVendor pins AD-016 end to end: the seeded
// vendor is scored on its observed latency, and the unseeded one is excluded
// from the min/max scale and scored neutral (0.5) rather than as a zero, which
// would otherwise make it look like the fastest vendor in the pool.
func TestSeedGivesASampleOnlyToTheSeededVendor(t *testing.T) {
	snapshot := loadTwoVendors(t, `{"vendor-a": {"latencyMs": 100}}`)

	selector := engine.NewEngine(snapshot.Source(), nil)
	if err := selector.Initialize(context.Background()); err != nil {
		t.Fatalf("Initialize failed: %v", err)
	}
	snapshot.Seed(selector)

	_, trace, err := selector.SelectMostSuitableVendor(context.Background(), engine.SelectVendorInput{
		Weights:        engine.Weights{Latency: 1},
		WaypointsCount: 5,
	})
	if err != nil {
		t.Fatalf("SelectMostSuitableVendor failed: %v", err)
	}

	scores := map[string]engine.CandidateScore{}
	for _, score := range trace.Scores {
		scores[score.VendorID] = score
	}

	seeded := scores["vendor-a"]
	if seeded.LatencyMs != 100 {
		t.Errorf("seeded vendor LatencyMs = %v, want 100", seeded.LatencyMs)
	}
	if seeded.NormalizedLatency != 1 {
		t.Errorf("seeded vendor NormalizedLatency = %v, want 1", seeded.NormalizedLatency)
	}

	unseeded := scores["vendor-b"]
	if unseeded.LatencyMs != 0 {
		t.Errorf("unseeded vendor LatencyMs = %v, want 0 (no sample recorded)", unseeded.LatencyMs)
	}
	if unseeded.NormalizedLatency != 0.5 {
		t.Errorf(
			"unseeded vendor NormalizedLatency = %v, want the 0.5 neutral score of AD-016",
			unseeded.NormalizedLatency,
		)
	}
}

// TestSeedLeavesAnAbsentCriterionWithoutASample separates the two states the
// pointer fields exist to keep apart: seeding latency alone must NOT record a
// hop sample, or "not seeded" would silently become "observed 0 hops".
func TestSeedLeavesAnAbsentCriterionWithoutASample(t *testing.T) {
	snapshot := loadTwoVendors(t, `{"vendor-a": {"latencyMs": 100}, "vendor-b": {"latencyMs": 200}}`)

	selector := engine.NewEngine(snapshot.Source(), nil)
	if err := selector.Initialize(context.Background()); err != nil {
		t.Fatalf("Initialize failed: %v", err)
	}
	snapshot.Seed(selector)

	_, trace, err := selector.SelectMostSuitableVendor(context.Background(), engine.SelectVendorInput{
		Weights:        engine.Weights{NetworkHops: 1},
		WaypointsCount: 5,
	})
	if err != nil {
		t.Fatalf("SelectMostSuitableVendor failed: %v", err)
	}

	for _, score := range trace.Scores {
		if score.NormalizedNetworkHops != 0.5 {
			t.Errorf(
				"vendor %q NormalizedNetworkHops = %v, want the 0.5 neutral score — no hop sample was seeded",
				score.VendorID, score.NormalizedNetworkHops,
			)
		}
	}
}

// paperPoolDir holds the pool the paper's numbers come from. It lives outside
// this package because the experiment binary reads it at runtime; the test
// reads it by relative path, the same way the catalogue decoder's golden test
// reaches the shared wire fixture.
const paperPoolDir = "../../../tests/experiments/snapshots/"

// TestThePaperPoolDecodesIntoTheProfilesTheExperimentsAssume is the golden
// check on the committed fixture. The two providers' capabilities are the
// whole premise of the coverage experiment, so a silent edit to either must
// fail here rather than surface as a different result in the paper.
func TestThePaperPoolDecodesIntoTheProfilesTheExperimentsAssume(t *testing.T) {
	loaded, err := Load(
		paperPoolDir+"paper-pool.catalogue.json",
		paperPoolDir+"paper-pool.telemetry.json",
	)
	if err != nil {
		t.Fatalf("the paper pool does not load: %v", err)
	}

	vendors := map[string]*engine.VendorConfig{}
	for _, vendor := range loaded.Vendors() {
		vendors[vendor.ID] = vendor
	}

	if len(vendors) != 2 {
		t.Fatalf("the pool holds %d vendors, want 2", len(vendors))
	}

	routes, present := vendors["google-routes"]
	if !present {
		t.Fatal("google-routes is missing from the pool")
	}
	if !routes.SupportsTextualAddress {
		t.Error("google-routes must accept textual addresses (AD-026)")
	}
	if routes.MaxSyncWaypoints != 25 {
		t.Errorf("google-routes MaxSyncWaypoints = %d, want the documented 25", routes.MaxSyncWaypoints)
	}
	if routes.PriceType != engine.PerRequest {
		t.Error("google-routes is billed per request, not per waypoint")
	}
	if routes.Price != 0.01 {
		t.Errorf("google-routes Price = %v, want 0.01 (USD 10.00 per 1000, Pro SKU)", routes.Price)
	}

	fleet, present := vendors["google-fleet-routing"]
	if !present {
		t.Fatal("google-fleet-routing is missing from the pool")
	}
	if fleet.SupportsTextualAddress {
		t.Error("google-fleet-routing cannot express a textual address (AD-026)")
	}
	if fleet.MaxSyncWaypoints <= routes.MaxSyncWaypoints {
		t.Errorf(
			"google-fleet-routing MaxSyncWaypoints = %d, want more than google-routes' %d — the asymmetry is the premise",
			fleet.MaxSyncWaypoints, routes.MaxSyncWaypoints,
		)
	}
	if fleet.PriceType != engine.PerWaypoint {
		t.Error("google-fleet-routing is billed per shipment, which is per waypoint")
	}
	if fleet.Price != 0.01 {
		t.Errorf("google-fleet-routing Price = %v, want 0.01 (USD 10.00 per 1000, Single Vehicle SKU)", fleet.Price)
	}

	for _, vendor := range loaded.Vendors() {
		if vendor.SLA != 99.9 {
			t.Errorf("%s SLA = %v, want the 99.9 the Maps Platform SLA commits to", vendor.ID, vendor.SLA)
		}
	}
}

// TestThePaperPoolSeedsLatencyButNeverHops pins the honesty rule the fixture
// rests on: latency is a declared synthetic parameter, while hops has no
// producer anywhere in production, so seeding a hop value would be inventing a
// measurement.
func TestThePaperPoolSeedsLatencyButNeverHops(t *testing.T) {
	loaded, err := Load(
		paperPoolDir+"paper-pool.catalogue.json",
		paperPoolDir+"paper-pool.telemetry.json",
	)
	if err != nil {
		t.Fatalf("the paper pool does not load: %v", err)
	}

	for _, vendorID := range loaded.VendorIDs() {
		seed, listed := loaded.Telemetry[vendorID]
		if !listed {
			t.Errorf("%s has no telemetry seed; the weight sweep would degenerate without one", vendorID)
			continue
		}
		if seed.LatencyMs == nil {
			t.Errorf("%s has no seeded latency", vendorID)
		}
		if seed.NetworkHops != nil {
			t.Errorf(
				"%s seeds networkHops = %v; nothing in production feeds ObserveNetworkHops, so any value would be invented",
				vendorID, *seed.NetworkHops,
			)
		}
	}

	if *loaded.Telemetry["google-routes"].LatencyMs >= *loaded.Telemetry["google-fleet-routing"].LatencyMs {
		t.Error("the seeded latencies must differ, or latency cannot discriminate and the sweep degenerates")
	}
}
