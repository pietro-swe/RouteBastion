package vendorcatalog

import (
	vendorrouter "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/vendor_router"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

// FakeVendorID is the fixed id of the injected development vendor. A provider
// an administrator registered against the `fake` adapter carries a UUID
// instead, so the two coexist as separate candidates sharing one client.
const FakeVendorID = "fake"

// fakeVendorConfig is the ONE vendor literal that survives the deletion of
// StaticSource. It exists so that local development needs no Admin API, no
// Postgres and no Google credentials.
//
// It is injected on EVERY read, boot and refresh alike: injecting only at boot
// would make the fake disappear at the first refresh. Its figures serve
// invented routes, which is exactly what ENABLE_FAKE_VENDOR is for and exactly
// what you do not want with the flag off.
func fakeVendorConfig() *engine.VendorConfig {
	return &engine.VendorConfig{
		ID:      FakeVendorID,
		Name:    "Fake Route Optimizer (development only)",
		Adapter: vendorrouter.AdapterFake,

		ConnectionMethod: engine.Http,
		ConnectionURL:    "in-process",

		SupportsAsync:          false,
		SupportsTextualAddress: false,

		MaxSyncWaypoints:  500,
		MaxAsyncWaypoints: 0,

		PriceType: engine.PerRequest,
		Price:     0,

		SLA: 99.0,
	}
}
