import { AStar, PathFindResultType } from "./AStar";
import { GameMap, TileRef } from "../game/GameMap";
import { GraphAdapter, SerialAStar } from "./SerialAStar";
import { Cell } from "../game/Game";

export class GameMapAdapter implements GraphAdapter<TileRef> {
  private readonly waterPenalty = 3;
  constructor(
    private readonly gameMap: GameMap,
    private readonly waterPath: boolean,
    // Optional checker that resolves water-nuke state for a tile.
    // Needed when gameMap is the miniMap (which doesn't carry dynamic state).
    private readonly waterNukeChecker?: (ref: TileRef) => boolean,
  ) {}

  private hasWaterNukeEff(ref: TileRef): boolean {
    return this.waterNukeChecker
      ? this.waterNukeChecker(ref)
      : this.gameMap.hasWaterNuke(ref);
  }

  neighbors(node: TileRef): TileRef[] {
    return this.gameMap.neighbors(node);
  }

  cost(node: TileRef): number {
    let base = this.gameMap.cost(node);
    // Avoid crossing water when possible
    if (
      !this.waterPath &&
      (this.gameMap.isWater(node) || this.hasWaterNukeEff(node))
    ) {
      base += this.waterPenalty;
    }
    // For water paths, penalise tiles adjacent to calm belt so the pathfinder
    // routes well away from calm belt edges. This prevents the upscaled
    // full-resolution path from accidentally stepping on a calm belt tile
    // through a narrow boundary gap (e.g. Reverse Mountain exits).
    if (
      this.waterPath &&
      this.gameMap.isWater(node) &&
      !this.gameMap.isCalmBelt(node)
    ) {
      const nbrs = this.gameMap.neighbors(node);
      if (nbrs.some((n) => this.gameMap.isCalmBelt(n))) {
        base += 8;
      }
    }
    return base;
  }

  position(node: TileRef): { x: number; y: number } {
    return { x: this.gameMap.x(node), y: this.gameMap.y(node) };
  }

  heuristic(a: TileRef, b: TileRef): number {
    const ax = this.gameMap.x(a);
    const ay = this.gameMap.y(a);
    const bx = this.gameMap.x(b);
    const by = this.gameMap.y(b);
    let dx = Math.abs(ax - bx);
    if (this.gameMap.wrapsHorizontally()) {
      dx = Math.min(dx, this.gameMap.width() - dx);
    }
    return 2 * (dx + Math.abs(ay - by));
  }

  isTraversable(from: TileRef, to: TileRef): boolean {
    const toWater =
      this.gameMap.isWater(to) || this.hasWaterNukeEff(to);
    if (this.waterPath) {
      if (toWater) {
        if (this.gameMap.isCalmBelt(to)) return false;
        return true;
      }
      // Allow ships to land on an effective shore: a land tile that borders a
      // water-nuked tile (newly exposed by a water nuke), but only when the
      // departing tile is itself water/water-nuked.
      const fromWater =
        this.gameMap.isWater(from) || this.hasWaterNukeEff(from);
      const toEffectiveShore =
        this.gameMap.isLand(to) &&
        this.gameMap.neighbors(to).some((n) => this.hasWaterNukeEff(n));
      return fromWater && toEffectiveShore;
    }
    // Allow water access from/to shore (including effective shore next to water nuke)
    const fromShore =
      this.gameMap.isShoreline(from) ||
      (this.gameMap.isLand(from) &&
        this.gameMap.neighbors(from).some((n) => this.hasWaterNukeEff(n)));
    const toShore =
      this.gameMap.isShoreline(to) ||
      (this.gameMap.isLand(to) &&
        this.gameMap.neighbors(to).some((n) => this.hasWaterNukeEff(n)));
    return !toWater || fromShore || toShore;
  }
}
export class MiniAStar implements AStar<TileRef> {
  private readonly aStar: AStar<TileRef>;

