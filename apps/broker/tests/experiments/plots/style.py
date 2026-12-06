"""Shared look for the paper's figures.

Deliberately restrained: papers get printed, and often in greyscale. The
figures use ONE accent against neutrals, plus a single-hue sequential ramp
where magnitude is the message. Nothing here relies on hue alone to carry
identity, so a black-and-white print loses no information.

No script in this directory computes a reported number. The Go analysis
package does that, under test; these read its CSV and draw it.
"""

import matplotlib as mpl

# One accent, one muted counterpart, neutrals. A colourblind-safe blue against
# grey needs no adjacent-pair check: there is no second hue to confuse it with.
ACCENT = "#1f5fa9"
MUTED = "#9aa5b1"
INK = "#1c2733"
INK_SOFT = "#5b6773"
GRID = "#dfe3e8"

# Single hue, light to dark, for magnitude.
SEQUENTIAL = "Blues"


def apply():
    mpl.rcParams.update(
        {
            "figure.dpi": 150,
            "savefig.dpi": 300,
            "savefig.bbox": "tight",
            "font.size": 9,
            "axes.titlesize": 10,
            "axes.labelsize": 9,
            "axes.edgecolor": GRID,
            "axes.labelcolor": INK,
            "axes.spines.top": False,
            "axes.spines.right": False,
            "text.color": INK,
            "xtick.color": INK_SOFT,
            "ytick.color": INK_SOFT,
            "xtick.labelsize": 8,
            "ytick.labelsize": 8,
            "grid.color": GRID,
            "grid.linewidth": 0.6,
            "legend.frameon": False,
        }
    )
