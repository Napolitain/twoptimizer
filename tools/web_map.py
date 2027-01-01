"""Build browser-only province outlines from a local, pinned campaign hex grid."""

import argparse
import json
from collections import defaultdict
from collections.abc import Iterator
from hashlib import sha256
from itertools import pairwise
from math import hypot
from pathlib import Path
from typing import TypedDict

import numpy as np

from games.tw.maps.catalog import load_campaign_map
from games.tw.maps.import_hex import parse_hex

type Point = tuple[int, int]
type Edges = dict[Point, tuple[Point, int]]

# Flat-topped hexagons on an integer lattice. Adjacent columns are offset by half a row.
CORNERS = ((2, 0), (1, 1), (-1, 1), (-2, 0), (-1, -1), (1, -1), (2, 0))


class ProvinceShape(TypedDict):
    path: str
    x: float
    y: float


def _boundaries(cells: np.ndarray) -> dict[int, Edges]:
    """Collect directed edges, retaining the opposite owner to identify junctions."""
    edges: dict[int, Edges] = defaultdict(dict)
    padded = np.pad(cells, 1)
    rows, cols = np.ogrid[: cells.shape[0], : cells.shape[1]]
    for (x1, y1), (x2, y2) in pairwise(CORNERS):
        dx = (x1 + x2) // 3
        dy = (y1 + y2 + cols % 2) // 2
        other = padded[rows + 1 + dy, cols + 1 + dx]
        for row, col in np.argwhere((cells != 0) & (cells != other)).tolist():
            x, y = 3 * col, 2 * row + col % 2
            edges[cells[row, col]][x + x1, y + y1] = ((x + x2, y + y2), other[row, col])
    return edges


def _rings(edges: Edges) -> Iterator[list[Point]]:
    """Trace separate islands and holes. Split at every change of neighbor."""
    while edges:
        point = next(iter(edges))
        ring = []
        neighbors = []
        while point in edges:
            ring.append(point)
            point, neighbor = edges.pop(point)
            neighbors.append(neighbor)
        junctions = [i for i, n in enumerate(neighbors) if n != neighbors[i - 1]] or [0]
        junctions.append(len(ring) + junctions[0])
        ring.extend(ring[: junctions[0] + 1])
        yield [p for i, j in pairwise(junctions) for p in _simplify(ring[i : j + 1])[:-1]]


def _simplify(chain: list[Point]) -> list[Point]:
    """Douglas-Peucker simplification in a consistent direction on both sides of a border."""
    (x, y), (u, v) = chain[0], chain[-1]
    if (x, y) > (u, v):
        return _simplify(chain[::-1])[::-1]
    dx, dy = (u - x) / 3, (v - y) / 2
    length = hypot(dx, dy)

    def distance(point: Point) -> float:
        a, b = (point[0] - x) / 3, (point[1] - y) / 2
        if not length:
            return hypot(a, b)
        t = min(1, max(0, (a * dx + b * dy) / length**2))
        return hypot(a - t * dx, b - t * dy)

    split = max(range(len(chain)), key=lambda i: distance(chain[i]))
    if distance(chain[split]) <= 0.9:
        return [chain[0], chain[-1]]
    return _simplify(chain[: split + 1])[:-1] + _simplify(chain[split:])


def _anchor(mask: np.ndarray) -> Point:
    """Inset until only interior cells remain, even on islands and concave peninsulas."""
    rows, cols = np.where(mask)
    top, left = int(rows.min()), int(cols.min())
    inside = mask[top : rows.max() + 1, left : cols.max() + 1]
    while True:
        padded = np.pad(inside, 1)
        inset = inside & padded[2:, 1:-1] & padded[:-2, 1:-1] & padded[1:-1, 2:] & padded[1:-1, :-2]
        if not inset.any():
            break
        inside = inset
    ys, xs = np.where(inside)
    i = np.argmin((ys + top - rows.mean()) ** 2 + (xs + left - cols.mean()) ** 2)
    col, row = int(xs[i]) + left, int(ys[i]) + top
    return 3 * col, 2 * row + col % 2


def outlines(cells: np.ndarray) -> dict[int, ProvinceShape]:
    """Project the land grid into a 1056 by 640 browser view. Zero denotes water or void."""
    _, cols = np.nonzero(cells)
    offset = 528 - (int(cols.max()) + int(cols.min())) // 2

    def project(p: Point) -> tuple[float, float]:
        # Flip the northward row axis and fit 720 rows between two 32-unit margins.
        return offset + round(p[0] / 3, 1), 32 + (cells.shape[0] * 2 - p[1]) * 2 / 5

    result = {}
    for owner, edges in _boundaries(cells).items():
        paths = []
        for ring in _rings(edges):
            points = list(map(project, ring))
            if len(set(points)) >= 3:
                paths.append("M" + " ".join(f"{x:g},{y:g}" for x, y in points) + "Z")
        if not paths:
            raise ValueError(f"Province {owner} vanished during simplification")
        x, y = project(_anchor(cells == owner))
        result[owner] = ProvinceShape(path="".join(paths), x=x, y=y)
    return result


def generate(game: str, raw: bytes) -> dict[str, ProvinceShape]:
    catalog = load_campaign_map(game)
    if not catalog or not any(
        sha256(raw).hexdigest() == s["sha256"]
        for s in catalog["sources"]
        if s["url"].endswith("/map.hex")
    ):
        raise ValueError(f"Expected the pinned {game} hex map")
    model = parse_hex(raw)
    regions = catalog["regions"]
    provinces = sorted({r["province"] for r in regions.values()})
    owners = {key: i for i, key in enumerate(provinces, 1)}
    ids, sea, _ = model.arrays()
    lookup = np.array(
        [owners[regions[key]["province"]] if key in regions else 0 for key in model.land_regions]
    )
    cells = np.zeros_like(ids)
    land = ~sea & (ids >= 0)
    cells[land] = lookup[ids[land]]
    shapes = outlines(cells)
    return {key: shapes[i] for key, i in owners.items()}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("game", choices=["rome2", "attila"])
    parser.add_argument("hex_file", type=Path)
    args = parser.parse_args()
    shapes = generate(args.game, args.hex_file.read_bytes())
    path = Path("web/src/maps") / f"{args.game}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(shapes, indent=4) + "\n")


if __name__ == "__main__":
    main()
