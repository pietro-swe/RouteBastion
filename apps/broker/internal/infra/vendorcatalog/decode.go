package vendorcatalog

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"time"

	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

// Every lookup crosses the wire as its textual key (AD-038), never as the
// integer id the Admin API happens to have assigned it. The `ok` of each
// lookup is what decides: a miss is a decode failure, never a fall-through to
// the Go zero value, which is a member of none of these enumerations.
var (
	connectionMethodsByKey = map[string]engine.ConnectionMethod{
		"HTTP":             engine.Http,
		"PROTOCOL_BUFFERS": engine.ProtocolBuffers,
	}

	priceTypesByKey = map[string]engine.PriceType{
		"PER_REQUEST":  engine.PerRequest,
		"PER_WAYPOINT": engine.PerWaypoint,
	}

	securityCertificatesByKey = map[string]engine.SecurityCertificate{
		"ISO_IEC_27001": engine.ISO_IEC_27001,
		"ISO_IEC_27017": engine.ISO_IEC_27017,
		"ISO_IEC_27018": engine.ISO_IEC_27018,
		"SOC1":          engine.SOC1,
		"SOC2":          engine.SOC2,
		"SOC3":          engine.SOC3,
		"PCI_DSS":       engine.PCI_DSS,
		"HIPAA":         engine.HIPAA,
		"FedRAMP":       engine.FedRAMP,
		"CSA_STAR":      engine.CSA_STAR,
		"HITRUST_CSF":   engine.HITRUST_CSF,
	}
)

// wireEnvelope is the published value. `vendors` is held as raw bytes on
// purpose: the envelope is decoded strictly, but its entries are not, so they
// cannot be decoded in the same pass.
type wireEnvelope struct {
	Version     int             `json:"version"`
	PublishedAt time.Time       `json:"publishedAt"`
	Vendors     json.RawMessage `json:"vendors"`
}

// wireVendor mirrors one entry of the published `vendors` array.
//
// Price is a pointer because 0 is a legitimate price (the development fake
// costs nothing) while an absent price would silently win the price weight —
// the two must not decode to the same value (VCAT-08).
type wireVendor struct {
	ID                     string   `json:"id"`
	Name                   string   `json:"name"`
	Adapter                string   `json:"adapter"`
	ConnectionMethod       string   `json:"connectionMethod"`
	ConnectionURL          string   `json:"connectionUrl"`
	SupportsAsync          bool     `json:"supportsAsync"`
	SupportsTextualAddress bool     `json:"supportsTextualAddress"`
	MaxSyncWaypoints       int64    `json:"maxSyncWaypoints"`
	MaxAsyncWaypoints      int64    `json:"maxAsyncWaypoints"`
	PriceType              string   `json:"priceType"`
	Price                  *float64 `json:"price"`
	SLA                    float64  `json:"sla"`
	SecurityCertificates   []string `json:"securityCertificates"`
}

// catalogue is one decoded generation of the published catalogue.
type catalogue struct {
	PublishedAt time.Time
	Vendors     []*engine.VendorConfig

	// VendorsRaw is the serialized `vendors` array exactly as published. The
	// publisher guarantees it is byte-stable for identical content, so
	// comparing it is how a real change is told from a mere republish
	// (VCAT-17) without a deep diff.
	VendorsRaw json.RawMessage
}

// decodeCatalogue decodes a published catalogue in two stages.
//
// The envelope is strict: an unknown field there means the publisher is
// speaking a shape this broker does not understand, so the whole read fails
// and the caller keeps the previous generation (VCAT-09/VCAT-11).
//
// The entries are drop-tolerant: a vendor that cannot be decoded is dropped
// with its id logged and the rest of the catalogue is still served
// (VCAT-12) — one new column on one provider must not freeze the pool.
func decodeCatalogue(payload []byte) (*catalogue, error) {
	decoder := json.NewDecoder(bytes.NewReader(payload))
	decoder.DisallowUnknownFields()

	var envelope wireEnvelope
	if err := decoder.Decode(&envelope); err != nil {
		return nil, fmt.Errorf("could not decode the catalogue envelope: %w", err)
	}

	var entries []json.RawMessage
	if err := json.Unmarshal(envelope.Vendors, &entries); err != nil {
		return nil, fmt.Errorf("could not decode the catalogue vendor list: %w", err)
	}

	vendors := make([]*engine.VendorConfig, 0, len(entries))
	for _, entry := range entries {
		config, err := decodeVendor(entry)
		if err != nil {
			log.Printf(
				"[Broker] dropping vendor %q from the catalogue: %v",
				vendorIDOf(entry), err,
			)
			continue
		}
		vendors = append(vendors, config)
	}

	return &catalogue{
		PublishedAt: envelope.PublishedAt,
		Vendors:     vendors,
		VendorsRaw:  envelope.Vendors,
	}, nil
}

// decodeVendor decodes one entry. Adapter is deliberately NOT validated
// against the registered clients: a provider naming an adapter this broker
// has no client for is still published and is skipped at dispatch (VCAT-23),
// which is where that fact is observable.
func decodeVendor(entry json.RawMessage) (*engine.VendorConfig, error) {
	decoder := json.NewDecoder(bytes.NewReader(entry))
	decoder.DisallowUnknownFields()

	var vendor wireVendor
	if err := decoder.Decode(&vendor); err != nil {
		return nil, err
	}

	if vendor.ID == "" {
		return nil, errors.New("id is missing")
	}
	if vendor.Adapter == "" {
		return nil, errors.New("adapter is missing")
	}
	if vendor.Price == nil {
		return nil, errors.New("price is missing")
	}

	connectionMethod, ok := connectionMethodsByKey[vendor.ConnectionMethod]
	if !ok {
		return nil, fmt.Errorf("unknown connection method %q", vendor.ConnectionMethod)
	}

	priceType, ok := priceTypesByKey[vendor.PriceType]
	if !ok {
		return nil, fmt.Errorf("unknown price type %q", vendor.PriceType)
	}

	// An unknown certificate key drops the certificate and keeps the vendor:
	// holding fewer certificates gets it filtered out more often, never less,
	// so the failure mode is fail-closed by construction (VCAT-12).
	certificates := make([]engine.SecurityCertificate, 0, len(vendor.SecurityCertificates))
	for _, key := range vendor.SecurityCertificates {
		certificate, ok := securityCertificatesByKey[key]
		if !ok {
			log.Printf(
				"[Broker] dropping unknown security certificate %q from vendor %q",
				key, vendor.ID,
			)
			continue
		}
		certificates = append(certificates, certificate)
	}

	return &engine.VendorConfig{
		ID:      vendor.ID,
		Name:    vendor.Name,
		Adapter: vendor.Adapter,

		ConnectionMethod: connectionMethod,
		ConnectionURL:    vendor.ConnectionURL,

		SupportsAsync:          vendor.SupportsAsync,
		SupportsTextualAddress: vendor.SupportsTextualAddress,

		MaxSyncWaypoints:  vendor.MaxSyncWaypoints,
		MaxAsyncWaypoints: vendor.MaxAsyncWaypoints,

		PriceType: priceType,
		Price:     *vendor.Price,

		SLA: vendor.SLA,

		SecurityCertificates: certificates,
	}, nil
}

// vendorIDOf recovers an entry's id for the drop log. It is deliberately
// lenient — the entry has already failed a strict decode, and a drop with no
// id in the line is a drop nobody can act on.
func vendorIDOf(entry json.RawMessage) string {
	var identified struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(entry, &identified); err != nil {
		return "<unidentifiable>"
	}
	if identified.ID == "" {
		return "<unidentifiable>"
	}
	return identified.ID
}
