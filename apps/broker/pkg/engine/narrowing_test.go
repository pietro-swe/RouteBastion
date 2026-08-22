package engine

import "testing"

func makeCandidate(id string, mutate func(*VendorConfig, *VendorRuntime)) candidate {
	config := &VendorConfig{
		ID:                     id,
		Name:                   id,
		SupportsAsync:          false,
		SupportsTextualAddress: true,
		MaxSyncWaypoints:       100,
		MaxAsyncWaypoints:      1000,
		PriceType:              PerRequest,
		Price:                  1,
		SLA:                    99.9,
	}
	runtime := VendorRuntime{}

	if mutate != nil {
		mutate(config, &runtime)
	}
	return candidate{config: config, runtime: runtime}
}

func idsOf(candidates []candidate) []string {
	ids := make([]string, 0, len(candidates))
	for _, c := range candidates {
		ids = append(ids, c.config.ID)
	}
	return ids
}

func assertIDs(t *testing.T, got []candidate, want ...string) {
	t.Helper()

	gotIDs := idsOf(got)
	if len(gotIDs) != len(want) {
		t.Fatalf("expected %v, got %v", want, gotIDs)
	}
	for i := range want {
		if gotIDs[i] != want[i] {
			t.Fatalf("expected %v, got %v", want, gotIDs)
		}
	}
}

func TestNarrowDownByOnlineStatus(t *testing.T) {
	candidates := []candidate{
		makeCandidate("online", nil),
		makeCandidate("offline", func(_ *VendorConfig, r *VendorRuntime) { r.IsOffline = true }),
	}

	assertIDs(t, narrowDownByOnlineStatus(candidates), "online")
}

func TestNarrowDownByTextualAddressSupport(t *testing.T) {
	candidates := []candidate{
		makeCandidate("supports", nil),
		makeCandidate("does-not", func(c *VendorConfig, _ *VendorRuntime) { c.SupportsTextualAddress = false }),
	}

	t.Run("required filters out vendors without support", func(t *testing.T) {
		assertIDs(t, narrowDownByTextualAddressSupport(candidates, true), "supports")
	})

	t.Run("not required keeps everyone", func(t *testing.T) {
		assertIDs(t, narrowDownByTextualAddressSupport(candidates, false), "supports", "does-not")
	})
}

func TestNarrowDownByWaypointsNumber(t *testing.T) {
	candidates := []candidate{
		makeCandidate("sync-fits", nil),
		makeCandidate("async-fits", func(c *VendorConfig, _ *VendorRuntime) {
			c.MaxSyncWaypoints = 10
			c.SupportsAsync = true
			c.MaxAsyncWaypoints = 500
		}),
		makeCandidate("too-small", func(c *VendorConfig, _ *VendorRuntime) {
			c.MaxSyncWaypoints = 10
			c.SupportsAsync = false
			c.MaxAsyncWaypoints = 500
		}),
	}

	assertIDs(t, narrowDownByWaypointsNumber(candidates, 50), "sync-fits", "async-fits")
}

func TestNarrowDownBySecurityCertificates(t *testing.T) {
	candidates := []candidate{
		makeCandidate("has-both", func(c *VendorConfig, _ *VendorRuntime) {
			c.SecurityCertificates = []SecurityCertificate{ISO_IEC_27001, SOC2}
		}),
		makeCandidate("has-one", func(c *VendorConfig, _ *VendorRuntime) {
			c.SecurityCertificates = []SecurityCertificate{ISO_IEC_27001}
		}),
	}

	t.Run("requires every listed certificate", func(t *testing.T) {
		got := narrowDownBySecurityCertificates(candidates, []SecurityCertificate{ISO_IEC_27001, SOC2})
		assertIDs(t, got, "has-both")
	})

	t.Run("no requirement keeps everyone", func(t *testing.T) {
		assertIDs(t, narrowDownBySecurityCertificates(candidates, nil), "has-both", "has-one")
	})
}

func TestNarrowDownBySLA(t *testing.T) {
	candidates := []candidate{
		makeCandidate("above", func(c *VendorConfig, _ *VendorRuntime) { c.SLA = 99.99 }),
		makeCandidate("exactly", func(c *VendorConfig, _ *VendorRuntime) { c.SLA = 99.9 }),
		makeCandidate("below", func(c *VendorConfig, _ *VendorRuntime) { c.SLA = 99.0 }),
	}

	assertIDs(t, narrowDownBySLA(candidates, 99.9), "above", "exactly")
}

func TestNarrowingDoesNotMutateTheInputSlice(t *testing.T) {
	candidates := []candidate{
		makeCandidate("online", nil),
		makeCandidate("offline", func(_ *VendorConfig, r *VendorRuntime) { r.IsOffline = true }),
	}

	_ = narrowDownByOnlineStatus(candidates)

	if len(candidates) != 2 {
		t.Errorf("narrowing shrank the caller's slice: %v", idsOf(candidates))
	}
	assertIDs(t, candidates, "online", "offline")
}
