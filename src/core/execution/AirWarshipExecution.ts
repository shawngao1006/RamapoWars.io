import {
  Execution,
  Game,
  OwnerComp,
  Unit,
  UnitParams,
  UnitType,
  isUnit,
} from "../game/Game";
import { AirPathFinder } from "../pathfinding/PathFinding";
import { PseudoRandom } from "../PseudoRandom";
import { ShellExecution } from "./ShellExecution";
import { TileRef } from "../game/GameMap";

const AIR_WARSHIP_SPEED = 2;
const AIR_WARSHIP_TARGETING_RANGE = 100;
const AIR_WARSHIP_PATROL_RANGE = 80;
const AIR_WARSHIP_SHELL_ATTACK_RATE = 25;

const AIR_WARSHIP_TARGET_TYPES = [
  UnitType.FighterPlane,
  UnitType.BomberPlane,
  UnitType.AirWarship,
  UnitType.Warship,
  UnitType.TransportShip,
];

export class AirWarshipExecution implements Execution {
  private random: PseudoRandom | undefined;
  private airWarship: Unit | undefined;
  private mg: Game | undefined;
  private pathfinder: AirPathFinder | undefined;
  private lastShellAttack = 0;
  private readonly alreadySentShell = new Set<Unit>();
  private active = true;

  constructor(
    private readonly input:
      | (UnitParams<UnitType.AirWarship> & OwnerComp)
      | Unit,
  ) {}

  init(mg: Game, ticks: number): void {
    this.mg = mg;
    this.random = new PseudoRandom(ticks + 13);
    this.pathfinder = new AirPathFinder(mg.map(), this.random);

    if (isUnit(this.input)) {
      this.airWarship = this.input;
    } else {
      const cost = mg.unitInfo(UnitType.AirWarship).cost(this.input.owner);
      if (this.input.owner.gold() < cost) {
        console.warn("AirWarshipExecution: not enough gold");
        this.active = false;
        return;
      }
      this.airWarship = this.input.owner.buildUnit(
        UnitType.AirWarship,
        this.input.patrolTile,
        this.input,
      );
    }
  }

  tick(ticks: number): void {
    if (!this.airWarship || !this.mg || !this.pathfinder || !this.random)
      return;
    if (!this.airWarship.isActive()) {
      this.active = false;
      return;
    }
    if (this.airWarship.health() <= 0) {
      this.airWarship.delete();
      this.active = false;
      return;
    }

    const hasAirport = this.airWarship.owner().unitCount(UnitType.Airport) > 0;
    if (hasAirport) {
      this.airWarship.modifyHealth(1);
    }

    const patrolTile = this.airWarship.patrolTile();
    const targetTile = this.airWarship.targetTile();

    if (patrolTile === undefined && targetTile === undefined) {
      return;
    }

    this.airWarship.setTargetUnit(this.findTargetUnit());

    this.patrol();

    if (this.airWarship.targetUnit() !== undefined) {
      this.shootTarget();
    }
  }

  private findTargetUnit(): Unit | undefined {
    if (!this.mg || !this.airWarship) return undefined;

    const nearby = this.mg.nearbyUnits(
      this.airWarship.tile(),
      AIR_WARSHIP_TARGETING_RANGE,
      AIR_WARSHIP_TARGET_TYPES,
    );

    const potentialTargets: { unit: Unit; distSquared: number }[] = [];
    for (const { unit, distSquared } of nearby) {
      if (
        unit.owner() === this.airWarship.owner() ||
        unit === this.airWarship ||
        unit.owner().isFriendly(this.airWarship.owner()) ||
        this.alreadySentShell.has(unit)
      ) {
        continue;
      }
      potentialTargets.push({ unit, distSquared });
    }

    return potentialTargets.sort((a, b) => a.distSquared - b.distSquared)[0]
      ?.unit;
  }

  private shootTarget(): void {
    if (!this.mg || !this.airWarship) return;
    const targetUnit = this.airWarship.targetUnit();
    if (targetUnit === undefined) return;
    if (this.mg.ticks() - this.lastShellAttack > AIR_WARSHIP_SHELL_ATTACK_RATE) {
      this.lastShellAttack = this.mg.ticks();
      this.mg.addExecution(
        new ShellExecution(
          this.airWarship.tile(),
          this.airWarship.owner(),
          this.airWarship,
          targetUnit,
        ),
      );
      if (!targetUnit.hasHealth()) {
        this.alreadySentShell.add(targetUnit);
        this.airWarship.setTargetUnit(undefined);
      }
    }
  }

  private patrol(): void {
    if (!this.pathfinder || !this.airWarship || !this.random) return;
    let targetTile = this.airWarship.targetTile();
    if (targetTile === undefined) {
      targetTile = this.randomTile();
      this.airWarship.setTargetTile(targetTile);
      if (targetTile === undefined) return;
    }

    for (let step = 0; step < AIR_WARSHIP_SPEED; step++) {
      const result = this.pathfinder.nextTile(this.airWarship.tile(), targetTile);
      if (result === true) {
        this.airWarship.setTargetTile(undefined);
        break;
      } else {
        this.airWarship.move(result);
      }
    }
  }

  private randomTile(): TileRef | undefined {
    if (!this.mg || !this.random || !this.airWarship) return undefined;
    const patrolTile = this.airWarship.patrolTile();
    if (patrolTile === undefined) return undefined;
    for (let attempt = 0; attempt < 200; attempt++) {
      const x =
        this.mg.x(patrolTile) +
        this.random.nextInt(
          -AIR_WARSHIP_PATROL_RANGE / 2,
          AIR_WARSHIP_PATROL_RANGE / 2,
        );
      const y =
        this.mg.y(patrolTile) +
        this.random.nextInt(
          -AIR_WARSHIP_PATROL_RANGE / 2,
          AIR_WARSHIP_PATROL_RANGE / 2,
        );
      if (this.mg.isValidCoord(x, y)) {
        return this.mg.ref(x, y);
      }
    }
    return undefined;
  }

  isActive(): boolean {
    return this.active && (this.airWarship?.isActive() ?? true);
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
