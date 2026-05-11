import { Execution, Game, Player, UnitType } from "../game/Game";

const COLONY_RADIUS = 5;
const EXTENDED_COLONY_RADIUS = 60;

export class LandPlaneExecution implements Execution {
  constructor(
    private readonly player: Player,
    private readonly unitId: number,
  ) {}

  init(mg: Game, _ticks: number): void {
    const plane =
      this.player
        .units(UnitType.FighterPlane)
        .find((u) => u.id() === this.unitId) ??
      this.player
        .units(UnitType.BomberPlane)
        .find((u) => u.id() === this.unitId);

    if (!plane || !plane.isActive()) {
      console.warn(`LandPlaneExecution: plane ${this.unitId} not found or inactive`);
      return;
    }

    const landingTile = plane.tile();
    const cx = mg.x(landingTile);
    const cy = mg.y(landingTile);

    let conquered = 0;

    // First try the normal colony radius, conquering non-ocean tiles
    for (let dx = -COLONY_RADIUS; dx <= COLONY_RADIUS; dx++) {
      for (let dy = -COLONY_RADIUS; dy <= COLONY_RADIUS; dy++) {
        if (Math.abs(dx) + Math.abs(dy) > COLONY_RADIUS) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (!mg.isValidCoord(nx, ny)) continue;
        const ref = mg.ref(nx, ny);
        if (mg.isOcean(ref)) continue;
        const owner = mg.owner(ref);
        if (owner.isPlayer() && owner.isFriendly(this.player)) continue;
        this.player.conquer(ref);
        conquered++;
      }
    }

    // If no land was found nearby (e.g. plane is over open ocean), search
    // a wider radius so the player always gets some territory
    if (conquered === 0) {
      for (let dx = -EXTENDED_COLONY_RADIUS; dx <= EXTENDED_COLONY_RADIUS; dx++) {
        for (let dy = -EXTENDED_COLONY_RADIUS; dy <= EXTENDED_COLONY_RADIUS; dy++) {
          if (Math.abs(dx) + Math.abs(dy) > EXTENDED_COLONY_RADIUS) continue;
          const nx = cx + dx;
          const ny = cy + dy;
          if (!mg.isValidCoord(nx, ny)) continue;
          const ref = mg.ref(nx, ny);
          if (mg.isOcean(ref)) continue;
          const owner = mg.owner(ref);
          if (owner.isPlayer() && owner.isFriendly(this.player)) continue;
          this.player.conquer(ref);
          conquered++;
        }
      }
    }

    plane.delete(false);
  }

  tick(_ticks: number): void {}

  isActive(): boolean {
    return false;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
