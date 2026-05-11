import {
  Execution,
  Game,
  OwnerComp,
  Player,
  Relation,
  Unit,
  UnitType,
  isUnit,
} from "../game/Game";
import { AirPathFinder } from "../pathfinding/PathFinding";
import { PseudoRandom } from "../PseudoRandom";
import { TileRef } from "../game/GameMap";
import { GameUpdateType } from "../game/GameUpdates";

const BOMBER_SPEED = 2;
const BOMB_DAMAGE_FRACTION = 0.5;
const BOMB_COOLDOWN = 100; // 10 seconds at 100ms/tick
const PATROL_RANGE = 80;

export class BomberPlaneExecution implements Execution {
  private plane: Unit | undefined;
  private mg: Game | undefined;
  private pathfinder: AirPathFinder | undefined;
  private random: PseudoRandom | undefined;
  private active = true;
  private lastBombTick = 0;

  constructor(
    private readonly input: (OwnerComp & { tile: TileRef }) | Unit,
  ) {}

  init(mg: Game, ticks: number): void {
    this.mg = mg;
    this.random = new PseudoRandom(ticks + 13);
    this.pathfinder = new AirPathFinder(mg.map(), this.random);

    if (isUnit(this.input)) {
      this.plane = this.input;
    } else {
      const spawnTile = this.input.tile;
      const cost = mg.unitInfo(UnitType.BomberPlane).cost(this.input.owner);
      if (this.input.owner.gold() < cost) {
        console.warn("BomberPlaneExecution: not enough gold");
        this.active = false;
        return;
      }
      this.plane = this.input.owner.buildUnit(
        UnitType.BomberPlane,
        spawnTile,
        {},
      );
      this.plane.setPatrolTile(spawnTile);
    }
  }

  tick(ticks: number): void {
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

    const patrolCenter = this.plane.patrolTile();
    let targetTile = this.plane.targetTile();

    if (patrolCenter === undefined && targetTile === undefined) {
      return;
    }

    if (targetTile === undefined) {
      if (patrolCenter === undefined) return;
      targetTile = this.findBombTarget() ?? this.randomPatrolTile();
      if (targetTile === undefined) return;
      this.plane.setTargetTile(targetTile);
    }

    for (let step = 0; step < BOMBER_SPEED; step++) {
      const nextTile = this.pathfinder.nextTile(this.plane.tile(), targetTile);
      if (nextTile === true) {
        // Arrived at target — wait here until cooldown expires, then bomb
        if (ticks - this.lastBombTick >= BOMB_COOLDOWN) {
          // Track whether this was a manual run (no patrol tile set)
          const wasManual = this.plane.patrolTile() === undefined;
          this.dropBomb(ticks);
          this.plane.setTargetTile(undefined);
          // After a manual bomb run, resume autonomous patrol from current position
          if (wasManual) {
            this.plane.setPatrolTile(this.plane.tile());
          }
        }
        // Otherwise hover at the target tile until the cooldown expires
        break;
      } else {
        this.plane.move(nextTile);
      }
    }
  }

  private findBombTarget(): TileRef | undefined {
    if (!this.mg || !this.plane) return undefined;

    // Collect tiles already claimed by sibling bombers so each building gets at most one bomber
    const claimedTiles = new Set<TileRef>();
    for (const sibling of this.plane.owner().units(UnitType.BomberPlane)) {
      if (sibling.id() !== this.plane.id()) {
        const t = sibling.targetTile();
        if (t !== undefined) claimedTiles.add(t);
      }
    }

    const nearby = this.mg.nearbyUnits(this.plane.tile(), PATROL_RANGE, [
      UnitType.City,
      UnitType.MissileSilo,
      UnitType.Port,
      UnitType.Factory,
      UnitType.SAMLauncher,
      UnitType.DefensePost,
      UnitType.Airport,
      UnitType.LightTank,
      UnitType.HeavyTank,
    ]);
    for (const { unit } of nearby) {
      if (
        unit.owner() !== this.plane.owner() &&
        this.plane.owner().relation(unit.owner()) === Relation.Hostile &&
        !claimedTiles.has(unit.tile())
      ) {
        return unit.tile();
      }
    }
    return undefined;
  }

  private dropBomb(ticks: number): void {
    if (!this.mg || !this.plane) return;
    const tile = this.plane.tile();
    const nearby = this.mg.nearbyUnits(tile, 3, [
      UnitType.City,
      UnitType.MissileSilo,
      UnitType.Port,
      UnitType.Factory,
      UnitType.SAMLauncher,
      UnitType.DefensePost,
      UnitType.Airport,
      UnitType.LightTank,
      UnitType.HeavyTank,
    ]);
    for (const { unit } of nearby) {
      if (
        unit.owner() !== this.plane.owner() &&
        !unit.owner().isFriendly(this.plane.owner()) &&
        unit.hasHealth()
      ) {
        // Deal 50% of max health per bomb so buildings die after exactly 2 hits
        const maxHealth = this.mg.unitInfo(unit.type()).maxHealth ?? unit.health();
        const dmg = Math.floor(maxHealth * BOMB_DAMAGE_FRACTION);
        unit.modifyHealth(-dmg, this.plane.owner());
        // Mark both sides as hostile so auto-bombing continues after a manual run
        this.plane.owner().updateRelation(unit.owner(), -80);
        unit.owner().updateRelation(this.plane.owner(), -80);
        this.lastBombTick = ticks;
        this.mg.addUpdate({
          type: GameUpdateType.ExplosionEvent,
          tile,
        });
        break;
      }
    }
  }

  private randomPatrolTile(): TileRef | undefined {
    if (!this.mg || !this.random || !this.plane) return undefined;
    const patrolCenter = this.plane.patrolTile();
    if (patrolCenter === undefined) return undefined;
    const cx = this.mg.x(patrolCenter);
    const cy = this.mg.y(patrolCenter);
    for (let i = 0; i < 50; i++) {
      const x = cx + this.random.nextInt(-PATROL_RANGE, PATROL_RANGE);
      const y = cy + this.random.nextInt(-PATROL_RANGE, PATROL_RANGE);
      if (this.mg.isValidCoord(x, y)) {
        return this.mg.ref(x, y);
      }
    }
    return undefined;
  }

  isActive(): boolean {
    return this.active && (this.plane?.isActive() ?? true);
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
