import { Execution, Game, Player, UnitType } from "../game/Game";
import { releaseCarrierPlanes } from "./CarrierStorage";
import { FighterPlaneExecution } from "./FighterPlaneExecution";
import { BomberPlaneExecution } from "./BomberPlaneExecution";
import { AirWarshipExecution } from "./AirWarshipExecution";

export class ReleasePlanesExecution implements Execution {
  constructor(
    private readonly owner: Player,
    private readonly carrierId: number,
  ) {}

  init(mg: Game, _ticks: number): void {
    const carrier = this.owner
      .units(UnitType.AircraftCarrier)
      .find((u) => u.id() === this.carrierId);

    if (!carrier || !carrier.isActive()) {
      console.warn("ReleasePlanesExecution: carrier not found or inactive");
      return;
    }

    const carrierTile = carrier.tile();
    const stored = releaseCarrierPlanes(this.carrierId);

    for (const storedPlane of stored) {
      const { type } = storedPlane;
      const cost = mg.unitInfo(type).cost(this.owner);
      // Add gold back so buildUnit can deduct it (net zero — planes already paid for)
      this.owner.addGold(cost);

      if (type === UnitType.FighterPlane) {
        const unit = this.owner.buildUnit(UnitType.FighterPlane, carrierTile, {});
        mg.addExecution(new FighterPlaneExecution(unit));
      } else if (type === UnitType.BomberPlane) {
        const unit = this.owner.buildUnit(UnitType.BomberPlane, carrierTile, {});
        mg.addExecution(new BomberPlaneExecution(unit));
      } else if (type === UnitType.AirWarship) {
        const unit = this.owner.buildUnit(UnitType.AirWarship, carrierTile, {
          patrolTile: carrierTile,
        });
        mg.addExecution(new AirWarshipExecution(unit));
      }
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
