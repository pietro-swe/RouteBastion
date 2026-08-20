package engine

type SelectVendorSyncOutput struct {
	Waypoints []any
}

type SelectVendorAsyncOutput struct {
	Running bool
	RunID   string
}
