import { GameMap, TileRef, euclDistFN } from "../game/GameMap";

export function getSpawnTiles(gm: GameMap, tile: TileRef): TileRef[] {
  return Array.from(gm.bfs(tile, euclDistFN(tile, 4, true))).filter(
    (t) => !gm.hasOwner(t) && gm.isLand(t),
  );
}

// Horizontal distance between two x-coordinates, optionally wrap-aware.
function hdist(xa: number, xb: number, wraps: boolean, width: number): number {
  const direct = Math.abs(xa - xb);
  return wraps ? Math.min(direct, width - direct) : direct;
}

export function closestTwoTiles(
  gm: GameMap,
  x: Iterable<TileRef>,
  y: Iterable<TileRef>,
): { x: TileRef; y: TileRef } | null {
  const xSorted = Array.from(x).sort((a, b) => gm.x(a) - gm.x(b));
  const ySorted = Array.from(y).sort((a, b) => gm.x(a) - gm.x(b));

  if (xSorted.length === 0 || ySorted.length === 0) {
    return null;
  }

  const wraps = gm.wrapsHorizontally();
  const width = gm.width();

  // For non-wrapping maps, use the fast O(n+m) sorted-merge sweep.
  if (!wraps) {
    let i = 0;
    let j = 0;
    let minDistance = Infinity;
    let result = { x: xSorted[0], y: ySorted[0] };

    while (i < xSorted.length && j < ySorted.length) {
      const cx = xSorted[i];
      const cy = ySorted[j];
      const distance =
        Math.abs(gm.x(cx) - gm.x(cy)) + Math.abs(gm.y(cx) - gm.y(cy));

      if (distance < minDistance) {
        minDistance = distance;
        result = { x: cx, y: cy };
      }

      if (i === xSorted.length - 1) {
        j++;
      } else if (j === ySorted.length - 1) {
        i++;
      } else if (gm.x(cx) < gm.x(cy)) {
        i++;
      } else {
        j++;
      }
    }
    return result;
  }

  // For wrapping maps (World / GiantWorldMap): the wrap boundary means tiles
  // near x=0 and tiles near x=width can be close via the edge.  We use a
  // two-pointer pass for direct distance, then a brute-force check limited to
  // tiles within the outer 25% of each edge — the only tiles that could be
  // closer via the wrap than via the direct path.
  let minDistance = Infinity;
  let result = { x: xSorted[0], y: ySorted[0] };

  // Fast direct sweep
  let i = 0;
  let j = 0;
  while (i < xSorted.length && j < ySorted.length) {
    const cx = xSorted[i];
    const cy = ySorted[j];
    const distance =
      hdist(gm.x(cx), gm.x(cy), wraps, width) +
      Math.abs(gm.y(cx) - gm.y(cy));

    if (distance < minDistance) {
      minDistance = distance;
      result = { x: cx, y: cy };
    }

    if (i === xSorted.length - 1) {
      j++;
    } else if (j === ySorted.length - 1) {
      i++;
    } else if (gm.x(cx) < gm.x(cy)) {
      i++;
    } else {
      j++;
    }
  }

  // Wrap boundary check: tiles in the outer 25% of each edge on EITHER set
  // can potentially be wrap-closer. Brute-force those small subsets.
  const edgeFraction = width * 0.25;
  const xEdge = xSorted.filter(
    (t) => gm.x(t) < edgeFraction || gm.x(t) > width - edgeFraction,
  );
  const yEdge = ySorted.filter(
    (t) => gm.x(t) < edgeFraction || gm.x(t) > width - edgeFraction,
  );

  for (const xa of xEdge) {
    for (const yb of ySorted) {
      const dist =
        hdist(gm.x(xa), gm.x(yb), true, width) +
        Math.abs(gm.y(xa) - gm.y(yb));
      if (dist < minDistance) {
        minDistance = dist;
        result = { x: xa, y: yb };
      }
    }
  }

  for (const yb of yEdge) {
    for (const xa of xSorted) {
      const dist =
        hdist(gm.x(xa), gm.x(yb), true, width) +
        Math.abs(gm.y(xa) - gm.y(yb));
      if (dist < minDistance) {
        minDistance = dist;
        result = { x: xa, y: yb };
      }
    }
  }

  return result;
}
