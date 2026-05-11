import { Execution, Game, MessageType, Player, UnitType } from "../game/Game";
import { LightTankExecution } from "./LightTankExecution";
import { HeavyTankExecution } from "./HeavyTankExecution";

export class BuildTankExecution implements Execution {
  constructor(
    private readonly player: Player,
    private readonly factoryId: number,
    private readonly tankType: UnitType.LightTank | UnitType.HeavyTank,
    private readonly ignoreDisabled = false,
  ) {}

  init(mg: Game, _ticks: number): void {
    const factory = this.player
      .units(UnitType.VehicleFactory)
      .find((u) => u.id() === this.factoryId);

    if (!factory) {
      console.warn(`BuildTankExecution: factory ${this.factoryId} not found`);
      return;
    }
    if (!factory.isActive()) {
      console.warn("BuildTankExecution: factory is not active");
      return;
    }

    if (!this.ignoreDisabled && mg.config().isUnitDisabled(this.tankType)) {
      mg.displayMessage(
        "YOU CANNOT BUILD THIS",
        MessageType.ATTACK_FAILED,
        this.player.id(),
      );
      return;
    }

    const spawnTile = factory.tile();
    const cost = mg.unitInfo(this.tankType).cost(this.player);
    if (this.player.gold() < cost) {
      console.warn(`BuildTankExecution: not enough gold for ${this.tankType}`);
      return;
    }

    if (this.tankType === UnitType.LightTank) {
      const tank = this.player.buildUnit(UnitType.LightTank, spawnTile, {}, this.ignoreDisabled);
      mg.addExecution(new LightTankExecution(tank));
    } else {
      const tank = this.player.buildUnit(UnitType.HeavyTank, spawnTile, {}, this.ignoreDisabled);
      mg.addExecution(new HeavyTankExecution(tank));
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
