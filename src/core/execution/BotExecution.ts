import { Execution, Game, Player, Relation } from "../game/Game";
import { BotBehavior } from "./utils/BotBehavior";
import { PseudoRandom } from "../PseudoRandom";
import { simpleHash } from "../Util";
import { closestTwoTiles } from "./Util";
import { TransportShipExecution } from "./TransportShipExecution";

export class BotExecution implements Execution {
  private active = true;
  private readonly random: PseudoRandom;
  private mg: Game | undefined;
  private neighborsTerraNullius = true;

  private behavior: BotBehavior | null = null;
  private readonly attackRate: number;
  private readonly attackTick: number;
  private readonly triggerRatio: number;
  private readonly reserveRatio: number;
  private readonly expandRatio: number;

  constructor(private readonly bot: Player) {
    this.random = new PseudoRandom(simpleHash(bot.id()));
    this.attackRate = this.random.nextInt(40, 80);
    this.attackTick = this.random.nextInt(0, this.attackRate);
    this.triggerRatio = this.random.nextInt(50, 60) / 100;
    this.reserveRatio = this.random.nextInt(30, 40) / 100;
    this.expandRatio = this.random.nextInt(10, 20) / 100;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  init(mg: Game) {
    this.mg = mg;
  }

  tick(ticks: number) {
    if (ticks % this.attackRate !== this.attackTick) return;

    if (!this.bot.isAlive()) {
      this.active = false;
      return;
    }

    if (this.mg !== undefined && this.mg.isPossessed(this.bot.id())) return;

    if (this.behavior === null) {
      if (this.mg === undefined) throw new Error("Not initialized");
      this.behavior = new BotBehavior(
        this.random,
        this.mg,
        this.bot,
        this.triggerRatio,
        this.reserveRatio,
        this.expandRatio,
      );

      // Send an attack on the first tick
      this.behavior.sendAttack(this.mg.terraNullius());
      return;
    }

    this.behavior.handleAllianceRequests();
    this.behavior.handleAllianceExtensionRequests();
    this.behavior.assistAllies();
    this.behavior.maybeJoinNearbyWar();
    this.maybeAttack();
  }

  private maybeAttack() {
    if (this.behavior === null || this.mg === undefined) {
      throw new Error("Not initialized");
    }
    const toAttack = this.behavior.getNeighborTraitorToAttack();
    if (toAttack !== null) {
      const odds = this.bot.isFriendly(toAttack) ? 6 : 3;
      if (this.random.chance(odds)) {
        this.behavior.sendAttack(toAttack);
        return;
      }
    }

    if (this.neighborsTerraNullius) {
      if (this.bot.sharesBorderWith(this.mg.terraNullius())) {
        this.behavior.sendAttack(this.mg.terraNullius());
        return;
      }
      this.neighborsTerraNullius = false;
    }

    this.behavior.forgetOldEnemies();
    this.behavior.maybeProposeStalemate();
    const enemy = this.behavior.selectRandomEnemy();
    if (!enemy) return;

    if (this.bot.sharesBorderWith(enemy)) {
      // Shared land border — attack directly
      this.behavior.sendAttack(enemy);
      return;
    }

    // No shared border — if the enemy is hostile, retaliate via transport ship
    if (
      enemy.isPlayer() &&
      this.bot.relation(enemy) === Relation.Hostile &&
      this.random.chance(3)
    ) {
      this.sendTransportAttack(enemy);
    }
  }

  private sendTransportAttack(enemy: Player) {
    if (this.mg === undefined) return;
    const { mg } = this;

    const myShore = Array.from(this.bot.borderTiles()).filter((t) =>
      mg.isOceanShore(t),
    );
    const enemyShore = Array.from(enemy.borderTiles()).filter((t) =>
      mg.isOceanShore(t),
    );
    if (myShore.length === 0 || enemyShore.length === 0) return;

    const closest = closestTwoTiles(mg, myShore, enemyShore);
    if (closest === null) return;

    // Don't attack across the whole ocean — cap at 250 tiles (wrap-adjusted)
    const rawDx = Math.abs(mg.x(closest.x) - mg.x(closest.y));
    const dx = mg.wrapsHorizontally() ? Math.min(rawDx, mg.width() - rawDx) : rawDx;
    const dy = Math.abs(mg.y(closest.x) - mg.y(closest.y));
    if (dx + dy > 250) return;

    const troops = this.bot.troops() / 5;
    if (troops < 1) return;

    mg.addExecution(
      new TransportShipExecution(this.bot, enemy.id(), closest.y, troops, null),
    );
  }

  isActive(): boolean {
    return this.active;
  }
}
