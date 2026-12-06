"""Draw the coverage figure from coverage.csv.

Horizontal bars, because the categories are named policies and the comparison
is magnitude between them. The broker carries the accent and the baselines stay
neutral: the figure's subject is whether brokering beats each alternative, not
four equal-status series. There is one series, so no legend — the title names
it.

Usage: python3 coverage.py <results-dir>
"""

import csv
import sys
from pathlib import Path

import matplotlib.pyplot as plt

import style


def main(results: Path) -> None:
    style.apply()

    with (results / "coverage.csv").open() as handle:
        rows = list(csv.DictReader(handle))

    rows.sort(key=lambda row: float(row["rate"]))

    labels = [row["policy"] for row in rows]
    rates = [float(row["rate"]) * 100 for row in rows]
    errors = [float(row["ciHalfWidth"]) * 100 for row in rows]
    colours = [style.ACCENT if label == "broker" else style.MUTED for label in labels]

    figure, axes = plt.subplots(figsize=(5.5, 2.6))

    bars = axes.barh(labels, rates, xerr=errors, color=colours, height=0.62,
                     error_kw={"ecolor": style.INK_SOFT, "elinewidth": 1, "capsize": 3})

    # Direct labels on four bars beat a reader tracing back to an axis.
    for bar, rate, error in zip(bars, rates, errors):
        axes.text(rate + error + 1.2, bar.get_y() + bar.get_height() / 2,
                  f"{rate:.1f}%", va="center", fontsize=8, color=style.INK)

    axes.set_xlim(0, 100)
    axes.set_xlabel("requests served (%)")
    axes.set_title("Share of the workload each policy could serve", loc="left", pad=10)
    axes.xaxis.grid(True)
    axes.set_axisbelow(True)

    repetitions = rows[0]["repetitions"] if rows else "0"
    figure.text(0, -0.06, f"Error bars: 95% CI over {repetitions} repetitions.",
                fontsize=7, color=style.INK_SOFT)

    output = results / "coverage.pdf"
    figure.savefig(output)
    print(output)


if __name__ == "__main__":
    main(Path(sys.argv[1] if len(sys.argv) > 1 else "."))
