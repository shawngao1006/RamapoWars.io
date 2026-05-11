import { UnitType } from "../../core/game/Game";

export type UIState = {
  attackRatio: number;
  donateTroopRatio: number;
  donateGoldRatio: number;
  ghostStructure: UnitType | null;
  suppressNextClick: boolean;
  suppressNextContextMenu: boolean;
};
