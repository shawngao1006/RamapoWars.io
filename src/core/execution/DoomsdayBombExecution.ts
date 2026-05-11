import { Execution, Game, Player, Unit, UnitType } from "../game/Game";
import { TileRef } from "../game/GameMap";

export const DOOMSDAY_COUNTDOWN_TICKS = 60 * 10;

type BombState = "idle" | "countdown" | "spreading" | "done";

export class DoomsdayBombExecution implements Execution {
  private active = true;
  private mg: Game | undefined;
  private unit: Unit | null = null;
  private state: BombState = "idle";
  private triggeredAtTick = 0;
  private spreadRadius = 0;
  private centerTile: TileRef | null = null;

  constructor(
    private readonly player: Player,
    private readonly tile: TileRef,
  ) {}

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
  }

  tick(ticks: number): void {
    if (this.mg === undefined) throw new Error("Not initialized");

    if (this.state === "idle") {
      if (this.unit === null) {
        const spawn = this.player.canBuild(UnitType.DoomsdayBomb, this.tile);
        if (spawn === false) {
          this.active = false;
          return;
        }
        this.unit = this.player.buildUnit(UnitType.DoomsdayBomb, spawn, {});
        this.centerTile = this.unit.tile();
        return;
      }
      if (!this.unit.isActive()) {
        this.state = "countdown";
        this.triggeredAtTick = ticks;
        this.unit = null;
      }
      return;
    }

    if (this.state === "countdown") {
      if (ticks - this.triggeredAtTick >= DOOMSDAY_COUNTDOWN_TICKS) {
        this.state = "spreading";
        this.spreadRadius = 0;
      }
      return;
    }

    if (this.state === "spreading") {
      this.expandFallout();
    }
  }

  public isInCountdown(): boolean {
    return this.state === "countdown";
  }

  public isInSpreading(): boolean {
    return this.state === "spreading";
  }

  public getTriggeredAtTick(): number {
    return this.triggeredAtTick;
  }

  public getSpreadRadius(): number {
    return this.spreadRadius;
  }

  public getCenterTile(): TileRef | null {
    return this.centerTile;
  }

  public getBombUnit(): Unit | null {
    return this.unit;
  }

  private expandFallout(): void {
    if (this.mg === undefined || this.centerTile === null) return;

    const maxRadius = Math.max(this.mg.width(), this.mg.height());
    if (this.spreadRadius > maxRadius) {
      this.active = false;
      this.state = "done";
      return;
    }

    const bunkerProtectedTiles = this.getBunkerProtectedTiles();
    const cx = this.mg.x(this.centerTile);
    const cy = this.mg.y(this.centerTile);
    const r = this.spreadRadius;
    const rOuter2 = r * r;
    const rInner2 = (r - 1) * (r - 1);

    // Build a tile -> units lookup once per tick so we don't scan all units
    // for every tile in the ring (avoids O(ring_tiles * total_units) per tick).
    const tileToUnits = new Map<TileRef, Unit[]>();
    for (const unit of this.mg.units()) {
      if (!unit.isActive()) continue;
      const t = unit.tile();
      const existing = tileToUnits.get(t);
      if (existing !== undefined) {
        existing.push(unit);
      } else {
        tileToUnits.set(t, [unit]);
      }
    }

    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        const dist2 = dx * dx + dy * dy;
        if (dist2 > rOuter2 || dist2 <= rInner2) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (!this.mg.isValidCoord(nx, ny)) continue;
        const tile = this.mg.ref(nx, ny);
        if (bunkerProtectedTiles.has(tile)) continue;
        if (this.mg.isOcean(tile)) continue;

        const unitsOnTile = tileToUnits.get(tile);
        if (unitsOnTile !== undefined) {
          for (const unit of unitsOnTile) {
            if (unit.type() !== UnitType.DoomsdayBunker) {
              unit.delete(true, this.player);
            }
          }
        }

        const owner = this.mg.owner(tile);
        if (owner.isPlayer()) {
          (owner).relinquish(tile);
        }
        this.mg.setFallout(tile, true);
      }
    }

    this.spreadRadius++;
  }

  private getBunkerProtectedTiles(): Set<TileRef> {
    if (this.mg === undefined) return new Set();
    const protected_: Set<TileRef> = new Set();
    for (const exec of this.mg.executions()) {
      if (
        exec.isActive() &&
        "getProtectedTiles" in exec &&
        "getBunkerTile" in exec
      ) {
        const bunkerExec = exec as {
          getProtectedTiles(): Set<TileRef>;
          getBunkerTile(): TileRef | null;
        };
        if (bunkerExec.getBunkerTile() !== null) {
          for (const t of bunkerExec.getProtectedTiles()) {
            protected_.add(t);
          }
        }
      }
    }
    return protected_;
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
