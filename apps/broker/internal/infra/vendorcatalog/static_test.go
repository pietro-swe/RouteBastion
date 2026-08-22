package vendorcatalog

import (
	"context"
	"testing"

	vendorrouter "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/vendor_router"
)

func adapters(t *testing.T, enableFake bool) map[string]bool {
	t.Helper()

	configs, err := NewStaticSource(enableFake).FetchVendorConfigs(context.Background())
	if err != nil {
		t.Fatalf("expected a catalogue, got %v", err)
	}

	found := make(map[string]bool, len(configs))
	for _, config := range configs {
		if config.ID == "" || config.Adapter == "" {
			t.Errorf("vendor %q has an empty ID or Adapter", config.Name)
		}
		if found[config.Adapter] {
			t.Errorf("adapter %q appears twice", config.Adapter)
		}
		found[config.Adapter] = true
	}
	return found
}

func TestStaticSourceAlwaysServesBothGoogleVendors(t *testing.T) {
	got := adapters(t, false)

	if !got[vendorrouter.AdapterGoogleFleetRouting] {
		t.Error("expected the fleet routing vendor in the catalogue")
	}
	if !got[vendorrouter.AdapterGoogleRoutes] {
		t.Error("expected the routes vendor in the catalogue")
	}
}

func TestStaticSourceGatesTheFakeVendorBehindTheFlag(t *testing.T) {
	if adapters(t, false)[vendorrouter.AdapterFake] {
		t.Error("the fake vendor must stay out of the pool unless explicitly enabled")
	}
	if !adapters(t, true)[vendorrouter.AdapterFake] {
		t.Error("expected the fake vendor once enabled")
	}
}

// The routes vendor only serves single-vehicle, single-stop operations; its
// declared limits have to reflect that or the engine would route work to a
// vendor guaranteed to refuse it.
func TestStaticSourceGivesTheRoutesVendorTighterLimits(t *testing.T) {
	configs, _ := NewStaticSource(false).FetchVendorConfigs(context.Background())

	byAdapter := map[string]int64{}
	for _, config := range configs {
		byAdapter[config.Adapter] = config.MaxSyncWaypoints
	}

	if byAdapter[vendorrouter.AdapterGoogleRoutes] >= byAdapter[vendorrouter.AdapterGoogleFleetRouting] {
		t.Errorf(
			"expected routes (%d) to accept fewer waypoints than fleet routing (%d)",
			byAdapter[vendorrouter.AdapterGoogleRoutes],
			byAdapter[vendorrouter.AdapterGoogleFleetRouting],
		)
	}
}
