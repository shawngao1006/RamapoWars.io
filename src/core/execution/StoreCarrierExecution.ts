import { Execution, Game, Player, UnitType } from "../game/Game";
import { StoredPlane, storeCarrierPlanes } from "./CarrierStorage";

const CARRIER_STORE_RADIUS = 35;

export class StoreCarrierExecution implements Execution {
  constructor(
    private readonly owner: Player,
    private readonly carrierId: number,
  ) {}

  init(mg: Game, _ticks: number): void {
    const carrier = this.owner
      .units(UnitType.AircraftCarrier)
      .find((u) => u.id() === this.carrierId);

    if (!carrier || !carrier.isActive()) {
      console.warn("StoreCarrierExecution: carrier not found or inactive");
      return;
    }

    const carrierTile = carrier.tile();

    const nearby = mg.nearbyUnits(carrierTile, CARRIER_STORE_RADIUS, [
      UnitType.FighterPlane,
      UnitType.BomberPlane,
      UnitType.AirWarship,
    ]);

    const stored: StoredPlane[] = [];
    for (const { unit } of nearby) {
      if (unit.owner() === this.owner && unit.isActive()) {
        stored.push({
          type: unit.type() as
            | UnitType.FighterPlane
            | UnitType.BomberPlane
            | UnitType.AirWarship,
        });
        unit.delete(false);
      }
    }

    if (stored.length > 0) {
      storeCarrierPlanes(this.carrierId, stored);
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
