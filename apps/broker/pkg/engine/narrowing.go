package engine

// candidate is per-request scratch state: one vendor under consideration
// for one selection. It pairs the shared (immutable) config with a COPY of
// the runtime telemetry, plus the scores computed for this request only.
// Nothing here is ever written back into engine state.
type candidate struct {
	config  *VendorConfig
	runtime VendorRuntime

	effectivePrice float64
	score          float64

	// Per-criterion normalized values, kept so the selection trace can show
	// which criterion actually decided the outcome.
	normalizedPrice       float64
	normalizedLatency     float64
	normalizedNetworkHops float64
}

// Every narrowDownBy* function is pure: it only reads the input slice,
// returning either a newly allocated one or — when the criterion does not
// apply — the input untouched. The caller's slice is never mutated, so
// concurrent selections cannot interfere with each other.

func narrowDownByOnlineStatus(candidates []candidate) []candidate {
	kept := make([]candidate, 0, len(candidates))
	for _, c := range candidates {
		if !c.runtime.IsOffline {
			kept = append(kept, c)
		}
	}
	return kept
}

func narrowDownByTextualAddressSupport(candidates []candidate, required bool) []candidate {
	if !required {
		return candidates
	}

	kept := make([]candidate, 0, len(candidates))
	for _, c := range candidates {
		if c.config.SupportsTextualAddress {
			kept = append(kept, c)
		}
	}
	return kept
}

// narrowDownByWaypointsNumber keeps vendors that can take the operation
// either synchronously, or asynchronously when they support async mode.
func narrowDownByWaypointsNumber(candidates []candidate, waypointsCount int64) []candidate {
	kept := make([]candidate, 0, len(candidates))
	for _, c := range candidates {
		fitsSync := waypointsCount <= c.config.MaxSyncWaypoints
		fitsAsync := c.config.SupportsAsync && waypointsCount <= c.config.MaxAsyncWaypoints

		if fitsSync || fitsAsync {
			kept = append(kept, c)
		}
	}
	return kept
}

// narrowDownBySecurityCertificates keeps only vendors holding EVERY
// requested certificate.
func narrowDownBySecurityCertificates(candidates []candidate, required []SecurityCertificate) []candidate {
	if len(required) == 0 {
		return candidates
	}

	kept := make([]candidate, 0, len(candidates))
	for _, c := range candidates {
		holdsAll := true
		for _, certificate := range required {
			if !c.config.HasCertificate(certificate) {
				holdsAll = false
				break
			}
		}
		if holdsAll {
			kept = append(kept, c)
		}
	}
	return kept
}

func narrowDownBySLA(candidates []candidate, minimumSLA float64) []candidate {
	kept := make([]candidate, 0, len(candidates))
	for _, c := range candidates {
		if c.config.SLA >= minimumSLA {
			kept = append(kept, c)
		}
	}
	return kept
}
