package engine

type (
	ConnectionMethod    uint8
	SecurityCertificate uint8
	PriceType           uint8
)

const (
	Http            ConnectionMethod = 1
	ProtocolBuffers                  = 2
)

const (
	ISO_IEC_27001 SecurityCertificate = iota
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
	PerRequest PriceType = iota
	PerWaypoint
)

type Metrics struct {
	MaxLatency float64
	MinLatency float64

	MaxNetworkHops int64
	MinNetworkHops int64
}

type Vendor struct {
	ID   string
	Name string

	ConnectionMethod ConnectionMethod
	ConnectionURL    string

	IsOffline              bool
	IsRateLimited          bool
	SupportsAsync          bool
	SupportsTextualAddress bool

	MaxSyncWaypoints  int64
	MaxAsyncWaypoints int64

	PriceType       PriceType
	Price           float64
	NormalizedPrice float64

	SLA float64

	SecurityCertificates []SecurityCertificate

	Metrics *Metrics
}
