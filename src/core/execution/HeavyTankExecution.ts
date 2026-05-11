import {
  Execution,
  Game,
  Player,
  TerraNullius,
  Unit,
  UnitType,
} from "../game/Game";
import { TileRef } from "../game/GameMap";

const HEAVY_TANK_SPEED_TICKS = 2;
const HEAVY_TANK_HEAL_RATE = 150;
const HEAVY_TANK_HEAL_COOLDOWN = 20;
const HEAVY_TANK_FIGHT_COOLDOWN = 3;
const HEAVY_TANK_CAPTURE_RADIUS = 5;
const HEAVY_TANK_TILES_PER_TICK = 20;

const HEAVY_TANK_MAX_HEALTH = 100_000;
const HEAVY_TANK_VS_TANK_RADIUS = 8;
const HEAVY_TANK_VS_TANK_DAMAGE = 5000;
const HEAVY_TANK_VS_TANK_COOLDOWN = 10;

export class HeavyTankExecution implements Execution {
  private mg: Game | undefined;
  private active = true;
  private readonly tank: Unit;
  private lastMoveTick = 0;
  private lastFightTick = 0;
  private lastHealTick = 0;
  private currentTarget: Player | null = null;
  private lastTankFightTick = 0;
  private readonly enteredEnemyTerritory = new Set<Player>();

