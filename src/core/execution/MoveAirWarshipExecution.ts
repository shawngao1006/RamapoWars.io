import { Execution, Game, Player, UnitType } from "../game/Game";
import { TileRef } from "../game/GameMap";

export class MoveAirWarshipExecution implements Execution {
  constructor(
    private readonly owner: Player,
    private readonly unitId: number,
    private readonly position: TileRef,
    private readonly wander = false,
  ) {}

  init(mg: Game, _ticks: number): void {
    if (!mg.isValidRef(this.position)) {
      console.warn(
        `MoveAirWarshipExecution: position ${this.position} not valid`,
      );
      return;
    }
    const airWarship = this.owner
      .units(UnitType.AirWarship)
      .find((u) => u.id() === this.unitId);
    if (!airWarship) {
      console.warn("MoveAirWarshipExecution: air warship not found");
      return;
    }
    if (!airWarship.isActive()) {
      console.warn("MoveAirWarshipExecution: air warship is not active");
      return;
    }

    if (this.wander) {
      airWarship.setPatrolTile(airWarship.tile());
      airWarship.setTargetTile(undefined);
    } else {
      airWarship.setPatrolTile(undefined);
      airWarship.setTargetTile(this.position);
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
