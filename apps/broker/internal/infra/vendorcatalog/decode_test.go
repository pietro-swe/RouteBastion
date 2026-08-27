package vendorcatalog

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	vendorrouter "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/vendor_router"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

// goldenFixturePath is the wire contract both languages read and neither
// generates. It lives outside the Go module, so go:embed cannot reach it and
// the test reads it at runtime.
const goldenFixturePath = "../../../../packages/contracts/vendorcatalog/v1.example.json"

const goodVendorID = "vendor-good"

// entry builds a complete, valid wire entry. Tests mutate the copy they get.
func entry(id string) map[string]any {
	return map[string]any{
		"id":                     id,
		"name":                   "Vendor " + id,
		"adapter":                "google-routes",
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
	return marshal(t, map[string]any{
		"version":     1,
		"publishedAt": "2026-08-26T14:03:11.482Z",
		"vendors":     entries,
	})
}

func marshal(t *testing.T, value any) []byte {
	t.Helper()

	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatalf("could not build the test payload: %v", err)
	}
	return raw
}

func decodedIDs(t *testing.T, payload []byte) []string {
	t.Helper()

	got, err := decodeCatalogue(payload)
	if err != nil {
		t.Fatalf("expected the catalogue to decode, got %v", err)
	}

	ids := make([]string, 0, len(got.Vendors))
	for _, vendor := range got.Vendors {
		ids = append(ids, vendor.ID)
	}
	return ids
}

// VCAT-09: the envelope is strict. A field the broker does not know there
// means the publisher is speaking a different shape, so the whole read fails
// and VCAT-11 keeps the previous generation.
func TestDecodeCatalogueFailsOnAnUnknownEnvelopeField(t *testing.T) {
	payload := marshal(t, map[string]any{
		"version":       1,
		"publishedAt":   "2026-08-26T14:03:11.482Z",
		"vendors":       []map[string]any{entry(goodVendorID)},
		"checksum":      "deadbeef",
		"unknownToThis": true,
	})

	got, err := decodeCatalogue(payload)
	if err == nil {
		t.Fatalf("expected the whole read to fail, got %d vendors", len(got.Vendors))
	}
}

// VCAT-09 / VCAT-12: the entries are drop-tolerant. An unknown field on ONE
// vendor costs that vendor, not the catalogue.
func TestDecodeCatalogueDropsOnlyTheEntryCarryingAnUnknownField(t *testing.T) {
	logs := captureLogs(t)

	unknownField := entry("vendor-unknown-field")
	unknownField["carbonNeutral"] = true

	ids := decodedIDs(t, envelopeOf(t, unknownField, entry(goodVendorID)))

	if !reflect.DeepEqual(ids, []string{goodVendorID}) {
		t.Errorf("expected only %q to survive, got %v", goodVendorID, ids)
	}
	// VCAT-12 says dropped "with its id logged". A silent drop takes a vendor
	// out of routing with nothing to diagnose it by, which is the whole
	// reason the drop is tolerated instead of failing the catalogue.
	if !strings.Contains(logs.String(), "vendor-unknown-field") {
		t.Errorf("expected the drop to name the dropped vendor, got %q", logs.String())
	}
}

// VCAT-08: a field whose absence would make the vendor look BETTER than it is
// rejects that vendor rather than defaulting it. price is the sharpest case —
// absent must not decode to 0, which wins the price weight outright.
func TestDecodeCatalogueRejectsAVendorMissingAFavourableField(t *testing.T) {
	for _, field := range []string{"id", "adapter", "price", "priceType"} {
		t.Run("missing "+field, func(t *testing.T) {
			broken := entry("vendor-broken")
			delete(broken, field)

			ids := decodedIDs(t, envelopeOf(t, broken, entry(goodVendorID)))

			if !reflect.DeepEqual(ids, []string{goodVendorID}) {
				t.Errorf(
					"expected the vendor missing %q to be rejected and %q kept, got %v",
					field, goodVendorID, ids,
				)
			}
		})
	}
}

