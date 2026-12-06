"""Draw the weight-sweep figure from sweep.csv.

The weight space is a simplex: price and latency fix the third component, so
the two axes carry the whole space. Colour is magnitude — one vendor's share of
wins — so it is a single-hue sequential ramp, light to dark, never a rainbow.

Degenerate points are hatched rather than coloured: there, every criterion
carrying weight failed to separate the survivors, so the winner came from the
engine's tie-break and the value is not a preference. Hatching survives a
greyscale print.

Usage: python3 sweep.py <results-dir> [vendor-id]
"""

import csv
import sys
from pathlib import Path

import matplotlib.pyplot as plt

import style


def main(results: Path, vendor: str | None) -> None:
    style.apply()

    with (results / "sweep.csv").open() as handle:
        rows = list(csv.DictReader(handle))

    if vendor is None:
        vendor = sorted({row["vendorId"] for row in rows})[0]

    selected = [row for row in rows if row["vendorId"] == vendor]

    prices = [float(row["weightPrice"]) for row in selected]
    latencies = [float(row["weightLatency"]) for row in selected]
    shares = [float(row["winShare"]) * 100 for row in selected]
    degenerate = [row["degenerate"] == "true" for row in selected]

    figure, axes = plt.subplots(figsize=(4.6, 4.0))

    scatter = axes.scatter(prices, latencies, c=shares, cmap=style.SEQUENTIAL,
                           vmin=0, vmax=100, s=70, edgecolors="white", linewidths=0.5)

    degenerate_points = [(p, l) for p, l, flag in zip(prices, latencies, degenerate) if flag]
    if degenerate_points:
        axes.scatter([p for p, _ in degenerate_points], [l for _, l in degenerate_points],
                     s=140, facecolors="none", edgecolors=style.INK, linewidths=1.2,
                     hatch="///", label="no weighted criterion discriminated")
        axes.legend(loc="upper right", fontsize=7)

    axes.set_xlabel("weight on price")
    axes.set_ylabel("weight on latency")
    axes.set_title(f"Share of decisions won by {vendor}", loc="left", pad=10)
    axes.set_xlim(-0.05, 1.05)
    axes.set_ylim(-0.05, 1.05)
    axes.grid(True)
    axes.set_axisbelow(True)

    bar = figure.colorbar(scatter, ax=axes, shrink=0.85)
    bar.set_label("decisions won (%)", fontsize=8)
    bar.outline.set_visible(False)

    figure.text(0, -0.02, "The remaining weight goes to network hops, so the two axes span the simplex.",
                fontsize=7, color=style.INK_SOFT)

    output = results / f"sweep-{vendor}.png"
    figure.savefig(output)
    print(output)


if __name__ == "__main__":
    main(
        Path(sys.argv[1] if len(sys.argv) > 1 else "."),
        sys.argv[2] if len(sys.argv) > 2 else None,
    )