  constructor(
    private readonly gameMap: GameMap,
    private readonly miniMap: GameMap,
    private readonly src: TileRef | TileRef[],
    private readonly dst: TileRef,
    iterations: number,
    maxTries: number,
    waterPath = true,
    directionChangePenalty = 0,
  ) {
    const srcArray: TileRef[] = Array.isArray(src) ? src : [src];
    const miniSrc = srcArray.map((srcPoint) =>
      this.miniMap.ref(
        Math.min(Math.floor(gameMap.x(srcPoint) / 2), miniMap.width() - 1),
        Math.min(Math.floor(gameMap.y(srcPoint) / 2), miniMap.height() - 1),
      ),
    );

    const miniDst = this.miniMap.ref(
      Math.min(Math.floor(gameMap.x(dst) / 2), miniMap.width() - 1),
      Math.min(Math.floor(gameMap.y(dst) / 2), miniMap.height() - 1),
    );

    // The miniMap doesn't carry dynamic state (e.g. water-nuke bits), so we
    // build a checker that maps each miniMap tile back to the 2×2 block of
    // full-resolution tiles and returns true if any of them has a water nuke.
    const waterNukeChecker = (miniRef: TileRef): boolean => {
      const mx = miniMap.x(miniRef);
      const my = miniMap.y(miniRef);
      for (let dx = 0; dx <= 1; dx++) {
        for (let dy = 0; dy <= 1; dy++) {
          const fx = mx * 2 + dx;
          const fy = my * 2 + dy;
          if (
            gameMap.isValidCoord(fx, fy) &&
            gameMap.hasWaterNuke(gameMap.ref(fx, fy))
          ) {
            return true;
          }
        }
      }
      return false;
    };

    this.aStar = new SerialAStar(
      miniSrc,
      miniDst,
      iterations,
      maxTries,
      new GameMapAdapter(miniMap, waterPath, waterNukeChecker),
      directionChangePenalty,
    );
  }

  compute(): PathFindResultType {
    return this.aStar.compute();
  }

  reconstructPath(): TileRef[] {
    let cellSrc: Cell | undefined;
    if (!Array.isArray(this.src)) {
      cellSrc = new Cell(this.gameMap.x(this.src), this.gameMap.y(this.src));
    }
    const cellDst = new Cell(
      this.gameMap.x(this.dst),
      this.gameMap.y(this.dst),
    );
    const upscaled = fixExtremes(
      upscalePath(
        this.aStar
          .reconstructPath()
          .map((tr) => new Cell(this.miniMap.x(tr), this.miniMap.y(tr))),
        2,
        this.miniMap.wrapsHorizontally() ? this.miniMap.width() : undefined,
      ),
      cellDst,
      cellSrc,
    );
    return upscaled.map((c) => this.gameMap.ref(c.x, c.y));
  }
}

function fixExtremes(upscaled: Cell[], cellDst: Cell, cellSrc?: Cell): Cell[] {
  if (cellSrc !== undefined) {
    const srcIndex = findCell(upscaled, cellSrc);
    if (srcIndex === -1) {
      // didnt find the start tile in the path
      upscaled.unshift(cellSrc);
    } else if (srcIndex !== 0) {
      // found start tile but not at the start
      // remove all tiles before the start tile
      upscaled = upscaled.slice(srcIndex);
    }
  }

  const dstIndex = findCell(upscaled, cellDst);
  if (dstIndex === -1) {
    // didnt find the dst tile in the path
    upscaled.push(cellDst);
  } else if (dstIndex !== upscaled.length - 1) {
    // found dst tile but not at the end
    // remove all tiles after the dst tile
    upscaled = upscaled.slice(0, dstIndex + 1);
  }
  return upscaled;
}

function upscalePath(
  path: Cell[],
  scaleFactor = 2,
  miniMapWidth?: number,
): Cell[] {
  // Scale up each point
  const scaledPath = path.map(
    (point) => new Cell(point.x * scaleFactor, point.y * scaleFactor),
  );

  const smoothPath: Cell[] = [];

  // Half-width in scaled coordinates; any step wider than this crosses the
  // horizontal wrap boundary and must not be linearly interpolated (doing so
  // would draw intermediate cells straight through land on the far side).
  const scaledHalfWidth =
    miniMapWidth !== undefined ? (miniMapWidth * scaleFactor) / 2 : Infinity;

  for (let i = 0; i < scaledPath.length - 1; i++) {
    const current = scaledPath[i];
    const next = scaledPath[i + 1];

    // Add the current point
    smoothPath.push(current);

    const dx = next.x - current.x;
    const dy = next.y - current.y;

    // Skip interpolation for wrap-crossing steps — the ship teleports to the
    // other side of the world rather than cutting through land.
    if (Math.abs(dx) > scaledHalfWidth) {
      continue;
    }

    // Calculate number of steps needed
    const distance = Math.max(Math.abs(dx), Math.abs(dy));
    const steps = distance;

    // Add intermediate points
    for (let step = 1; step < steps; step++) {
      smoothPath.push(
        new Cell(
          Math.round(current.x + (dx * step) / steps),
          Math.round(current.y + (dy * step) / steps),
        ),
      );
    }
  }

  // Add the last point
  if (scaledPath.length > 0) {
    smoothPath.push(scaledPath[scaledPath.length - 1]);
  }

  return smoothPath;
}

function findCell(upscaled: Cell[], cellDst: Cell): number {
  for (let i = 0; i < upscaled.length; i++) {
    if (upscaled[i].x === cellDst.x && upscaled[i].y === cellDst.y) {
      return i;
    }
  }
  return -1;
}
