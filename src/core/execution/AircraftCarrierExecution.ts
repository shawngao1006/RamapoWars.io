import {
  Execution,
  Game,
  OwnerComp,
  Unit,
  UnitParams,
  UnitType,
  isUnit,
} from "../game/Game";
import { PathFindResultType } from "../pathfinding/AStar";
import { PathFinder } from "../pathfinding/PathFinding";
import { PseudoRandom } from "../PseudoRandom";

export class AircraftCarrierExecution implements Execution {
  private carrier: Unit | undefined;
  private mg: Game | undefined;
  private pathfinder: PathFinder | undefined;
  private random: PseudoRandom | undefined;

  constructor(
    private readonly input:
      | (UnitParams<UnitType.AircraftCarrier> & OwnerComp)
      | Unit,
  ) {}

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
    this.pathfinder = PathFinder.Mini(mg, 10_000, true, 100);
    this.random = new PseudoRandom(mg.ticks());

    if (isUnit(this.input)) {
      this.carrier = this.input;
    } else {
      if (this.input.owner.unitCount(UnitType.AircraftCarrier) > 0) {
        console.warn(
          `Player ${this.input.owner.name()} already has an aircraft carrier`,
        );
        return;
      }
      const spawn = this.input.owner.canBuild(
        UnitType.AircraftCarrier,
        this.input.patrolTile,
      );
      if (spawn === false) {
        console.warn(
          `Failed to spawn aircraft carrier for ${this.input.owner.name()}`,
        );
        return;
      }
      this.carrier = this.input.owner.buildUnit(
        UnitType.AircraftCarrier,
        spawn,
        this.input,
      );
    }
  }

  tick(_ticks: number): void {
    if (this.carrier === undefined) throw new Error("Not initialized");
    if (this.carrier.health() <= 0) {
      this.carrier.delete();
      return;
    }

    const hasPort = this.carrier.owner().unitCount(UnitType.Port) > 0;
    if (hasPort) {
      this.carrier.modifyHealth(1);
    }

    const targetTile = this.carrier.targetTile();
    if (targetTile === undefined) return;

    this.moveToward(targetTile);
  }

  private moveToward(targetTile: number): void {
    if (this.pathfinder === undefined || this.carrier === undefined) return;
    const result = this.pathfinder.nextTile(this.carrier.tile(), targetTile);
    switch (result.type) {
      case PathFindResultType.Completed:
        this.carrier.setTargetTile(undefined);
        this.carrier.move(result.node);
        break;
      case PathFindResultType.NextTile:
        this.carrier.move(result.node);
        break;
      case PathFindResultType.Pending:
        this.carrier.touch();
        break;
      case PathFindResultType.PathNotFound:
        console.warn("Aircraft carrier: path not found");
        this.carrier.setTargetTile(undefined);
        break;
    }
  }

  isActive(): boolean {
    return this.carrier?.isActive() ?? false;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
