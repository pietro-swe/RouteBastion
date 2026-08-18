package engine

type Engine struct{}

func NewEngine() {}

func (e *Engine) Initialize() {}

func (e *Engine) WarmUp() {}

func (e *Engine) SelectMostSuitableVendor() {}

func (e *Engine) fetchAvailableVendors() {}

func (e *Engine) narrowDownAvailableVendorsByWaypointsNumber() {}

func (e *Engine) narrowDownAvailableVendorsByAvailableFeatures() {}

func (e *Engine) calculateVendorGeneralScores() {}

func (e *Engine) calculateVendorLatencyScores() {}

func (e *Engine) calculateVendorSecurityScores() {}

func (e *Engine) calculateVendorAvailabilityScores() {}

func (e *Engine) normalizeScore() {}

func (e *Engine) routeOperationToFinalVendor() {}

func (e *Engine) checkIfVendorIsRateLimited() {}

func (e *Engine) queueOperation() {}

func (e *Engine) dispatchAsyncOperationObserverWorker() {}

func (e *Engine) dispatchVendorNetworkMetricsObserverWorker() {}

func (e *Engine) Destroy() {}