  constructor(tank: Unit) {
    this.tank = tank;
  }

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
  }

  tick(ticks: number): void {
    if (!this.mg || !this.tank.isActive()) {
      this.active = false;
      return;
    }
    if (this.tank.health() <= 0) {
      if (this.tank.isActive()) this.tank.delete();
      this.active = false;
      return;
    }

    let inCombat = false;
    let fightingEnemy = false;

    if (ticks - this.lastTankFightTick >= HEAVY_TANK_VS_TANK_COOLDOWN) {
      const foughtTank = this.fightNearbyEnemyTank();
      if (foughtTank) {
        inCombat = true;
        fightingEnemy = true;
        this.lastTankFightTick = ticks;
        if (!this.tank.isActive() || this.tank.health() <= 0) {
          if (this.tank.isActive()) this.tank.delete();
          this.active = false;
          return;
        }
      }
    }

    if (ticks - this.lastFightTick >= HEAVY_TANK_FIGHT_COOLDOWN) {
      const enemyPlayer = this.findCurrentEnemy();
      if (enemyPlayer) {
        this.handleTroopCombat(enemyPlayer);
        inCombat = true;
        fightingEnemy = true;
      } else {
        this.currentTarget = null;
      }
      const conquered = this.tryConquerAdjacent();
      if (conquered || enemyPlayer) {
        inCombat = true;
        this.lastFightTick = ticks;
      }
      if (enemyPlayer) {
        fightingEnemy = true;
      }
    }

    // Heal whenever not actively fighting enemies (conquering empty land doesn't block healing)
    if (!fightingEnemy && ticks - this.lastHealTick >= HEAVY_TANK_HEAL_COOLDOWN) {
      this.tryHeal();
      this.lastHealTick = ticks;
    }

    const onOwnLand =
      this.mg.owner(this.tank.tile()) === this.tank.owner();
    const effectiveSpeed = onOwnLand ? 1 : HEAVY_TANK_SPEED_TICKS;
    if (ticks - this.lastMoveTick >= effectiveSpeed) {
      const target = this.tank.targetTile();
      if (target !== undefined) {
        this.moveTowardTarget(target);
        this.lastMoveTick = ticks;
      }
    }
  }

  private fightNearbyEnemyTank(): boolean {
    if (!this.mg) return false;
    const owner = this.tank.owner();
    const tile = this.tank.tile();
    const nearby = this.mg.nearbyUnits(tile, HEAVY_TANK_VS_TANK_RADIUS, [
      UnitType.LightTank,
      UnitType.HeavyTank,
    ]);
    for (const { unit } of nearby) {
      if (unit === this.tank || !unit.isActive()) continue;
      const unitOwner = unit.owner();
      if (unitOwner === owner || owner.isFriendly(unitOwner)) continue;
      unit.modifyHealth(-HEAVY_TANK_VS_TANK_DAMAGE);
      return true;
    }
    return false;
  }

  private findCurrentEnemy(): Player | null {
    if (!this.mg) return null;
    const owner = this.tank.owner();
    const tile = this.tank.tile();
    const allTiles = this.tilesWithinRadius(tile, HEAVY_TANK_CAPTURE_RADIUS);

    for (const t of allTiles) {
      if (!this.mg.map().isLand(t)) continue;
      const tileOwner = this.mg.owner(t);
      if (!this.isConquerable(tileOwner, owner)) continue;
      if (tileOwner.isPlayer()) {
        return tileOwner;
      }
    }
    return null;
  }

  private handleTroopCombat(enemy: Player): void {
    const isNewEnemy = this.currentTarget !== enemy;

    if (isNewEnemy) {
      this.currentTarget = enemy;
      if (!this.enteredEnemyTerritory.has(enemy)) {
        this.enteredEnemyTerritory.add(enemy);
        const damage = Math.floor(enemy.troops() * 0.1);
        const cap = Math.floor(HEAVY_TANK_MAX_HEALTH * 0.2);
        const finalDamage = Math.min(damage, cap);
        if (finalDamage > 0) {
          this.tank.modifyHealth(-finalDamage);
        }
        // Mark tank owner as hostile to the enemy nation
        enemy.updateRelation(this.tank.owner(), -80);
      }
    }
  }

  private tilesWithinRadius(center: TileRef, radius: number): TileRef[] {
    if (!this.mg) return [];
    const seen = new Set<TileRef>();
    const queue: Array<{ tile: TileRef; dist: number }> = [
      { tile: center, dist: 0 },
    ];
    seen.add(center);
    while (queue.length > 0) {
      const entry = queue.shift()!;
      if (entry.dist >= radius) continue;
      for (const n of this.mg.map().neighbors(entry.tile)) {
        if (!seen.has(n)) {
          seen.add(n);
          queue.push({ tile: n, dist: entry.dist + 1 });
        }
      }
    }
    seen.delete(center);
    return Array.from(seen);
  }

  private tryConquerAdjacent(): boolean {
    if (!this.mg) return false;
    const owner = this.tank.owner();
    const tile = this.tank.tile();
    const allTiles = this.tilesWithinRadius(tile, HEAVY_TANK_CAPTURE_RADIUS);
    const targetTile = this.tank.targetTile();

    const conquerable: Array<{ tile: TileRef; dist: number }> = [];
    for (const neighbor of allTiles) {
      if (!this.mg.map().isLand(neighbor)) continue;
      const neighborOwner = this.mg.owner(neighbor);
      if (!this.isConquerable(neighborOwner, owner)) continue;
      const dist =
        targetTile !== undefined
          ? this.mg.manhattanDist(neighbor, targetTile)
          : 0;
      conquerable.push({ tile: neighbor, dist });
    }

    if (conquerable.length === 0) return false;

    conquerable.sort((a, b) => a.dist - b.dist);
    const toConquer = conquerable.slice(0, HEAVY_TANK_TILES_PER_TICK);

    for (const { tile: t } of toConquer) {
      if (this.tank.health() > 0) {
        owner.conquer(t);
      } else {
        break;
      }
    }
    return true;
  }

  private isConquerable(
    tileOwner: Player | TerraNullius,
    me: Player,
  ): boolean {
    if (!tileOwner.isPlayer()) return true;
    if ((tileOwner) === me) return false;
    if (me.isFriendly(tileOwner)) return false;
    return true;
  }

  private tryHeal(): void {
    if (!this.mg) return;
    const owner = this.tank.owner();
    const onOwnLand = this.mg.owner(this.tank.tile()) === owner;
    if (!onOwnLand) return;
    const maxHealth = this.mg.unitInfo(UnitType.HeavyTank).maxHealth ?? 100_000;
    if (this.tank.health() >= maxHealth) return;

    const healAmount = Math.min(HEAVY_TANK_HEAL_RATE, maxHealth - this.tank.health());
    if (owner.troops() < healAmount) return;

    owner.setTroops(owner.troops() - healAmount);
    this.tank.modifyHealth(healAmount);
  }

  private moveTowardTarget(target: TileRef): void {
    if (!this.mg) return;
    const owner = this.tank.owner();
    const current = this.tank.tile();

    if (this.mg.manhattanDist(current, target) === 0) {
      this.tank.setTargetTile(undefined);
      return;
    }

    const neighbors = this.mg.map().neighbors(current);
    let bestTile: TileRef | undefined;
    let bestDist = this.mg.manhattanDist(current, target);

    for (const neighbor of neighbors) {
      if (!this.mg.map().isLand(neighbor)) continue;
      const neighborOwner = this.mg.owner(neighbor);
      if (neighborOwner.isPlayer() && (neighborOwner) !== owner && !owner.isFriendly(neighborOwner)) {
        continue;
      }
      const dist = this.mg.manhattanDist(neighbor, target);
      if (dist < bestDist) {
        bestDist = dist;
        bestTile = neighbor;
      }
    }

    if (bestTile !== undefined) {
      this.tank.move(bestTile);
    }
  }

  isActive(): boolean {
    return this.active && this.tank.isActive();
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
