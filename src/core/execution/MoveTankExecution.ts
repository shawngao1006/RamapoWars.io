import { Execution, Game, Player, UnitType } from "../game/Game";
import { TileRef } from "../game/GameMap";

export class MoveTankExecution implements Execution {
  constructor(
    private readonly owner: Player,
    private readonly unitId: number,
    private readonly position: TileRef,
  ) {}

  init(mg: Game, _ticks: number): void {
    if (!mg.isValidRef(this.position)) {
      console.warn(`MoveTankExecution: invalid position ${this.position}`);
      return;
    }

    const tank =
      this.owner
        .units(UnitType.LightTank)
        .find((u) => u.id() === this.unitId) ??
      this.owner
        .units(UnitType.HeavyTank)
        .find((u) => u.id() === this.unitId);

    if (!tank) {
      console.warn(`MoveTankExecution: tank ${this.unitId} not found`);
      return;
    }
    if (!tank.isActive()) {
      console.warn("MoveTankExecution: tank is not active");
      return;
    }

    tank.setTargetTile(this.position);
  }

  tick(_ticks: number): void {}

  isActive(): boolean {
    return false;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
