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
import { BombDefenseMissileExecution } from "./BombDefenseMissileExecution";

const BOMB_DEFENSE_RANGE = 60;
const BOMB_DEFENSE_COOLDOWN = 75;

export class BombDefenseExecution implements Execution {
  private defense: Unit | undefined;
  private mg: Game | undefined;
  private active = true;
  private lastShotTick = 0;

  constructor(
    private readonly input: (OwnerComp & { tile: TileRef }) | Unit,
  ) {}

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
    if (isUnit(this.input)) {
      this.defense = this.input;
    } else {
      const spawnTile = this.input.owner.canBuild(
        UnitType.BombDefense,
        this.input.tile,
      );
      if (spawnTile === false) {
        console.warn("BombDefenseExecution: cannot build bomb defense");
        this.active = false;
        return;
      }
      const cost = mg.unitInfo(UnitType.BombDefense).cost(this.input.owner);
      if (this.input.owner.gold() < cost) {
        console.warn("BombDefenseExecution: not enough gold");
        this.active = false;
        return;
      }
      this.defense = this.input.owner.buildUnit(
        UnitType.BombDefense,
        spawnTile,
        {},
      );
    }
  }

  tick(ticks: number): void {
    if (!this.defense || !this.mg) return;
    if (!this.defense.isActive()) {
      this.active = false;
      return;
    }
    if (ticks - this.lastShotTick < BOMB_DEFENSE_COOLDOWN) return;

    const nearby = this.mg.nearbyUnits(
      this.defense.tile(),
      BOMB_DEFENSE_RANGE,
      [UnitType.FighterPlane, UnitType.BomberPlane],
    );
    for (const { unit } of nearby) {
      if (
        unit.owner() !== this.defense.owner() &&
        !unit.owner().isFriendly(this.defense.owner()) &&
        unit.hasHealth()
      ) {
        this.mg.addExecution(
          new BombDefenseMissileExecution(
            this.defense.tile(),
            this.defense.owner(),
            this.defense,
            unit,
          ),
        );
        this.lastShotTick = ticks;
        break;
      }
    }
  }

  isActive(): boolean {
    return this.active && (this.defense?.isActive() ?? true);
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
