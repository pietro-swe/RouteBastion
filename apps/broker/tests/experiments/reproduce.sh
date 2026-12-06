#!/usr/bin/env bash
# Regenerates every results-* directory of the provider-selection experiment.
#
# Usage (from apps/broker):
#   tests/experiments/reproduce.sh [output-root]
#
# output-root defaults to tests/experiments, which overwrites the committed
# results. Pass another directory to regenerate side by side and compare.
set -euo pipefail

OUT="${1:-tests/experiments}"
DIST=tests/experiments/snapshots/loggibud.waypoints.json
HYPO=tests/experiments/snapshots/hypothetical

go build -o "${TMPDIR:-/tmp}/rb-experiment" ./cmd/experiment
run() { "${TMPDIR:-/tmp}/rb-experiment" -waypoint-dist "$DIST" -force "$@"; }

# Calibrated workload over the real pool (two Google products):
# coverage (RQ1), weight sweep (RQ2) and decision latency (RQ4).
for mode in coverage sweep timing; do
	run -mode "$mode" -run-id loggibud -out "$OUT/results-loggibud"
done

# Share of requests carrying a textual address, swept because no source fixes it.
for share in 0.0 0.1 0.3 0.5 0.7; do
	run -mode coverage -run-id "addr-$share" -address-share "$share" -out "$OUT/results-addr-$share"
done

# Pool composition (RQ3): the real pool plus one invented provider each.
for pool in plus-coordinate plus-textual plus-selfhosted; do
	for mode in coverage sweep; do
		run -mode "$mode" -run-id "$pool" \
			-catalogue "$HYPO/$pool.catalogue.json" -telemetry "$HYPO/$pool.telemetry.json" \
			-out "$OUT/results-$pool"
	done
done

# JSONL records -> the CSV tables the plots and the reported numbers come from.
for dir in "$OUT"/results-*; do
	"${TMPDIR:-/tmp}/rb-experiment" -mode analyse -out "$dir"
done