// A price of 0 is a legitimate published value (the development fake costs
// nothing), so it must survive the absent-price rejection above.
func TestDecodeCatalogueKeepsAVendorPricedAtZero(t *testing.T) {
	free := entry("vendor-free")
	free["price"] = 0

	got, err := decodeCatalogue(envelopeOf(t, free))
	if err != nil {
		t.Fatalf("expected the catalogue to decode, got %v", err)
	}
	if len(got.Vendors) != 1 {
		t.Fatalf("expected the free vendor to be kept, got %d vendors", len(got.Vendors))
	}
	if got.Vendors[0].Price != 0 {
		t.Errorf("expected a price of 0, got %v", got.Vendors[0].Price)
	}
}

// VCAT-10: an enum-valued field carrying an unknown key is a decode failure
// for that entry — the lookup's `ok` decides, never a fall-through.
func TestDecodeCatalogueRejectsAVendorWithAnUnknownEnumKey(t *testing.T) {
	for field, value := range map[string]string{
		"connectionMethod": "SMOKE_SIGNALS",
		"priceType":        "PER_MOON_PHASE",
	} {
		t.Run("unknown "+field, func(t *testing.T) {
			broken := entry("vendor-broken")
			broken[field] = value

			ids := decodedIDs(t, envelopeOf(t, broken, entry(goodVendorID)))

			if !reflect.DeepEqual(ids, []string{goodVendorID}) {
				t.Errorf(
					"expected the vendor with %s=%q to be rejected and %q kept, got %v",
					field, value, goodVendorID, ids,
				)
			}
		})
	}
}

// VCAT-12: an unknown CERTIFICATE key is the one tolerance that keeps the
// vendor — holding fewer certificates gets it filtered out more often, never
// less, so the failure mode is fail-closed.
func TestDecodeCatalogueDropsAnUnknownCertificateAndKeepsTheVendor(t *testing.T) {
	logs := captureLogs(t)

	partial := entry("vendor-partial-certs")
	partial["securityCertificates"] = []string{"ISO_IEC_27001", "ISO_IEC_9001", "SOC2"}

	got, err := decodeCatalogue(envelopeOf(t, partial))
	if err != nil {
		t.Fatalf("expected the catalogue to decode, got %v", err)
	}
	if len(got.Vendors) != 1 {
		t.Fatalf("expected the vendor to be kept, got %d vendors", len(got.Vendors))
	}

	want := []engine.SecurityCertificate{engine.ISO_IEC_27001, engine.SOC2}
	if !reflect.DeepEqual(got.Vendors[0].SecurityCertificates, want) {
		t.Errorf(
			"expected the unknown certificate dropped and the known ones kept (%v), got %v",
			want, got.Vendors[0].SecurityCertificates,
		)
	}
	// The vendor keeps routing with fewer certificates than the Admin API
	// published, so the log is the only trace that anything was lost.
	if !strings.Contains(logs.String(), "ISO_IEC_9001") {
		t.Errorf("expected the dropped certificate to be named, got %q", logs.String())
	}
	if !strings.Contains(logs.String(), "vendor-partial-certs") {
		t.Errorf("expected the drop to name the vendor holding it, got %q", logs.String())
	}
}

// VCAT-08 / VCAT-10: every enumeration starts at 1, so 0 is a member of none
// of them. This is the sensor: feed the decoder every shape that would make a
// sloppy decoder emit a zero, and assert no zero ever reaches a VendorConfig.
func TestDecodeCatalogueNeverProducesAZeroValuedEnum(t *testing.T) {
	missingPriceType := entry("vendor-no-price-type")
	delete(missingPriceType, "priceType")

	missingMethod := entry("vendor-no-method")
	delete(missingMethod, "connectionMethod")

	missingCertificates := entry("vendor-no-certificates")
	delete(missingCertificates, "securityCertificates")

	unknownCertificate := entry("vendor-unknown-certificate")
	unknownCertificate["securityCertificates"] = []string{"NOT_A_CERTIFICATE"}

	payload := envelopeOf(t,
		missingPriceType,
		missingMethod,
		missingCertificates,
		unknownCertificate,
		entry(goodVendorID),
	)

	got, err := decodeCatalogue(payload)
	if err != nil {
		t.Fatalf("expected the catalogue to decode, got %v", err)
	}
	if len(got.Vendors) == 0 {
		t.Fatal("expected at least one vendor to survive, so the assertions below can run")
	}

	for _, vendor := range got.Vendors {
		if vendor.PriceType == engine.PriceType(0) {
			t.Errorf("vendor %q decoded to PriceType(0), which is not a price type", vendor.ID)
		}
		if vendor.ConnectionMethod == engine.ConnectionMethod(0) {
			t.Errorf(
				"vendor %q decoded to ConnectionMethod(0), which is not a connection method",
				vendor.ID,
			)
		}
		for _, certificate := range vendor.SecurityCertificates {
			if certificate == engine.SecurityCertificate(0) {
				t.Errorf(
					"vendor %q holds SecurityCertificate(0), which is not a certificate",
					vendor.ID,
				)
			}
		}
	}
}

