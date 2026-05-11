import { Execution, Game, MessageType, Player, UnitType } from "../game/Game";
import { AirWarshipExecution } from "./AirWarshipExecution";
import { BomberPlaneExecution } from "./BomberPlaneExecution";
import { FighterPlaneExecution } from "./FighterPlaneExecution";

export class BuildPlaneExecution implements Execution {
  constructor(
    private readonly player: Player,
    private readonly airportId: number,
    private readonly planeType:
      | UnitType.FighterPlane
      | UnitType.BomberPlane
      | UnitType.AirWarship,
    private readonly ignoreDisabled = false,
  ) {}

  init(mg: Game, _ticks: number): void {
    const airport =
      this.player
        .units(UnitType.Airport)
        .find((u) => u.id() === this.airportId) ??
      this.player
        .units(UnitType.AircraftCarrier)
        .find((u) => u.id() === this.airportId);

    if (!airport) {
      console.warn(`BuildPlaneExecution: airport ${this.airportId} not found`);
      return;
    }
    if (!airport.isActive()) {
      console.warn("BuildPlaneExecution: airport is not active");
      return;
    }

    if (!this.ignoreDisabled && mg.config().isUnitDisabled(this.planeType)) {
      mg.displayMessage(
        "YOU CANNOT BUILD THIS",
        MessageType.ATTACK_FAILED,
        this.player.id(),
      );
      return;
    }

    const spawnTile = airport.tile();

    if (this.planeType === UnitType.FighterPlane) {
      const cost = mg.unitInfo(UnitType.FighterPlane).cost(this.player);
      if (this.player.gold() < cost) {
        console.warn("BuildPlaneExecution: not enough gold for fighter");
        return;
      }
      const plane = this.player.buildUnit(UnitType.FighterPlane, spawnTile, {}, this.ignoreDisabled);
      mg.addExecution(new FighterPlaneExecution(plane));
    } else if (this.planeType === UnitType.BomberPlane) {
      const cost = mg.unitInfo(UnitType.BomberPlane).cost(this.player);
      if (this.player.gold() < cost) {
        console.warn("BuildPlaneExecution: not enough gold for bomber");
        return;
      }
      const plane = this.player.buildUnit(UnitType.BomberPlane, spawnTile, {}, this.ignoreDisabled);
      plane.setPatrolTile(spawnTile);
      mg.addExecution(new BomberPlaneExecution(plane));
    } else {
      const cost = mg.unitInfo(UnitType.AirWarship).cost(this.player);
      if (this.player.gold() < cost) {
        console.warn("BuildPlaneExecution: not enough gold for air warship");
        return;
      }
      const airWarship = this.player.buildUnit(
        UnitType.AirWarship,
        spawnTile,
        { patrolTile: spawnTile },
        this.ignoreDisabled,
      );
      mg.addExecution(new AirWarshipExecution(airWarship));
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
