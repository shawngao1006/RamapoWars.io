import { Execution, Game, Player, PlayerType } from "../game/Game";
import { PseudoRandom } from "../PseudoRandom";
import { TileRef } from "../game/GameMap";
import { getSpawnTiles } from "./Util";
import { PlayerExecution } from "./PlayerExecution";

const MIN_ENEMY_BUFFER = 15; // Minimum Manhattan distance from any enemy tile

export class AutoSpawnExecution implements Execution {
  private active = true;
  private mg: Game | undefined;
  private readonly random: PseudoRandom;

  constructor(seed: number) {
    this.random = new PseudoRandom(seed + 9999);
  }

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
  }

  tick(ticks: number): void {
    if (this.mg === undefined) throw new Error("Not initialized");

    const spawnPhaseEnd = this.mg.config().numSpawnPhaseTurns();
    if (ticks < spawnPhaseEnd) return;

    this.active = false;

    for (const player of this.mg.allPlayers()) {
      if (player.type() !== PlayerType.Human) continue;
      if (player.hasSpawned()) continue;

      const tile = this.findSpawnTile(player);
      if (tile === null) {
        console.warn(
          `AutoSpawnExecution: could not find spawn tile for player ${player.name()}`,
        );
        continue;
      }

      player.tiles().forEach((t) => player.relinquish(t));
      getSpawnTiles(this.mg, tile).forEach((t) => {
        player.conquer(t);
      });

      if (!player.hasSpawned()) {
        this.mg.addExecution(new PlayerExecution(player));
      }
      player.setHasSpawned(true);
    }
  }

  /**
   * Find a suitable spawn tile for the given player.
   * Tries to find an unowned land tile with a buffer from all enemy territory.
   * Falls back to any unowned land tile if no buffered tile is found.
   */
  private findSpawnTile(player: Player): TileRef | null {
    if (this.mg === undefined) return null;

    // First pass: try to find a tile with a safe buffer from enemies (500 random attempts)
    for (let attempt = 0; attempt < 500; attempt++) {
      const x = this.random.nextInt(0, this.mg.width() - 1);
      const y = this.random.nextInt(0, this.mg.height() - 1);
      const tile = this.mg.ref(x, y);
      if (
        this.mg.isLand(tile) &&
        !this.mg.hasOwner(tile) &&
        this.isSafeSpawnTile(tile, player)
      ) {
        return tile;
      }
    }

    // Second pass: fall back to any unowned land tile (no buffer requirement)
    for (let attempt = 0; attempt < 500; attempt++) {
      const x = this.random.nextInt(0, this.mg.width() - 1);
      const y = this.random.nextInt(0, this.mg.height() - 1);
      const tile = this.mg.ref(x, y);
      if (this.mg.isLand(tile) && !this.mg.hasOwner(tile)) {
        return tile;
      }
    }

    // Last resort: systematic scan of the map
    const w = this.mg.width();
    const h = this.mg.height();
    const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 5000)));
    for (let x = 0; x < w; x += step) {
      for (let y = 0; y < h; y += step) {
        if (!this.mg.isValidCoord(x, y)) continue;
        const tile = this.mg.ref(x, y);
        if (this.mg.isLand(tile) && !this.mg.hasOwner(tile)) {
          return tile;
        }
      }
    }

    return null;
  }

  /**
   * Check if a tile has a minimum buffer distance from any enemy-owned territory.
   * Friendly (allied) territory is not a concern.
   */
  private isSafeSpawnTile(tile: TileRef, _player: Player): boolean {
    if (this.mg === undefined) return false;
    // Use BFS-style neighbor check within a small radius
    const x = this.mg.x(tile);
    const y = this.mg.y(tile);
    const buf = MIN_ENEMY_BUFFER;
    for (let dx = -buf; dx <= buf; dx++) {
      for (let dy = -buf; dy <= buf; dy++) {
        if (Math.abs(dx) + Math.abs(dy) > buf) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (!this.mg.isValidCoord(nx, ny)) continue;
        const neighbor = this.mg.ref(nx, ny);
        if (this.mg.hasOwner(neighbor)) {
          return false; // Too close to existing territory
        }
      }
    }
    return true;
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return true;
  }
}
