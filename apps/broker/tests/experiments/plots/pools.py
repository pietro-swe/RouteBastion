"""Draw what pool composition does to the broker's advantage.

Two panels, because the paper makes two distinct claims. Left: coverage is a
union, so a pool containing one provider that serves everything leaves the
broker nothing to decide. Right: the weight simplex only becomes
discriminative when the pool holds providers neither of which dominates.

The numbers are passed in rather than read from CSV: three of the four pools
are hypothetical, and hard-coding them here keeps that visible.

Usage: python3 pools.py <out.pdf>
"""

import sys
from pathlib import Path

import matplotlib.pyplot as plt

import style

# pool label, broker coverage %, best fixed policy %, share of the weight
# simplex won by the runner-up vendor (0 means one vendor wins everywhere)
POOLS = [
    ("two Google\nproducts", 72.94, 71.00, 0.0),
    ("+ coordinate\nonly", 72.94, 71.00, 0.0),
    ("+ commercial,\ntakes addresses", 100.00, 100.00, 0.4),
    ("+ self-hosted\nsolver", 100.00, 100.00, 47.6),
]


def main(out: Path) -> None:
    style.apply()

    figure, (left, right) = plt.subplots(1, 2, figsize=(6.6, 3.0))
    labels = [p[0] for p in POOLS]
    positions = range(len(POOLS))

    width = 0.38
    left.bar([p - width / 2 for p in positions], [p[1] for p in POOLS],
             width, label="broker", color=style.ACCENT)
    left.bar([p + width / 2 for p in positions], [p[2] for p in POOLS],
             width, label="best fixed provider", color=style.MUTED)
    left.set_ylabel("requests served (%)")
    left.set_title("coverage", loc="left")
    left.legend(fontsize=7.5, loc="upper center", bbox_to_anchor=(0.5, -0.30), ncol=2)
    left.set_ylim(0, 118)

    right.bar(positions, [p[3] for p in POOLS], 0.55, color=style.ACCENT)
    right.set_ylabel("simplex won by the\nrunner-up vendor (%)")
    right.set_title("weight sensitivity", loc="left")
    right.set_ylim(0, 60)

    for axes in (left, right):
        axes.set_xticks(list(positions))
        axes.set_xticklabels(labels, fontsize=6.8)
        axes.yaxis.grid(True)
        axes.set_axisbelow(True)

    figure.tight_layout()
    figure.savefig(out)
    print(f"wrote {out}")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
