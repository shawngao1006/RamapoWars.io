import {
  AllPlayers,
  Execution,
  Game,
  MessageType,
  Nation,
  Player,
  PlayerID,
  PlayerType,
  Tick,
  Unit,
  UnitType,
} from "../game/Game";
import { TileRef } from "../game/GameMap";
import { GameID } from "../Schemas";
import { PseudoRandom } from "../PseudoRandom";
import { simpleHash } from "../Util";
import { SpawnExecution } from "./SpawnExecution";
import { AttackExecution } from "./AttackExecution";
import { NukeExecution } from "./NukeExecution";
import { ConstructionExecution } from "./ConstructionExecution";
import { WarshipExecution } from "./WarshipExecution";
import { TransportShipExecution } from "./TransportShipExecution";

export const JESUS_NAME = "Jesus";
export const GOD_NAME = "GOD Almighty";

const GOD_ATTACK_PHRASES = [
  "✝ Praise the Lord! ✝",
  "✝ I will strike you down! ✝",
  "✝ Thou shalt not oppose the Lord! ✝",
  "✝ The wrath of God is upon you! ✝",
  "✝ Repent, sinner! ✝",
  "✝ You face divine judgment! ✝",
  "✝ The Lord's vengeance is swift! ✝",
  "✝ Smite the unbeliever! ✝",
  "✝ Fear the Almighty! ✝",
];

export class JesusExecution implements Execution {
  private active = true;
  private mg: Game | undefined;
  private jesusPlayer: Player | null = null;
  private godPlayer: Player | null = null;
  private phase: "jesus" | "god" = "jesus";
  private readonly random: PseudoRandom;

  private killerID: PlayerID | null = null;
  private jesusLastAttackerID: PlayerID | null = null;
  private readonly lastAllyTick = 0;
  private lastTempleTick = 0;
  private lastPortTick = 0;
  private lastAttackTick = 0;
  private lastRetaliationTick = 0;
  private lastExpandTick = 0;
  private lastWarshipTick = 0;
  private lastKillerAttackTick = 0;
  private lastBlockadeTick = 0;
  private lastExploreTick = 0;
  private lastAnnounceTick = 0;
  private lastBoatInvasionTick = 0;
  private lastPeacefulTempleTick = 0;
  private lastDeathTempleTick = 0;
  private godMessageSent = false;
  private lastPraiseTick = 0;
  private lastAliveCount = -1;
  private templesPlacedThisMinute = 0;
  private readonly knownAttackers = new Set<PlayerID>();
  private readonly blockadedPlayers = new Set<PlayerID>();
  private readonly allBlockadeWarships: Unit[] = [];
  private readonly godYRows = new Set<number>();

  private readonly ATTACK_INTERVAL = 5;
  private readonly TEMPLE_INTERVAL = 30 * 60;
  private readonly PORT_INTERVAL = 20 * 10;
  private readonly ALLY_INTERVAL = 50;
  private readonly RETALIATION_INTERVAL = 5;
  private readonly PRAISE_INTERVAL = 30 * 10;
  private readonly EXPAND_INTERVAL = 15;
  private readonly WARSHIP_INTERVAL = 50 * 10;
  private readonly KILLER_ATTACK_INTERVAL = 30 * 30;
  private readonly BLOCKADE_INTERVAL = 10 * 30;
  private readonly EXPLORE_INTERVAL = 5 * 60 * 30;
  private readonly ANNOUNCE_INTERVAL = 60 * 30;
  private readonly BOAT_INVASION_INTERVAL = 60 * 30;
  private readonly PEACEFUL_TEMPLE_INTERVAL = 5 * 60 * 30;

