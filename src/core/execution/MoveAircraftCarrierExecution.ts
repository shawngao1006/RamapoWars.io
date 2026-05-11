import { Execution, Game, Player, UnitType } from "../game/Game";
import { TileRef } from "../game/GameMap";

export class MoveAircraftCarrierExecution implements Execution {
  constructor(
    private readonly owner: Player,
    private readonly unitId: number,
    private readonly position: TileRef,
  ) {}

  init(mg: Game, _ticks: number): void {
    if (!mg.isValidRef(this.position)) {
      console.warn(
        `MoveAircraftCarrierExecution: position ${this.position} not valid`,
      );
      return;
    }
    const carrier = this.owner
      .units(UnitType.AircraftCarrier)
      .find((u) => u.id() === this.unitId);
    if (!carrier) {
      console.warn("MoveAircraftCarrierExecution: carrier not found");
      return;
    }
    if (!carrier.isActive()) {
      console.warn("MoveAircraftCarrierExecution: carrier is not active");
      return;
    }
    carrier.setPatrolTile(undefined);
    carrier.setTargetTile(this.position);
  }

  tick(_ticks: number): void {}

  isActive(): boolean {
    return false;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
