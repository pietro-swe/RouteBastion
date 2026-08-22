/*
Package vendorcatalog provides the vendor catalogue the engine selects from.

This is a hand-written stand-in for the catalogue the Admin API will publish
through Redis. The shape is already the real one — swapping this for the
Redis adapter is a constructor change at the wiring site, nothing else.
*/
package vendorcatalog

import (
	"context"

	vendorrouter "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/vendor_router"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

// StaticSource serves a fixed catalogue. The figures below are plausible
// stand-ins, not measurements: fleet routing is the capable, expensive
// provider and routes is the cheap, limited one. That asymmetry is what
// gives the weighted sum model something to decide.
type StaticSource struct {
	enableFakeVendor bool
}

// NewStaticSource builds the catalogue. The fake vendor is gated: it serves
// invented routes, which is exactly what you want when running locally
// without Google credentials and exactly what you do not want otherwise.
func NewStaticSource(enableFakeVendor bool) *StaticSource {
	return &StaticSource{enableFakeVendor: enableFakeVendor}
}

func (s *StaticSource) FetchVendorConfigs(context.Context) ([]*engine.VendorConfig, error) {
	configs := []*engine.VendorConfig{
		{
			ID:      "google-fleet-routing",
			Name:    "Google Cloud Fleet Routing",
			Adapter: vendorrouter.AdapterGoogleFleetRouting,

			ConnectionMethod: engine.ProtocolBuffers,
			ConnectionURL:    "routeoptimization.googleapis.com",

			SupportsAsync:          true,
			SupportsTextualAddress: false,

			MaxSyncWaypoints:  1000,
			MaxAsyncWaypoints: 10000,

			PriceType: engine.PerRequest,
			Price:     0.05,

			SLA: 99.9,

			SecurityCertificates: []engine.SecurityCertificate{
				engine.ISO_IEC_27001, engine.SOC2, engine.SOC3,
			},
		},
		{
			ID:      "google-routes",
			Name:    "Google Maps Routes",
			Adapter: vendorrouter.AdapterGoogleRoutes,

			ConnectionMethod: engine.ProtocolBuffers,
			ConnectionURL:    "routes.googleapis.com",

			SupportsAsync:          false,
			SupportsTextualAddress: true,

			// The Routes API caps intermediates at 25.
			MaxSyncWaypoints:  25,
			MaxAsyncWaypoints: 0,

			PriceType: engine.PerWaypoint,
			Price:     0.005,

			SLA: 99.9,

			SecurityCertificates: []engine.SecurityCertificate{
				engine.ISO_IEC_27001, engine.SOC2,
			},
		},
	}

	if s.enableFakeVendor {
		configs = append(configs, &engine.VendorConfig{
			ID:      "fake",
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
		})
	}

	return configs, nil
}
