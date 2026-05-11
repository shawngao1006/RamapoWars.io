import {
  Execution,
  Game,
  OwnerComp,
  Player,
  Unit,
  UnitType,
  isUnit,
} from "../game/Game";
import { TileRef } from "../game/GameMap";

export class AirportExecution implements Execution {
  private airport: Unit | undefined;
  private mg: Game | undefined;
  private active = true;

  constructor(
    private readonly input: (OwnerComp & { tile: TileRef }) | Unit,
  ) {}

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
    if (isUnit(this.input)) {
      this.airport = this.input;
    } else {
      const spawnTile = this.input.owner.canBuild(
        UnitType.Airport,
        this.input.tile,
      );
      if (spawnTile === false) {
        console.warn(
          `AirportExecution: cannot build airport for ${this.input.owner.name()}`,
        );
        this.active = false;
        return;
      }
      const cost = mg.unitInfo(UnitType.Airport).cost(this.input.owner);
      if (this.input.owner.gold() < cost) {
        console.warn("AirportExecution: not enough gold");
        this.active = false;
        return;
      }
      this.airport = this.input.owner.buildUnit(
        UnitType.Airport,
        spawnTile,
        {},
      );
    }
  }

  tick(_ticks: number): void {
    if (!this.airport?.isActive()) {
      this.active = false;
    }
  }

  isActive(): boolean {
    return this.active && (this.airport?.isActive() ?? true);
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