  constructor(
    private readonly gameID: GameID,
    private readonly nation: Nation,
  ) {
    this.random = new PseudoRandom(
      simpleHash(nation.playerInfo.id) + simpleHash(gameID),
    );
  }

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
  }

  tick(ticks: Tick): void {
    if (!this.mg) return;

    if (this.mg.inSpawnPhase()) {
      if (ticks % 5 !== 0) return;
      const tile = this.randomNeutralLand();
      if (tile === null) return;
      this.mg.addExecution(new SpawnExecution(this.nation.playerInfo, tile));
      return;
    }

    if (this.jesusPlayer === null) {
      this.jesusPlayer =
        this.mg.players().find((p) => p.id() === this.nation.playerInfo.id) ??
        null;
      if (this.jesusPlayer === null) return;
    }

    if (this.phase === "jesus") {
      this.tickJesus(ticks);
    } else {
      this.tickGod(ticks);
    }
  }

  private tickJesus(ticks: Tick): void {
    if (!this.mg || !this.jesusPlayer) return;

    if (!this.jesusPlayer.isAlive()) {
      if (!this.godMessageSent) {
        this.godMessageSent = true;
        this.transitionToGod(ticks);
      }
      return;
    }

    // Safety: Jesus must never be allied with a human player — it would block them from attacking
    for (const alliance of Array.from(this.jesusPlayer.alliances())) {
      const other = this.mg.player(alliance.other);
      if (other && other.type() === PlayerType.Human) {
        this.jesusPlayer.breakAlliance(alliance);
      }
    }

    // Track the last player who attacked Jesus so GOD knows the killer
    const incoming = this.jesusPlayer.incomingAttacks();
    if (incoming.length > 0) {
      this.jesusLastAttackerID = incoming[0].attacker().id();
    }

    if (ticks % this.ATTACK_INTERVAL !== 0) return;

    const troops = this.jesusPlayer.troops();
    if (troops < 2000) return;

    const sendTroops = Math.floor(troops * 0.3);

    // Try to attack a neighboring player first; fall back to neutral land
    const neighbors = this.mg
      .players()
      .filter(
        (p) =>
          p.isAlive() &&
          p.id() !== this.jesusPlayer!.id() &&
          !this.jesusPlayer!.isAlliedWith(p) &&
          this.jesusPlayer!.sharesBorderWith(p),
      );

    if (neighbors.length > 0) {
      const target = neighbors[this.random.nextInt(0, neighbors.length - 1)];
      this.mg.addExecution(
        new AttackExecution(sendTroops, this.jesusPlayer, target.id()),
      );
    } else {
      const tile = this.randomNeutralLand();
      if (tile !== null) {
        this.mg.addExecution(
          new AttackExecution(sendTroops, this.jesusPlayer, null),
        );
      }
    }
  }

  private transitionToGod(ticks: Tick): void {
    if (!this.mg) return;

    // Only possess real (smart) bots with significant territory — not FakeHumans or tiny nations
    const MIN_TILES = 150;
    const bots = this.mg
      .players()
      .filter(
        (p) =>
          p.isAlive() &&
          p.id() !== this.nation.playerInfo.id &&
          p.type() === PlayerType.Bot &&
          p.numTilesOwned() >= MIN_TILES,
      );

    if (bots.length === 0) {
      return;
    }

    // Prefer a bot that is near (but not too near) the Jesus-killer so GOD starts in a
    // threatening position without immediately overlapping the killer's territory.
    // "Near but not very near" = centroid distance between 80 and 350 map tiles.
    const killer = this.jesusLastAttackerID !== null
      ? this.mg.players().find((p) => p.id() === this.jesusLastAttackerID) ?? null
      : null;

    let chosen: Player;
    if (killer?.isAlive()) {
      // Approximate killer centroid using up to 100 sampled tiles
      const kTiles = Array.from(killer.tiles());
      const kSample = kTiles.slice(0, 100);
      const kx = kSample.reduce((s, t) => s + this.mg!.x(t), 0) / kSample.length;
      const ky = kSample.reduce((s, t) => s + this.mg!.y(t), 0) / kSample.length;

      const MIN_DIST = 80;
      const MAX_DIST = 350;

      const nearby = bots.filter((bot) => {
        const bTiles = Array.from(bot.tiles());
        const bSample = bTiles.slice(0, 20);
        const bx = bSample.reduce((s, t) => s + this.mg!.x(t), 0) / bSample.length;
        const by = bSample.reduce((s, t) => s + this.mg!.y(t), 0) / bSample.length;
        const dist = Math.sqrt((bx - kx) ** 2 + (by - ky) ** 2);
        return dist >= MIN_DIST && dist <= MAX_DIST;
      });

      // Fall back to all bots if no suitable nearby candidate found
      const pool = nearby.length > 0 ? nearby : bots;
      chosen = pool[this.random.nextInt(0, pool.length - 1)];
    } else {
      chosen = bots[this.random.nextInt(0, bots.length - 1)];
    }
    const originalName = chosen.name();
    chosen.setName(GOD_NAME);
    chosen.addGold(100_000_000n);
    chosen.addTroops(100_000_000);

    // Break all alliances so the player can attack GOD immediately
    for (const alliance of Array.from(chosen.alliances())) {
      chosen.breakAlliance(alliance);
    }

    this.godPlayer = chosen;
    this.phase = "god";
    this.lastTempleTick = ticks;
    this.lastPortTick = ticks;
    this.lastAttackTick = ticks;
    this.lastRetaliationTick = ticks;
    this.lastPraiseTick = ticks;
    this.lastExpandTick = ticks;
    this.lastWarshipTick = ticks;
    this.lastKillerAttackTick = ticks;
    this.lastBlockadeTick = ticks;
    this.lastPeacefulTempleTick = ticks;

    this.mg.displayMessage(
      `✝ GOD has awaken possessing ${originalName}. ✝`,
      MessageType.JESUS_REBORN,
      this.godPlayer.id(),
    );

    // Immediately target whoever killed Jesus
    if (this.jesusLastAttackerID !== null) {
      this.killerID = this.jesusLastAttackerID;
      const killer = this.mg
        .players()
        .find((p) => p.id() === this.killerID);
      if (killer?.isAlive()) {
        // Broadcast war declaration
        this.mg.displayMessage(
          `⚔ GOD Almighty targets ${killer.name()} for slaying Jesus! ⚔`,
          MessageType.CHAT,
          null,
        );
        this.knownAttackers.add(killer.id());
        this.sendGodAttack(killer);
        this.blockadePlayer(killer);
      }
    }
  }

  private tickGod(ticks: Tick): void {
    if (!this.mg || !this.godPlayer) return;

    if (!this.godPlayer.isAlive()) {
      this.triggerGodDeath();
      this.active = false;
      return;
    }

    // Track GOD's Y-rows every 30 ticks for the death explosion
    if (ticks % 30 === 0) {
      for (const tile of this.godPlayer.tiles()) {
        this.godYRows.add(this.mg.y(tile));
      }
    }

    const totalTemples = this.mg
      .players()
      .reduce((sum, p) => sum + p.units(UnitType.Temple).length, 0);
    // +5% troop and gold per temple in the world (regardless of owner)
    const troopBonus = Math.floor(50_000 * (1 + totalTemples * 0.05));
    const goldBonus = BigInt(Math.floor(500 * (1 + totalTemples * 0.05)));
    this.godPlayer.addTroops(troopBonus);
    this.godPlayer.addGold(goldBonus);

    // Place a temple when a player dies (GOD blesses the fallen land), with a 600-tick cooldown
    const aliveNow = this.mg.players().filter((p) => p.isAlive()).length;
    if (
      this.lastAliveCount >= 0 &&
      aliveNow < this.lastAliveCount &&
      ticks - this.lastDeathTempleTick >= 600
    ) {
      this.lastDeathTempleTick = ticks;
      this.placeTempleForGod();
    }
    this.lastAliveCount = aliveNow;

    if (ticks - this.lastTempleTick >= this.TEMPLE_INTERVAL) {
      this.lastTempleTick = ticks;
      this.placeTempleForGod();
    }

    if (ticks - this.lastPortTick >= this.PORT_INTERVAL) {
      this.lastPortTick = ticks;
      this.placePortForGod();
    }

    if (ticks - this.lastRetaliationTick >= this.RETALIATION_INTERVAL) {
      this.lastRetaliationTick = ticks;
      this.retaliateAndExplodeTemples();
    }

    if (ticks - this.lastAttackTick >= this.ATTACK_INTERVAL) {
      this.lastAttackTick = ticks;
      if (this.killerID !== null) {
        const killer = this.mg
          .players()
          .find((p) => p.id() === this.killerID);
        if (killer?.isAlive()) {
          this.sendGodAttack(killer);
        }
      }
    }

    // GOD proactively expands into random enemy nations
    if (ticks - this.lastExpandTick >= this.EXPAND_INTERVAL) {
      this.lastExpandTick = ticks;
      this.expandGod();
    }

    // GOD builds warships to project naval power
    if (ticks - this.lastWarshipTick >= this.WARSHIP_INTERVAL) {
      this.lastWarshipTick = ticks;
      this.buildWarshipForGod();
    }

    // GOD launches naval invasions of islands and separated lands every minute
    if (ticks - this.lastBoatInvasionTick >= this.BOAT_INVASION_INTERVAL) {
      this.lastBoatInvasionTick = ticks;
      this.sendGodBoatInvasion();
    }

    // Relentlessly attack the person who killed Jesus every 30 seconds
    if (
      this.killerID !== null &&
      ticks - this.lastKillerAttackTick >= this.KILLER_ATTACK_INTERVAL
    ) {
      this.lastKillerAttackTick = ticks;
      const killer = this.mg
        .players()
        .find((p) => p.id() === this.killerID);
      if (killer?.isAlive()) {
        this.sendGodAttack(killer);
      }
    }

    // Maintain naval blockade on aggressors every 10 seconds
    if (ticks - this.lastBlockadeTick >= this.BLOCKADE_INTERVAL) {
      this.lastBlockadeTick = ticks;
      this.maintainBlockades();
    }

    // Exploration every 5 minutes
    if (ticks - this.lastExploreTick >= this.EXPLORE_INTERVAL) {
      this.lastExploreTick = ticks;
      this.exploreAsGod();
    }

    // Building announcements every minute
    if (ticks - this.lastAnnounceTick >= this.ANNOUNCE_INTERVAL) {
      this.lastAnnounceTick = ticks;
      this.announceBuildings();
      this.templesPlacedThisMinute = 0;
    }

    // Periodic chat message (not an alarm) — uses CHAT so no siren fires
    if (ticks - this.lastPraiseTick >= this.PRAISE_INTERVAL) {
      this.lastPraiseTick = ticks;
      const idx = this.random.nextInt(0, GOD_ATTACK_PHRASES.length - 1);
      this.mg.displayMessage(
        GOD_ATTACK_PHRASES[idx],
        MessageType.CHAT,
        this.godPlayer.id(),
      );
    }

    // Peaceful nations (not at war with GOD) build a temple every 5 minutes as tribute
    if (ticks - this.lastPeacefulTempleTick >= this.PEACEFUL_TEMPLE_INTERVAL) {
      this.lastPeacefulTempleTick = ticks;
      this.placeTemplesForPeacefulNations();
    }
  }

  private placeTempleForGod(): void {
    if (!this.mg || !this.godPlayer) return;
    // Keep shore tiles free for port placement — sample inland tiles only
    const tile = this.bestInlandTileForGod(UnitType.Temple);
    if (tile === null) return;
    if (this.godPlayer.canBuild(UnitType.Temple, tile) === false) return;
    const cost = this.mg.unitInfo(UnitType.Temple).cost(this.godPlayer);
    this.godPlayer.addGold(cost);
    this.mg.addExecution(
      new ConstructionExecution(this.godPlayer, UnitType.Temple, tile),
    );
    this.templesPlacedThisMinute++;
  }

  private placePortForGod(): void {
    if (!this.mg || !this.godPlayer) return;
    const tiles = Array.from(this.godPlayer.tiles());
    if (tiles.length === 0) return;
    const coastalTiles = tiles.filter((t) => this.mg!.isOceanShore(t));
    if (coastalTiles.length === 0) return;
    const tile = coastalTiles[this.random.nextInt(0, coastalTiles.length - 1)];
    if (this.godPlayer.canBuild(UnitType.Port, tile) === false) return;
    const cost = this.mg.unitInfo(UnitType.Port).cost(this.godPlayer);
    this.godPlayer.addGold(cost);
    this.mg.addExecution(
      new ConstructionExecution(this.godPlayer, UnitType.Port, tile),
    );
  }

  private bestTileForGod(unitType: UnitType): TileRef | null {
    if (!this.mg || !this.godPlayer) return null;
    const tiles = Array.from(this.godPlayer.tiles());
    if (tiles.length === 0) return null;
    const sampleSize = Math.min(tiles.length, 80);
    const sample: TileRef[] = Array.from(
      { length: sampleSize },
      () => tiles[this.random.nextInt(0, tiles.length - 1)],
    );
    for (const tile of sample) {
      if (this.godPlayer.canBuild(unitType, tile) !== false) {
        return tile;
      }
    }
    return null;
  }

  // Same as bestTileForGod but skips ocean-shore tiles so ports can use them
  private bestInlandTileForGod(unitType: UnitType): TileRef | null {
    if (!this.mg || !this.godPlayer) return null;
    const tiles = Array.from(this.godPlayer.tiles()).filter(
      (t) => !this.mg!.isOceanShore(t),
    );
    if (tiles.length === 0) return this.bestTileForGod(unitType);
    const sampleSize = Math.min(tiles.length, 80);
    const sample: TileRef[] = Array.from(
      { length: sampleSize },
      () => tiles[this.random.nextInt(0, tiles.length - 1)],
    );
    for (const tile of sample) {
      if (this.godPlayer.canBuild(unitType, tile) !== false) {
        return tile;
      }
    }
    return null;
  }

  private retaliateAndExplodeTemples(): void {
    if (!this.mg || !this.godPlayer) return;
    const attacks = this.godPlayer.incomingAttacks();
    if (attacks.length === 0) return;
    const attackers = new Set(attacks.map((a) => a.attacker()));
    for (const attacker of attackers) {
      if (this.godPlayer.isAlliedWith(attacker)) continue;

      const isNewAttacker = !this.knownAttackers.has(attacker.id());
      if (isNewAttacker) {
        this.knownAttackers.add(attacker.id());
        // Broadcast war-join message to all players
        this.mg.displayMessage(
          `⚔ ${attacker.name()} has declared war on GOD Almighty! ⚔`,
          MessageType.CHAT,
          null,
        );
        // Begin blockade of this aggressor
        this.blockadePlayer(attacker);
      }

      if (this.killerID === null) {
        this.killerID = attacker.id();
      }

      const attackerTemples = attacker.units(UnitType.Temple);
      for (const temple of attackerTemples) {
        const cost = this.mg.unitInfo(UnitType.AtomBomb).cost(this.godPlayer);
        this.godPlayer.addGold(cost);
        // Detonate from inside the temple — pass temple tile as src so no incoming missile
        this.mg.addExecution(
          new NukeExecution(
            UnitType.AtomBomb,
            this.godPlayer,
            temple.tile(),
            temple.tile(),
            9999,
            0,
            true,
          ),
        );
      }

      this.sendGodAttack(attacker);
    }
  }

  private triggerGodDeath(): void {
    if (!this.mg || !this.godPlayer) return;

    // Announce GOD's defiance — alarm siren fires
    this.mg.displayMessage(
      "✝ Nah i'd win ✝",
      MessageType.JESUS_REBORN,
      null,
    );

    // Bomb GOD's full vertical band from edge to edge as a solid horizontal line.
    // Delay 90 ticks (~3 seconds) so players can read the "Nah i'd win" message first.
    if (this.godYRows.size === 0) return;

    let minY = Infinity;
    let maxY = -Infinity;
    for (const y of this.godYRows) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    const mapWidth = this.mg.width();
    const xSpacing = 15; // dense enough that blast circles overlap → looks like a solid line
    const ySpacing = 5; // bomb every 5th row through GOD's vertical band
    const DELAY_TICKS = 90; // ~3 second pause before detonation

    for (let y = minY; y <= maxY; y += ySpacing) {
      for (let x = 0; x < mapWidth; x += xSpacing) {
        if (!this.mg.isValidCoord(x, y)) continue;
        const tile = this.mg.ref(x, y);
        if (!this.mg.isLand(tile)) continue;
        const cost = this.mg.unitInfo(UnitType.AtomBomb).cost(this.godPlayer);
        this.godPlayer.addGold(cost);
        this.mg.addExecution(
          new NukeExecution(
            UnitType.AtomBomb,
            this.godPlayer,
            tile,
            tile,
            9999,
            DELAY_TICKS,
            true,
          ),
        );
      }
    }
  }

  private placeTemplesForPeacefulNations(): void {
    if (!this.mg || !this.godPlayer) return;
    // Any alive player that has never attacked GOD gets a free temple built on their land
    const peaceful = this.mg.players().filter(
      (p) =>
        p.isAlive() &&
        p.id() !== this.godPlayer!.id() &&
        p.id() !== this.nation.playerInfo.id &&
        !this.knownAttackers.has(p.id()),
    );
    for (const player of peaceful) {
      const tiles = Array.from(player.tiles()).filter(
        (t) => !this.mg!.isOceanShore(t),
      );
      if (tiles.length === 0) continue;
      const tile = tiles[this.random.nextInt(0, tiles.length - 1)];
      if (player.canBuild(UnitType.Temple, tile) === false) continue;
      // Give the player the cost so they aren't penalised for this divine gift
      const cost = this.mg.unitInfo(UnitType.Temple).cost(player);
      player.addGold(cost);
      this.mg.addExecution(
        new ConstructionExecution(player, UnitType.Temple, tile),
      );
    }
  }

  private expandGod(): void {
    if (!this.mg || !this.godPlayer) return;
    const troops = this.godPlayer.troops();
    if (troops < 50_000) return;
    // Pick a random neighboring enemy to attack
    const neighbors = this.mg
      .players()
      .filter(
        (p) =>
          p.isAlive() &&
          p.id() !== this.godPlayer!.id() &&
          !this.godPlayer!.isAlliedWith(p) &&
          this.godPlayer!.sharesBorderWith(p),
      );
    if (neighbors.length === 0) {
      // No border neighbors — attack TerraNullius (expand into neutral land)
      this.mg.addExecution(
        new AttackExecution(
          Math.floor(troops * 0.1),
          this.godPlayer,
          this.mg.terraNullius().id(),
        ),
      );
      return;
    }
    const target = neighbors[this.random.nextInt(0, neighbors.length - 1)];
    this.mg.addExecution(
      new AttackExecution(Math.floor(troops * 0.15), this.godPlayer, target.id()),
    );
  }

  private buildWarshipForGod(): void {
    if (!this.mg || !this.godPlayer) return;
    const tile = this.bestTileForGod(UnitType.Warship);
    if (tile === null) return;
    if (this.godPlayer.canBuild(UnitType.Warship, tile) === false) return;
    const cost = this.mg.unitInfo(UnitType.Warship).cost(this.godPlayer);
    this.godPlayer.addGold(cost);
    this.mg.addExecution(
      new ConstructionExecution(this.godPlayer, UnitType.Warship, tile),
    );
  }

  private sendGodAttack(target: Player): void {
    if (!this.mg || !this.godPlayer) return;
    // Only send a land attack when GOD is actually adjacent to the target — otherwise
    // the attack shows up as "incoming" on the client immediately even if GOD is across
    // the entire map, causing false war notifications with no visible action.
    if (!this.godPlayer.sharesBorderWith(target)) return;
    const troops = this.godPlayer.troops();
    if (troops < 10_000) return;
    const sendTroops = Math.floor(troops * 0.4);
    this.mg.addExecution(
      new AttackExecution(sendTroops, this.godPlayer, target.id()),
    );
  }

  private sendGodBoatInvasion(): void {
    if (!this.mg || !this.godPlayer) return;
    const shoreTiles = Array.from(this.godPlayer.borderTiles()).filter((t) =>
      this.mg!.isOceanShore(t),
    );
    if (shoreTiles.length === 0) return;

    // Try up to 3 different launch points to find a reachable enemy island
    for (let attempt = 0; attempt < 3; attempt++) {
      const src = this.random.randElement(shoreTiles);
      const srcX = this.mg.x(src);
      const srcY = this.mg.y(src);

      // Search for an enemy or neutral land tile — cast a wide net (350 tiles)
      // so GOD can reach distant islands and continents
      const dist = 350;
      let dst: TileRef | null = null;
      for (let i = 0; i < 600; i++) {
        const randX = this.random.nextInt(srcX - dist, srcX + dist);
        const randY = this.random.nextInt(srcY - dist, srcY + dist);
        if (!this.mg.isValidCoord(randX, randY)) continue;
        const tile = this.mg.ref(randX, randY);
        if (!this.mg.isLand(tile)) continue;
        const owner = this.mg.owner(tile);
        // Skip own land and allies
        if (owner.isPlayer() && this.godPlayer.isFriendly(owner)) continue;
        dst = tile;
        break;
      }

      if (dst === null) continue;

      const dstOwner = this.mg.owner(dst);
      const targetID = dstOwner.isPlayer()
        ? (dstOwner).id()
        : this.godPlayer.id();

      // Send 30% of GOD's troops via boat
      const troops = Math.floor(this.godPlayer.troops() * 0.3);
      if (troops < 10_000) return;

      this.mg.addExecution(
        new TransportShipExecution(
          this.godPlayer,
          targetID,
          dst,
          troops,
          null,
        ),
      );
      return;
    }
  }

  private maintainBlockades(): void {
    if (!this.mg || !this.godPlayer) return;
    // Remove dead or allied blockade targets
    for (const playerID of this.blockadedPlayers) {
      const target = this.mg.players().find((p) => p.id() === playerID);
      if (!target || !target.isAlive()) {
        this.blockadedPlayers.delete(playerID);
        continue;
      }
      if (playerID !== this.killerID && this.godPlayer.isAlliedWith(target)) {
        this.blockadedPlayers.delete(playerID);
        continue;
      }
    }
    // Prune dead warships from tracking list
    const alive = this.allBlockadeWarships.filter((w) => w.isActive());
    this.allBlockadeWarships.length = 0;
    alive.forEach((w) => this.allBlockadeWarships.push(w));

    // If all blockade warships are dead and there are still blockaded players, spawn a new batch
    if (this.allBlockadeWarships.length === 0 && this.blockadedPlayers.size > 0) {
      for (const playerID of this.blockadedPlayers) {
        const target = this.mg.players().find((p) => p.id() === playerID);
        if (target && target.isAlive()) {
          this.spawnBlockadeForPlayer(target);
        }
      }
    }
  }

  private blockadePlayer(target: Player): void {
    if (!this.mg || !this.godPlayer) return;
    this.blockadedPlayers.add(target.id());
    // Only spawn warships if none are currently alive — reuse existing fleet
    const anyAlive = this.allBlockadeWarships.some((w) => w.isActive());
    if (!anyAlive) {
      this.spawnBlockadeForPlayer(target);
    }
  }

  private spawnBlockadeForPlayer(target: Player): void {
    if (!this.mg || !this.godPlayer) return;
    const tiles = Array.from(target.tiles());
    const shoreTiles = tiles.filter((t) => this.mg!.isOceanShore(t));
    if (shoreTiles.length === 0) return;
    // 1 warship per 20 coastline tiles, minimum 1
    const numWarships = Math.max(1, Math.floor(shoreTiles.length / 20));
    const step = Math.floor(shoreTiles.length / numWarships);
    for (let i = 0; i < numWarships; i++) {
      const coast = shoreTiles[i * step];
      const ocean = this.findBlockadeOceanTile(coast);
      if (ocean !== null) {
        this.spawnBlockadeWarship(ocean);
      }
    }
  }

  private findBlockadeOceanTile(coast: TileRef): TileRef | null {
    if (!this.mg) return null;
    const cx = this.mg.x(coast);
    const cy = this.mg.y(coast);
    const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dx, dy] of dirs) {
      for (let dist = 15; dist <= 30; dist++) {
        const nx = cx + dx * dist;
        const ny = cy + dy * dist;
        if (!this.mg.isValidCoord(nx, ny)) continue;
        const tile = this.mg.ref(nx, ny);
        if (this.mg.isOcean(tile)) return tile;
      }
    }
    return null;
  }

  private spawnBlockadeWarship(oceanTile: TileRef): void {
    if (!this.mg || !this.godPlayer) return;
    if (!this.mg.isOcean(oceanTile)) return;
    // Give GOD the gold so the buildUnit cost check passes
    const cost = this.mg.unitInfo(UnitType.Warship).cost(this.godPlayer);
    this.godPlayer.addGold(cost);
    // Build the warship directly at the target ocean tile:
    // - ignoreDisabled=true skips the advanced-mode gate
    // - bypasses warshipSpawn() which would otherwise require a Port unit
    const warship = this.godPlayer.buildUnit(
      UnitType.Warship,
      oceanTile,
      { patrolTile: oceanTile },
      true, // ignoreDisabled
    );
    // Track it so we know when the whole fleet is dead
    this.allBlockadeWarships.push(warship);
    // Hand the live unit to WarshipExecution for patrol/combat behaviour
    this.mg.addExecution(new WarshipExecution(warship));
  }

  private exploreAsGod(): void {
    if (!this.mg || !this.godPlayer) return;
    const troops = this.godPlayer.troops();
    if (troops < 10_000) return;
    // Send a small force to a distant random tile
    const x = this.random.nextInt(0, this.mg.width());
    const y = this.random.nextInt(0, this.mg.height());
    if (!this.mg.isValidCoord(x, y)) return;
    const tile = this.mg.ref(x, y);
    if (!this.mg.isLand(tile)) return;
    const owner = this.mg.hasOwner(tile) ? this.mg.owner(tile) : null;
    if (owner === null || !owner.isPlayer()) {
      // expand to neutral
      this.mg.addExecution(
        new AttackExecution(Math.floor(troops * 0.05), this.godPlayer, null),
      );
    } else {
      const target = owner;
      if (!this.godPlayer.isAlliedWith(target)) {
        this.mg.addExecution(
          new AttackExecution(
            Math.floor(troops * 0.05),
            this.godPlayer,
            target.id(),
          ),
        );
      }
    }
  }

  private announceBuildings(): void {
    if (!this.mg || !this.godPlayer) return;
    if (this.templesPlacedThisMinute === 0) return;
    const totalTemples = this.mg
      .players()
      .reduce((sum, p) => sum + p.units(UnitType.Temple).length, 0);
    this.mg.displayMessage(
      `✝ GOD placed ${this.templesPlacedThisMinute} temple(s) this minute — ${totalTemples} total temples on the map ✝`,
      MessageType.CHAT,
      null,
    );
  }

  private randomNeutralLand(): TileRef | null {
    if (!this.mg) return null;
    const cell = this.nation.spawnCell;
    const delta = 200;
    for (let i = 0; i < 300; i++) {
      const x =
        i < 150
          ? this.random.nextInt(cell.x - delta, cell.x + delta)
          : this.random.nextInt(0, this.mg.width());
      const y =
        i < 150
          ? this.random.nextInt(cell.y - delta, cell.y + delta)
          : this.random.nextInt(0, this.mg.height());
      if (!this.mg.isValidCoord(x, y)) continue;
      const tile = this.mg.ref(x, y);
      if (this.mg.isLand(tile) && !this.mg.hasOwner(tile)) return tile;
    }
    return null;
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return true;
  }
}
