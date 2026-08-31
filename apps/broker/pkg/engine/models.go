package engine

type (
	ConnectionMethod    uint8
	SecurityCertificate uint8
	PriceType           uint8
)

// All three enumerations start at 1, never at 0. The zero value means
// "absent or unknown" and is not a member of any of them, which is what lets
// the catalogue decoder fail loudly instead of falling through: with an
// iota from 0, a missing certificate list would silently grant ISO/IEC 27001
// and a missing price type would silently rewrite the pricing model.
//
// The values happen to coincide with the ids the Admin API assigns to its
// lookup rows. That is a coincidence and MUST NOT be relied on: those ids are
// hand-written in a seed migration, not a contract. The wire carries the
// textual key of every lookup (AD-038); match on the key, never on the id.

const (
	Http            ConnectionMethod = 1
	ProtocolBuffers ConnectionMethod = 2
)

const (
	ISO_IEC_27001 SecurityCertificate = iota + 1
	ISO_IEC_27017
	ISO_IEC_27018
	SOC1
	SOC2
	SOC3
	PCI_DSS
	HIPAA
	FedRAMP
	CSA_STAR
	HITRUST_CSF
)

const (
	PerRequest PriceType = iota + 1
	PerWaypoint
)

// ewmaAlpha weights the newest sample against the accumulated average.
// 0.2 keeps roughly the last ~5 observations relevant, so a vendor that
// starts degrading is reflected in its score within a few probes.
const ewmaAlpha = 0.2

// EWMA is an exponentially weighted moving average. The zero value is an
// empty accumulator: the first observation seeds it verbatim so a single
// sample is not dragged toward zero.
type EWMA struct {
	value       float64
	initialized bool
}

func (e *EWMA) Observe(sample float64) {
	if !e.initialized {
		e.value = sample
		e.initialized = true
		return
	}
	e.value = ewmaAlpha*sample + (1-ewmaAlpha)*e.value
}

func (e EWMA) Value() float64 { return e.value }

func (e EWMA) HasSample() bool { return e.initialized }

// VendorConfig is administered data: it is authored in the Admin UI,
// persisted by the Admin API and delivered to the broker through Redis.
//
// Instances are IMMUTABLE once published. The engine hands out shared
// pointers to them, so never write through one — replace the whole value
// on refresh instead.
type VendorConfig struct {
	Name string

	// Adapter names the integration that serves this vendor, matching
	// VendorClient.Name(). It is deliberately separate from ID: the ID
	// identifies the provider record (a UUID, once the Admin API owns it),
	// while the adapter identifies the code that talks to it.
	Adapter string

	ConnectionURL          string
	ID                     string
	SecurityCertificates   []SecurityCertificate
	Price                  float64
	SLA                    float64
	MaxSyncWaypoints       int64
	MaxAsyncWaypoints      int64
	SupportsTextualAddress bool
	PriceType              PriceType
	SupportsAsync          bool
	ConnectionMethod       ConnectionMethod
}

// HasCertificate reports whether the vendor holds the given certificate.
func (c *VendorConfig) HasCertificate(certificate SecurityCertificate) bool {
	for _, held := range c.SecurityCertificates {
		if held == certificate {
			return true
		}
	}
	return false
}

// VendorRuntime is telemetry observed by the broker's own workers. It is
// stored BY VALUE so readers get a copy and writers update through
// copy-on-write (Get, mutate the copy, Set) — no aliasing, no per-vendor
// mutex. It is never sourced from the Admin API, and a config refresh must
// preserve it.
type VendorRuntime struct {
	IsOffline bool

	LatencyMs   EWMA
	NetworkHops EWMA
}
