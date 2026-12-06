"""Draw the workload's route-size distribution against the tightest provider ceiling.

This is the figure that carries the paper's central empirical fact, so it draws
exactly two things: where real route sizes fall, and where the Google Routes
API stops accepting them. The shaded region is the part of the workload that
provider cannot serve; its area is the finding.

Usage: python3 waypoints.py <distribution.json> <out.pdf>
"""

import json
import sys
from pathlib import Path

import matplotlib.pyplot as plt

import style

CEILING = 25  # Routes API: at most 25 intermediate waypoints.


def main(distribution: Path, out: Path) -> None:
    style.apply()

    data = json.loads(distribution.read_text())
    bins = data["bins"]
    counts = [b["waypoints"] for b in bins]
    weights = [b["weight"] * 100 for b in bins]

    excluded = sum(w for c, w in zip(counts, weights) if c > CEILING)

    figure, axes = plt.subplots(figsize=(5.5, 2.4))

    colours = [style.MUTED if c <= CEILING else style.ACCENT for c in counts]
    axes.bar(counts, weights, color=colours, width=0.85)

    axes.axvline(CEILING + 0.5, color=style.INK, linewidth=1, linestyle="--")
    axes.annotate(
        f"Routes API ceiling\n(25 waypoints)",
        xy=(CEILING + 0.5, max(weights) * 0.95),
        xytext=(CEILING - 1.2, max(weights) * 0.95),
        ha="right", va="top", fontsize=8, color=style.INK,
    )
    # Top-right, in axes coordinates: the bars own the middle of the plot and an
    # annotation placed in data space lands on top of them.
    axes.text(
        0.985, 0.93, f"{excluded:.1f}% of real routes\nexceed the ceiling",
        transform=axes.transAxes, ha="right", va="top",
        fontsize=8.5, color=style.ACCENT, weight="bold", linespacing=1.4,
    )

    axes.set_xlabel("intermediate waypoints in one route")
    axes.set_ylabel("share of routes (%)")
    axes.yaxis.grid(True)
    axes.set_axisbelow(True)

    figure.savefig(out)
    print(f"wrote {out}  ({excluded:.2f}% above the ceiling)")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
