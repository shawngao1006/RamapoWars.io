import {
  Execution,
  Game,
  Nation,
  Player,
  UnitType,
} from "../game/Game";
import { GameID } from "../Schemas";
import { PseudoRandom } from "../PseudoRandom";
import { simpleHash } from "../Util";
import { DoomsdayBunkerExecution } from "./DoomsdayBunkerExecution";
import { FakeHumanExecution } from "./FakeHumanExecution";
import { MASON_NAME } from "./MasonExecution";
import { MirvExecution } from "./MIRVExecution";
import { TileRef } from "../game/GameMap";

export const MS_CHUNG_NAME = "Ms. Chung";

export class MsChungExecution implements Execution {
  private readonly inner: FakeHumanExecution;
  private mg: Game | undefined;
  private player: Player | null = null;
  private sentAllianceRequest = false;
  private readonly mirvCooldown = new Map<string, number>();
  private readonly random: PseudoRandom;
  private lastBunkerBuildTick = -999;
  private static readonly MIRV_COOLDOWN = 5;

  constructor(
    gameID: GameID,
    private readonly nation: Nation,
  ) {
    this.inner = new FakeHumanExecution(gameID, nation);
    this.random = new PseudoRandom(simpleHash(gameID + "_chung_bunker"));
  }

  init(mg: Game): void {
    this.mg = mg;
    this.inner.init(mg);
  }

  tick(ticks: number): void {
    if (this.mg === undefined) throw new Error("Not initialized");

    this.inner.tick(ticks);

    if (this.mg.inSpawnPhase()) return;

    if (this.player === null) {
      this.player =
        this.mg.players().find((p) => p.id() === this.nation.playerInfo.id) ??
        null;
    }
    if (this.player === null || !this.player.isAlive()) return;

    if (!this.sentAllianceRequest) {
      this.trySendAllianceRequestToMason();
    }

    this.retaliateWithMirvs(ticks);
    this.maybeBuildBunker(ticks);
  }

  private trySendAllianceRequestToMason(): void {
    if (!this.player || !this.mg) return;
    const mason = this.mg
      .players()
      .find((p) => p.name() === MASON_NAME && p.isAlive());
    if (!mason) return;
    if (this.player.isAlliedWith(mason)) {
      this.sentAllianceRequest = true;
      return;
    }
    if (this.player.canSendAllianceRequest(mason)) {
      this.player.createAllianceRequest(mason);
      this.sentAllianceRequest = true;
    }
  }

  private retaliateWithMirvs(ticks: number): void {
    if (!this.player || !this.mg) return;
    const silos = this.player.units(UnitType.MissileSilo);
    if (silos.length === 0) return;
    const attacks = this.player.incomingAttacks();
    if (attacks.length === 0) return;
    const attackers = new Set(attacks.map((a) => a.attacker()));
    for (const attacker of attackers) {
      if (this.player.isAlliedWith(attacker) || this.player.isOnSameTeam(attacker)) continue;
      const last = this.mirvCooldown.get(attacker.id()) ?? -9999;
      if (ticks - last < MsChungExecution.MIRV_COOLDOWN) continue;
      this.mirvCooldown.set(attacker.id(), ticks);
      for (let i = 0; i < 5; i++) {
        this.launchMirvAt(attacker);
      }
    }
  }

  private launchMirvAt(enemy: Player): void {
    if (!this.mg || !this.player) return;
    const tiles = Array.from(enemy.tiles());
    if (tiles.length === 0) return;
    const tile = tiles[this.random.nextInt(0, tiles.length - 1)];
    this.mg.addExecution(new MirvExecution(this.player, tile, true));
  }

  private maybeBuildBunker(ticks: number): void {
    if (!this.player || !this.mg) return;
    if (!this.mg.config().doomsdayEnabled()) return;
    if (ticks - this.lastBunkerBuildTick < 30) return;
    const bunkers = this.player.units(UnitType.DoomsdayBunker).length;
    if (bunkers >= 2) return;
    if (this.forceBuildDoomsdayBunker()) {
      this.lastBunkerBuildTick = ticks;
    }
  }

  private forceBuildDoomsdayBunker(): boolean {
    if (!this.player || !this.mg) return false;
    const allTiles = Array.from(this.player.tiles());
    if (allTiles.length === 0) return false;
    const sample = allTiles.length <= 40
      ? allTiles
      : Array.from({ length: 40 }, () => allTiles[this.random.nextInt(0, allTiles.length - 1)]);
    const tile = sample.find((t) => this.mg!.isLand(t)) ?? null;
    if (tile === null) return false;
    this.mg.addExecution(new DoomsdayBunkerExecution(this.player, tile, true));
    return true;
  }

  isActive(): boolean {
    return this.inner.isActive();
  }

  activeDuringSpawnPhase(): boolean {
    return true;
  }
}
