import { Execution, Game, Player, UnitType } from "../game/Game";
import { TileRef } from "../game/GameMap";

export class MovePlaneExecution implements Execution {
  constructor(
    private readonly owner: Player,
    private readonly unitId: number,
    private readonly position: TileRef,
    private readonly wander = false,
  ) {}

  init(mg: Game, _ticks: number): void {
    if (!mg.isValidRef(this.position)) {
      console.warn(`MovePlaneExecution: invalid position ${this.position}`);
      return;
    }
    const plane =
      this.owner
        .units(UnitType.FighterPlane)
        .find((u) => u.id() === this.unitId) ??
      this.owner
        .units(UnitType.BomberPlane)
        .find((u) => u.id() === this.unitId);

    if (!plane) {
      console.warn(`MovePlaneExecution: plane ${this.unitId} not found`);
      return;
    }
    if (!plane.isActive()) {
      console.warn("MovePlaneExecution: plane is not active");
      return;
    }

    if (this.wander) {
      plane.setPatrolTile(plane.tile());
      plane.setTargetTile(undefined);
      console.log(`MovePlaneExecution: wander mode, patrolTile=${plane.tile()}`);
    } else {
      plane.setPatrolTile(undefined);
      plane.setTargetTile(this.position);
      console.log(`MovePlaneExecution: set targetTile=${this.position} on plane ${this.unitId}`);
    }
  }

  tick(_ticks: number): void {}

  isActive(): boolean {
    return false;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
