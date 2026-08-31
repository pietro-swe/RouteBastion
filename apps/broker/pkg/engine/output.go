package engine

type SelectVendorSyncOutput struct {
	Waypoints []any
}

type SelectVendorAsyncOutput struct {
	RunID   string
	Running bool
}
