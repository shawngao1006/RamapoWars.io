import {
  Execution,
  Game,
  OwnerComp,
  Unit,
  UnitType,
  isUnit,
} from "../game/Game";
import { TileRef } from "../game/GameMap";

export class VehicleFactoryExecution implements Execution {
  private factory: Unit | undefined;
  private mg: Game | undefined;
  private active = true;

  constructor(
    private readonly input: (OwnerComp & { tile: TileRef }) | Unit,
  ) {}

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
    if (isUnit(this.input)) {
      this.factory = this.input;
    } else {
      const spawnTile = this.input.owner.canBuild(
        UnitType.VehicleFactory,
        this.input.tile,
      );
      if (spawnTile === false) {
        console.warn(
          `VehicleFactoryExecution: cannot build for ${this.input.owner.name()}`,
        );
        this.active = false;
        return;
      }
      const cost = mg.unitInfo(UnitType.VehicleFactory).cost(this.input.owner);
      if (this.input.owner.gold() < cost) {
        console.warn("VehicleFactoryExecution: not enough gold");
        this.active = false;
        return;
      }
      this.factory = this.input.owner.buildUnit(
        UnitType.VehicleFactory,
        spawnTile,
        {},
      );
    }
  }

  tick(_ticks: number): void {
    if (!this.factory?.isActive()) {
      this.active = false;
    }
  }

  isActive(): boolean {
    return this.active && (this.factory?.isActive() ?? true);
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
