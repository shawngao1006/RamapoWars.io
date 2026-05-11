import {
  Execution,
  Game,
  OwnerComp,
  Unit,
  UnitType,
  isUnit,
} from "../game/Game";
import { AirPathFinder } from "../pathfinding/PathFinding";
import { PseudoRandom } from "../PseudoRandom";
import { TileRef } from "../game/GameMap";

const TRANSPORT_PLANE_SPEED = 5;

export class FighterPlaneExecution implements Execution {
  private plane: Unit | undefined;
  private mg: Game | undefined;
  private pathfinder: AirPathFinder | undefined;
  private random: PseudoRandom | undefined;
  private active = true;

  constructor(
    private readonly input: (OwnerComp & { tile: TileRef }) | Unit,
  ) {}

  init(mg: Game, ticks: number): void {
    this.mg = mg;
    this.random = new PseudoRandom(ticks + 7);
    this.pathfinder = new AirPathFinder(mg.map(), this.random);

    if (isUnit(this.input)) {
      this.plane = this.input;
    } else {
      const spawnTile = this.input.tile;
      const cost = mg.unitInfo(UnitType.FighterPlane).cost(this.input.owner);
      if (this.input.owner.gold() < cost) {
        console.warn("FighterPlaneExecution: not enough gold");
        this.active = false;
        return;
      }
      this.plane = this.input.owner.buildUnit(
        UnitType.FighterPlane,
        spawnTile,
        {},
      );
    }
  }

  tick(_ticks: number): void {
    if (!this.plane || !this.mg || !this.pathfinder || !this.random) return;
    if (!this.plane.isActive()) {
      this.active = false;
      return;
    }
    if (this.plane.health() <= 0) {
      this.plane.delete();
      this.active = false;
      return;
    }

    const targetTile = this.plane.targetTile();
    if (targetTile === undefined) {
      return;
    }

    for (let step = 0; step < TRANSPORT_PLANE_SPEED; step++) {
      const nextTile = this.pathfinder.nextTile(this.plane.tile(), targetTile);
      if (nextTile === true) {
        this.plane.setTargetTile(undefined);
        break;
      } else {
        this.plane.move(nextTile);
      }
    }
  }

  isActive(): boolean {
    return this.active && (this.plane?.isActive() ?? true);
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
