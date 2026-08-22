package optimization

import (
	"context"
	"sort"
	"time"

	vendorrouter "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/vendor_router"
	"github.com/pietro-swe/RouteBastion/apps/broker/internal/shared"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/customerrors"
	"github.com/pietro-swe/RouteBastion/apps/broker/pkg/engine"
)

// Dispatcher joins the two halves of the broker: the engine decides which
// vendor should serve a request, and the vendor router talks to it.
type Dispatcher struct {
	engine         *engine.Engine
	vendors        map[string]vendorrouter.VendorClient
	defaultWeights engine.Weights
}

// NewDispatcher registers each client under its adapter name, which is what
// VendorConfig.Adapter points at.
func NewDispatcher(
	e *engine.Engine,
	defaultWeights engine.Weights,
	clients ...vendorrouter.VendorClient,
) *Dispatcher {
	vendors := make(map[string]vendorrouter.VendorClient, len(clients))
	for _, client := range clients {
		vendors[client.Name()] = client
	}

	return &Dispatcher{
		engine:         e,
		vendors:        vendors,
		defaultWeights: defaultWeights,
	}
}

func (d *Dispatcher) OptimizeSync(
	ctx context.Context,
	req OptimizeSyncRequest,
) (shared.RouteOutput, error) {
	// Normalize once, so every provider sees waypoints that already carry an
	// ID and the response echoes the caller's labels without special cases.
	req.RouteRequestInput = req.RouteRequestInput.Normalized()

	_, trace, err := d.engine.SelectMostSuitableVendor(ctx, engine.SelectVendorInput{
		WaypointsCount: int64(len(req.Intermediaries)),
		// Derived, with the caller's flag as an override: a request carrying
		// an address can only be served by a provider that speaks them, and
		// trusting the flag alone would route it to one that cannot.
		RequiresTextualAddress: req.RequiresTextualAddress || req.UsesTextualAddress(),
		MinimumSLA:             req.MinimumSLA,
		Weights:                req.weights(d.defaultWeights),
	})
	if err != nil {
		return shared.RouteOutput{}, err
	}

	var lastRefusal error

	for _, vendorID := range rankedVendorIDs(trace) {
		config, found := d.engine.VendorConfig(vendorID)
		if !found {
			continue
		}

		client, registered := d.vendors[config.Adapter]
		if !registered {
			// The engine selected a vendor nothing can serve. Silently
			// skipping would hide a misconfigured pool, so it is only
			// tolerated while another ranked vendor remains.
			lastRefusal = customerrors.NewApplicationError(
				customerrors.ErrCodeInvalidData,
				"vendor "+config.ID+" has no registered client for adapter "+config.Adapter,
				nil,
			)
			continue
		}

		start := time.Now()
		out, err := client.OptimizeSync(ctx, req.RouteRequestInput)

		if err == nil {
			// Only successful calls feed the average. A connection refused
			// returns in about a millisecond, and letting that into the
			// EWMA would make a broken vendor look like the fastest one and
			// attract all the traffic.
			//
			// Nanoseconds, not Microseconds: an in-process vendor answers in
			// well under a microsecond, and integer-truncating that to zero
			// would record a sample of 0ms — indistinguishable from having
			// no sample at all.
			d.engine.ObserveLatency(config.ID, float64(time.Since(start).Nanoseconds())/1e6)
			return out, nil
		}

		if vendorrouter.IsUnsupportedOperation(err) {
			// A refusal is deterministic for this vendor and this operation,
			// so the next ranked vendor is worth trying.
			lastRefusal = err
			continue
		}

		// A real failure may already have been billed. Do not retry elsewhere.
		return shared.RouteOutput{}, err
	}

	if lastRefusal != nil {
		return shared.RouteOutput{}, lastRefusal
	}

	return shared.RouteOutput{}, customerrors.NewDomainError(
		customerrors.ErrCodeNotFound,
		"no vendor was able to serve this operation",
		nil,
	)
}

// rankedVendorIDs orders the scored survivors best-first. The tie-break
// mirrors engine.selectHighestScore (lowest ID wins), so position zero is
// always the vendor the engine picked and the rest follow in order.
func rankedVendorIDs(trace *engine.SelectionTrace) []string {
	scores := make([]engine.CandidateScore, len(trace.Scores))
	copy(scores, trace.Scores)

	sort.SliceStable(scores, func(i, j int) bool {
		if scores[i].Total != scores[j].Total {
			return scores[i].Total > scores[j].Total
		}
		return scores[i].VendorID < scores[j].VendorID
	})

	ids := make([]string, 0, len(scores))
	for _, score := range scores {
		ids = append(ids, score.VendorID)
	}
	return ids
}
