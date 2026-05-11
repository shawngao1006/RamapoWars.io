import { UnitType } from "../game/Game";

export type StoredPlane = {
  type: UnitType.FighterPlane | UnitType.BomberPlane | UnitType.AirWarship;
};

const carrierStorage = new Map<number, StoredPlane[]>();

export function storeCarrierPlanes(carrierId: number, planes: StoredPlane[]): void {
  const existing = carrierStorage.get(carrierId) ?? [];
  carrierStorage.set(carrierId, [...existing, ...planes]);
}

export function releaseCarrierPlanes(carrierId: number): StoredPlane[] {
  const planes = carrierStorage.get(carrierId) ?? [];
  carrierStorage.set(carrierId, []);
  return planes;
}

export function getStoredCount(carrierId: number): number {
  return (carrierStorage.get(carrierId) ?? []).length;
}