// VCAT-24 / VCAT-20: the golden fixture is the wire contract. It is
// hand-written and generated by neither side, so a field rename or a lookup
// written as an integer id on the publisher turns this red.
func TestDecodeCatalogueMatchesTheGoldenFixture(t *testing.T) {
	payload, err := os.ReadFile(goldenFixturePath)
	if err != nil {
		t.Fatalf("could not read the golden fixture at %s: %v", goldenFixturePath, err)
	}

	got, err := decodeCatalogue(payload)
	if err != nil {
		t.Fatalf("expected the golden fixture to decode, got %v", err)
	}

	wantPublishedAt := time.Date(2026, time.August, 26, 14, 3, 11, 482_000_000, time.UTC)
	if !got.PublishedAt.Equal(wantPublishedAt) {
		t.Errorf("publishedAt: want %s, got %s", wantPublishedAt, got.PublishedAt)
	}

	want := []*engine.VendorConfig{
		{
			ID:                     "0198f3c1-6f5e-7a10-9b22-4c1d8e2f0a77",
			Name:                   "Google Maps Routes",
			Adapter:                vendorrouter.AdapterGoogleRoutes,
			ConnectionMethod:       engine.ProtocolBuffers,
			ConnectionURL:          "routes.googleapis.com:443",
			SupportsAsync:          false,
			SupportsTextualAddress: true,
			MaxSyncWaypoints:       25,
			MaxAsyncWaypoints:      0,
			PriceType:              engine.PerWaypoint,
			Price:                  0.005,
			SLA:                    99.9,
			SecurityCertificates: []engine.SecurityCertificate{
				engine.ISO_IEC_27001, engine.SOC2,
			},
		},
		{
			ID:                     "0198f3c2-8a1b-7c40-8d55-2e9f7b3c1d04",
			Name:                   "Google Cloud Fleet Routing",
			Adapter:                vendorrouter.AdapterGoogleFleetRouting,
			ConnectionMethod:       engine.Http,
			ConnectionURL:          "https://cloudoptimization.googleapis.com",
			SupportsAsync:          true,
			SupportsTextualAddress: false,
			MaxSyncWaypoints:       250,
			MaxAsyncWaypoints:      5000,
			PriceType:              engine.PerRequest,
			Price:                  12.5,
			SLA:                    99.95,
			SecurityCertificates: []engine.SecurityCertificate{
				engine.FedRAMP, engine.ISO_IEC_27001, engine.PCI_DSS, engine.SOC2,
			},
		},
		{
			ID:                     "0198f3c3-1d2e-7f88-a011-63b4c5d6e7f8",
			Name:                   "Fake Route Optimizer",
			Adapter:                vendorrouter.AdapterFake,
			ConnectionMethod:       engine.Http,
			ConnectionURL:          "http://fake-vendor:8080",
			SupportsAsync:          false,
			SupportsTextualAddress: false,
			MaxSyncWaypoints:       10,
			MaxAsyncWaypoints:      0,
			PriceType:              engine.PerRequest,
			Price:                  0,
			SLA:                    100,
			SecurityCertificates:   []engine.SecurityCertificate{},
		},
	}

	if len(got.Vendors) != len(want) {
		t.Fatalf("expected %d vendors in the fixture, got %d", len(want), len(got.Vendors))
	}
	for i, wantVendor := range want {
		if !reflect.DeepEqual(got.Vendors[i], wantVendor) {
			t.Errorf("vendor %d:\n want %+v\n  got %+v", i, *wantVendor, *got.Vendors[i])
		}
	}
}
