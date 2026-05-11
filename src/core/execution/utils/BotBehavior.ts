import {
  AllianceRequest,
  Difficulty,
  Game,
  MessageType,
  Player,
  PlayerID,
  PlayerType,
  Relation,
  TerraNullius,
  Tick,
} from "../../game/Game";
import { AllianceExtensionExecution } from "../alliance/AllianceExtensionExecution";
import { AllianceRequestExecution } from "../alliance/AllianceRequestExecution";
import { BreakAllianceExecution } from "../alliance/BreakAllianceExecution";
import { AttackExecution } from "../AttackExecution";
import { EmojiExecution } from "../EmojiExecution";
import { DonateTroopsExecution } from "../DonateTroopExecution";
import { PseudoRandom } from "../../PseudoRandom";
import { flattenedEmojiTable } from "../../Util";

const emojiId = (e: typeof flattenedEmojiTable[number]) => flattenedEmojiTable.indexOf(e);
const EMOJI_ASSIST_ACCEPT = ([
  "👍",
  "😊",
] as const).map(emojiId);
const EMOJI_THUMBS_UP = emojiId("👍");
const ALLY_DEFEND_PHRASES = [
  "I got you bro!",
  "Not on my watch!",
  "Nobody attacks my ally!",
  "Hold on, I'm coming!",
  "They won't get through me!",
  "Back off — they're with me!",
  "You're not alone in this!",
  "Hang tight, reinforcements incoming!",
  "I'm riding to your defense!",
  "Touch my ally and you answer to me!",
];
const ALLY_ATTACK_PHRASES = [
  "Count me in!",
  "Let's crush them together!",
  "I'm piling in!",
  "Rolling with you!",
  "Let's take them down!",
  "I'm on your side!",
  "Let's go!",
  "Together we fight!",
  "Side by side!",
  "Joining the charge!",
];
const DONATION_PHRASES = [
  "Take these troops, hold on!",
  "Sending reinforcements!",
  "Here's some backup!",
  "Use these wisely!",
  "You need these more than me!",
  "Hang in there, I'm sending help!",
  "Hold the line — troops incoming!",
];
export const EMOJI_HECKLE = ([
  "🤡",
  "😡",
] as const).map(emojiId);

// Probability cycle for repeated alliance requests (after the first 100% attempt)
const ALLIANCE_CYCLE_CHANCES = [80, 60, 40, 30, 20, 10];
// ~5 minutes cooldown in ticks (roughly 2-3 ticks/sec → ~3000 ticks)
const ALLIANCE_COOLDOWN_TICKS = 3000;
// Minimum alive non-human players to trigger late game
const LATE_GAME_BOT_THRESHOLD = 5;
// 30 seconds of no attacks before a bot reconsiders a war-joining decision
const WAR_PEACE_RESET_TICKS = 900;
// 30 seconds between troop donations to the same ally
const DONATION_COOLDOWN_TICKS = 900;
// 4 minutes of continuous war before stalemate peace can trigger
const STALEMATE_MIN_TICKS = 7200;
// If neither side shifts territory by more than this fraction, it's a stalemate
const STALEMATE_TILE_THRESHOLD = 0.15;
const STALEMATE_PEACE_PHRASES = [
  "Neither of us is winning. Peace?",
  "This war is going nowhere. Truce?",
  "Let's call it a draw. Peace?",
  "White flag — what do you say?",
  "I propose peace. This stalemate helps no one.",
];

type AllianceCycleEntry = {
  attemptIndex: number;
  cooldownUntil: Tick;
};

export class BotBehavior {
  private enemy: Player | null = null;
  private enemyUpdated: Tick | undefined;

  // Alliance diplomacy state
  private permanentlyLockedFromAlliances = false;
  private readonly allianceCycleState = new Map<PlayerID, AllianceCycleEntry>();
  // Re-ally cooldown: track when an alliance with each player ended
  private readonly allianceEndedAt = new Map<PlayerID, Tick>();
  private prevAllyIds: Set<PlayerID> = new Set();

  // Defensive war-joining state
  // Key: "${allyId}:${attackerId}" — locked 'join' or 'watch' decision per observed war pair
  private readonly warDecisions = new Map<string, "join" | "watch">();
  // Cooldown for fallback troop donations to human allies we can't reach militarily
  private readonly lastDonationTick = new Map<PlayerID, number>();
  // Opportunistic third-party war joining (no alliance to either side)
  // Key: "nearby:${defenderId}:${attackerId}"
  private readonly nearbyWarDecisions = new Map<string, "join" | "watch">();
  private readonly lastNearbyWarActivityTick = new Map<string, Tick>();
  // Last tick when active incoming attacks were seen for each war pair (for peace-reset)
  private readonly lastWarActivityTick = new Map<string, Tick>();
  // Peak troops seen for each ally (for betrayal-when-destroyed detection)
  private readonly peakAllyTroops = new Map<PlayerID, number>();
  // Stalemate peace tracking: records tile counts when a war against each enemy started
  private readonly warStartInfo = new Map<string, {tick: Tick; myTiles: number; theirTiles: number}>();
  // Enemy IDs we have already sent a peace proposal to (don't spam)
  private readonly peaceProposeSet = new Set<string>();

  constructor(
    private readonly random: PseudoRandom,
    private readonly game: Game,
    private readonly player: Player,
    private readonly triggerRatio: number,
    private readonly reserveRatio: number,
    private readonly expandRatio: number,
  ) {}

  // ─── Late Game Detection ────────────────────────────────────────────────────

  isLateGame(): boolean {
    // Late game only applies in solo matches (exactly 1 human player ever in game)
    const humanCount = this.game.allPlayers()
      .filter((p) => p.type() === PlayerType.Human).length;
    if (humanCount !== 1) return false;
    // Late game begins when ≤ LATE_GAME_BOT_THRESHOLD non-human players remain alive
    const aliveNonHumans = this.game.players()
      .filter((p) => p.isAlive() && p.type() !== PlayerType.Human).length;
    return aliveNonHumans <= LATE_GAME_BOT_THRESHOLD;
  }

  // ─── Alliance Locking ───────────────────────────────────────────────────────

  /** Permanently prevent this bot from forming alliances (called on betrayal). */
  lockFromAlliances() {
    this.permanentlyLockedFromAlliances = true;
  }

  /** Whether this bot is currently able to form alliances. */
  canFormAlliances(): boolean {
    return !this.permanentlyLockedFromAlliances && !this.player.isTraitor();
  }

  /**
   * Call each tick to detect alliances that just ended and record when they ended.
   * This enables the 1-minute re-ally cooldown.
   */
  updateAllianceEndTracking() {
    const currentAllyIds = new Set(
      this.player.allies().map((a) => a.id()),
    );
    // Detect allies that are no longer allied
    for (const prevId of this.prevAllyIds) {
      if (!currentAllyIds.has(prevId)) {
        this.allianceEndedAt.set(prevId, this.game.ticks());
      }
    }
    this.prevAllyIds = currentAllyIds;
  }

  // ─── Alliance Request Handling ──────────────────────────────────────────────

  handleAllianceRequests() {
    for (const req of this.player.incomingAllianceRequests()) {
      if (this.shouldAcceptAllianceRequest(req)) {
        req.accept();
      } else {
        req.reject();
      }
    }
  }

  private shouldAcceptAllianceRequest(req: AllianceRequest): boolean {
    const requestor = req.requestor();

    // Never ally if permanently locked or already a traitor
    if (!this.canFormAlliances()) return false;

    // Never ally with traitor nations
    if (requestor.isTraitor()) return false;

    // Human-to-bot: use original simple logic (no cooldowns, no cycles)
    if (requestor.type() === PlayerType.Human) {
      if (this.player.relation(requestor) < Relation.Neutral) return false;
      if (requestor.numTilesOwned() > this.player.numTilesOwned() * 3) return true;
      if (requestor.alliances().length >= 3) return false;
      return true;
    }

    // Bot-to-bot: complex logic with cycle, cooldowns, and adjacency
    // 1-minute re-ally cooldown after an alliance with this player ended
    const endedAt = this.allianceEndedAt.get(requestor.id());
    if (endedAt !== undefined && this.game.ticks() - endedAt < 600) return false;

    const lateGame = this.isLateGame();

    if (lateGame) {
      // Late game: no adjacency requirement, always accept
      return true;
    }

    // Require adjacency for bot-to-bot
    if (!this.player.sharesBorderWith(requestor)) return false;

    // Too many alliances check
    if (requestor.alliances().length >= 3) return false;

    // Alliance probability cycle
    const state: AllianceCycleEntry = this.allianceCycleState.get(requestor.id()) ?? {
      attemptIndex: 0,
      cooldownUntil: 0,
    };

    // Block if still on cooldown
    if (this.game.ticks() < state.cooldownUntil) return false;

    if (state.attemptIndex === 0) {
      // First attempt: 100% success
      this.allianceCycleState.set(requestor.id(), {
        attemptIndex: 1,
        cooldownUntil: 0,
      });
      return true;
    }

    // Subsequent attempts: follow the probability cycle
    const cycleIndex = Math.min(state.attemptIndex - 1, ALLIANCE_CYCLE_CHANCES.length - 1);
    const successChance = ALLIANCE_CYCLE_CHANCES[cycleIndex];
    const roll = this.random.nextInt(0, 100);

    if (roll < successChance) {
      this.allianceCycleState.set(requestor.id(), {
        attemptIndex: state.attemptIndex + 1,
        cooldownUntil: 0,
      });
      return true;
    } else {
      this.allianceCycleState.set(requestor.id(), {
        attemptIndex: 0,
        cooldownUntil: this.game.ticks() + ALLIANCE_COOLDOWN_TICKS,
      });
      return false;
    }
  }

  handleAllianceExtensionRequests() {
    for (const alliance of this.player.alliances()) {
      // Alliance expiration tracked by Events Panel, only human ally can click Request to Renew
      // Skip if no expiration yet/ ally didn't request extension yet/ bot already agreed to extend
      if (!alliance.onlyOneAgreedToExtend()) continue;

      // Nation is either Friendly or Neutral as an ally. Bot has no attitude
      // If Friendly or Bot, always agree to extend. If Neutral, have random chance decide
      const human = alliance.other(this.player);
      if (
        this.player.type() === PlayerType.FakeHuman &&
        this.player.relation(human) === Relation.Neutral
      ) {
        if (!this.random.chance(1.5)) continue;
      }

      this.game.addExecution(
        new AllianceExtensionExecution(this.player, human.id()),
      );
    }
  }

  // ─── Betrayal ───────────────────────────────────────────────────────────────

  /**
   * Occasionally betray a weak or strategically valuable ally.
   * Only occurs outside of late game, and only once (permanently locks from alliances).
   */
  maybeBetrayAlly() {
    if (this.isLateGame()) return;
    if (!this.canFormAlliances()) return;
    // Very low base chance per call (~1%)
    if (!this.random.chance(100)) return;

    const allies = this.player.allies();
    if (allies.length === 0) return;

    for (const ally of allies) {
      if (!ally.isAlive()) continue;

      const allyTiles = ally.numTilesOwned();
      const myTiles = this.player.numTilesOwned();
      const isWeak = allyTiles > 0 && allyTiles < myTiles * 0.3;
      const isStrategicTarget =
        this.player.sharesBorderWith(ally) && this.random.chance(3);

      if (isWeak || isStrategicTarget) {
        // Betray: permanently lock from alliances and attack
        this.permanentlyLockedFromAlliances = true;
        this.game.addExecution(
          new BreakAllianceExecution(this.player, ally.id()),
        );
        this.setNewEnemy(ally, true);
        return;
      }
    }
  }

  // ─── Emoji / Target Helpers ─────────────────────────────────────────────────

  private emoji(player: Player, emoji: number) {
    if (player.type() !== PlayerType.Human) return;
    this.game.addExecution(new EmojiExecution(this.player, player.id(), emoji));
  }

  // ─── Enemy Selection ────────────────────────────────────────────────────────

  private setNewEnemy(newEnemy: Player | null, force = false) {
    if (newEnemy !== null && !force && !this.shouldAttack(newEnemy)) return;
    this.enemy = newEnemy;
    this.enemyUpdated = this.game.ticks();
  }

  private shouldAttack(other: Player): boolean {
    if (this.player === null) throw new Error("not initialized");
    if (this.player.isOnSameTeam(other)) {
      return false;
    }
    if (this.player.isFriendly(other)) {
      if (this.shouldDiscourageAttack(other)) {
        return this.random.chance(200);
      }
      return this.random.chance(50);
    } else {
      if (this.shouldDiscourageAttack(other)) {
        return this.random.chance(4);
      }
      return true;
    }
  }

  private shouldDiscourageAttack(other: Player) {
    if (other.isTraitor()) {
      return false;
    }
    const { difficulty } = this.game.config().gameConfig();
    if (
      difficulty === Difficulty.Hard ||
      difficulty === Difficulty.Impossible
    ) {
      return false;
    }
    if (other.type() !== PlayerType.Human) {
      return false;
    }
    // Only discourage attacks on Humans who are not traitors on easy or medium difficulty.
    return true;
  }

  private clearEnemy() {
    this.enemy = null;
  }

  forgetOldEnemies() {
    if (this.enemyUpdated === undefined) return;
    // Forget old enemies
    if (this.game.ticks() - this.enemyUpdated > 100) {
      this.clearEnemy();
    }
  }

  private hasReserveRatioTroops(): boolean {
    const maxTroops = this.game.config().maxTroops(this.player);
    const ratio = this.player.troops() / maxTroops;
    return ratio >= this.reserveRatio;
  }

  private hasTriggerRatioTroops(): boolean {
    const maxTroops = this.game.config().maxTroops(this.player);
    const ratio = this.player.troops() / maxTroops;
    return ratio >= this.triggerRatio;
  }

  private checkIncomingAttacks() {
    // Switch enemies if we're under attack
    const incomingAttacks = this.player.incomingAttacks();
    let largestAttack = 0;
    let largestAttacker: Player | undefined;
    for (const attack of incomingAttacks) {
      if (attack.troops() <= largestAttack) continue;
      largestAttack = attack.troops();
      largestAttacker = attack.attacker();
    }
    if (largestAttacker !== undefined) {
      this.setNewEnemy(largestAttacker, true);
    }
  }

  getNeighborTraitorToAttack(): Player | null {
    const traitors = this.player
      .neighbors()
      .filter((n): n is Player => n.isPlayer() && n.isTraitor());
    return traitors.length > 0 ? this.random.randElement(traitors) : null;
  }

  assistAllies() {
    const lateGame = this.isLateGame();
    const ticks = this.game.ticks();

    // ── Expire stale war decisions (30s peace: neither side attacked) ──────────
    for (const [key, lastTick] of this.lastWarActivityTick) {
      if (ticks - lastTick > WAR_PEACE_RESET_TICKS) {
        this.warDecisions.delete(key);
        this.lastWarActivityTick.delete(key);
      }
    }

    // ── Betrayal: if an ally is being destroyed, break and attack them ─────────
    for (const ally of this.player.allies()) {
      // Keep peak troop count updated
      const peak = this.peakAllyTroops.get(ally.id()) ?? 0;
      if (ally.troops() > peak) {
        this.peakAllyTroops.set(ally.id(), ally.troops());
      }
      // If ally has fallen to <15% of their peak while under attack → betray
      const allyPeak = this.peakAllyTroops.get(ally.id()) ?? ally.troops();
      if (
        allyPeak > 10_000 &&
        ally.troops() < allyPeak * 0.15 &&
        ally.incomingAttacks().length > 0 &&
        this.player.sharesBorderWith(ally)
      ) {
        this.permanentlyLockedFromAlliances = true;
        this.game.addExecution(
          new BreakAllianceExecution(this.player, ally.id()),
        );
        this.setNewEnemy(ally, true);
        return;
      }
    }

    // ── Defensive war-joining: protect allies being attacked ──────────────────
    for (const ally of this.player.allies()) {
      const attackers = [
        ...new Set(
          ally
            .incomingAttacks()
            .map((a) => a.attacker())
            .filter((a) => a !== this.player && !this.player.isAlliedWith(a)),
        ),
      ];

      for (const attacker of attackers) {
        const key = `${ally.id()}:${attacker.id()}`;
        // Refresh activity clock — this war is still active
        this.lastWarActivityTick.set(key, ticks);

        const existing = this.warDecisions.get(key);
        if (existing === undefined) {
          // Human ally: 60% join chance. Bot ally: 37.5% join chance.
          const join = lateGame
            ? true
            : ally.type() === PlayerType.Human
              ? this.random.nextInt(0, 100) < 60
              : (this.random.chance(2) && !this.random.chance(4));
          const decision = join ? "join" : "watch";
          this.warDecisions.set(key, decision);
          if (decision === "watch") continue;
          // 'join' path falls through below
        } else if (existing === "watch") {
          continue; // committed to watching, do nothing
        }

        // Decision is 'join' — act on it each tick
        // For human allies, skip the relation check (if we're allied, we help)
        if (!lateGame && ally.type() !== PlayerType.Human && this.player.relation(ally) < Relation.Friendly) {
          continue;
        }
        // If the ally being defended is the human player, send a chat message
        if (ally.type() === PlayerType.Human) {
          const phrase = this.random.randElement(ALLY_DEFEND_PHRASES);
          this.game.displayChat(
            phrase,
            "ally",
            undefined,
            ally.id(),
            true,
            this.player.id(),
          );
          this.game.addExecution(
            new EmojiExecution(this.player, ally.id(), EMOJI_THUMBS_UP),
          );
          this.game.displayMessage(
            `<span style="color:#44ff88">🤝 ${this.player.name()} has joined the war on your side!</span>`,
            MessageType.WAR_JOINED_WITH,
            ally.id(),
          );
        }
        this.setNewEnemy(attacker, lateGame);
        this.emoji(ally, this.random.randElement(EMOJI_ASSIST_ACCEPT));
        return;
      }
    }

    // ── Offensive assist: join ally's active attack ───────────────────────────
    // When an ally (human or bot) is attacking someone, this bot can pile in.
    // If the ally is a human player, the same 50/50 committed decision applies
    // and a "I got you!" chat message is sent on join.
    for (const ally of this.player.allies()) {
      if (ally.targets().length === 0) continue;

      // For human allies skip the relation check; for others require Friendly
      if (!lateGame && ally.type() !== PlayerType.Human && this.player.relation(ally) < Relation.Friendly) {
        continue;
      }

      for (const target of ally.targets()) {
        if (target === this.player) {
          continue;
        }
        if (this.player.isAlliedWith(target)) {
          continue;
        }
        // Only join if we can actually reach the target by land
        if (!this.player.sharesBorderWith(target)) {
          continue;
        }

        if (ally.type() === PlayerType.Human) {
          // Human ally is attacking — apply the same commit system
          const key = `off:${ally.id()}:${target.id()}`;
          this.lastWarActivityTick.set(key, ticks);

          const existing = this.warDecisions.get(key);
          if (existing === undefined) {
            const decision = lateGame || this.random.chance(2) ? "join" : "watch";
            this.warDecisions.set(key, decision);
            if (decision === "watch") continue;
          } else if (existing === "watch") {
            continue;
          }
          // Decision is 'join' — send chat + thumbs up + attack
          const phrase = this.random.randElement(ALLY_ATTACK_PHRASES);
          this.game.displayChat(
            phrase,
            "ally",
            undefined,
            ally.id(),
            true,
            this.player.id(),
          );
          this.game.addExecution(
            new EmojiExecution(this.player, ally.id(), EMOJI_THUMBS_UP),
          );
          this.game.displayMessage(
            `<span style="color:#44ff88">🤝 ${this.player.name()} has joined the war on your side!</span>`,
            MessageType.WAR_JOINED_WITH,
            ally.id(),
          );
          this.setNewEnemy(target, lateGame);
          return;
        }

        // Bot ally attacking — join without chat or commit
        if (!lateGame) {
          this.player.updateRelation(ally, -20);
        }
        this.setNewEnemy(target, lateGame);
        return;
      }
    }

    // ── Fallback donation: can't reach any enemy, send 30% troops instead ────
    // If a human ally is in conflict but this bot shares no border with any of
    // the relevant enemies (can't physically join the fight), donate 30% of
    // current troops to them on a 30-second cooldown.
    for (const ally of this.player.allies()) {
      if (ally.type() !== PlayerType.Human) continue;

      const attackers = ally
        .incomingAttacks()
        .map((a) => a.attacker())
        .filter((a) => a.isPlayer() && !this.player.isAlliedWith(a));
      const targets = ally
        .targets()
        .filter(
          (t): t is Player =>
            t.isPlayer() &&
            t !== this.player &&
            !this.player.isAlliedWith(t),
        );
      const enemies = [...new Set([...attackers, ...targets])];

      if (enemies.length === 0) continue;

      // If we border any enemy we can fight — skip donation, war-join handled above
      const canFightLand = enemies.some((e) => this.player.sharesBorderWith(e));
      if (canFightLand) continue;

      // If we have ocean access, only skip donation if the nearest enemy shore is reachable
      // within 200 tiles — otherwise we're too far away and should just donate instead
      const myShore = Array.from(this.player.borderTiles()).filter((t) =>
        this.game.isOceanShore(t),
      );
      if (myShore.length > 0) {
        const closeEnough = enemies.some((e) => {
          const enemyShore = Array.from(e.borderTiles()).filter((t) =>
            this.game.isOceanShore(t),
          );
          return enemyShore.some((es) =>
            myShore.some((ms) => {
              const rawDx = Math.abs(this.game.x(ms) - this.game.x(es));
              const dx = this.game.wrapsHorizontally()
                ? Math.min(rawDx, this.game.width() - rawDx)
                : rawDx;
              const dy = Math.abs(this.game.y(ms) - this.game.y(es));
              return dx + dy <= 200;
            }),
          );
        });
        if (closeEnough) continue;
      }

      // Cooldown: only donate once per 30 seconds per human ally
      const lastDonation = this.lastDonationTick.get(ally.id()) ?? -DONATION_COOLDOWN_TICKS;
      if (ticks - lastDonation < DONATION_COOLDOWN_TICKS) continue;

      // 50% chance each re-roll (re-rolls every 30 seconds when cooldown expires)
      if (!this.random.chance(2)) continue;

      const amount = Math.floor(this.player.troops() * 0.3);
      if (amount <= 0 || !this.player.canDonateTroops(ally)) continue;

      this.lastDonationTick.set(ally.id(), ticks);
      this.game.addExecution(
        new DonateTroopsExecution(this.player, ally.id(), amount),
      );
      const phrase = this.random.randElement(DONATION_PHRASES);
      this.game.displayChat(phrase, "ally", undefined, ally.id(), true, this.player.id());
      this.game.addExecution(
        new EmojiExecution(this.player, ally.id(), EMOJI_THUMBS_UP),
      );
      return;
    }
  }

  maybeJoinNearbyWar() {
    const ticks = this.game.ticks();

    // Expire stale opportunistic decisions after 30s of no war activity
    for (const [key, lastTick] of this.lastNearbyWarActivityTick) {
      if (ticks - lastTick > WAR_PEACE_RESET_TICKS) {
        this.nearbyWarDecisions.delete(key);
        this.lastNearbyWarActivityTick.delete(key);
      }
    }

    for (const neighbor of this.player.neighbors()) {
      if (!neighbor.isPlayer()) continue;
      const neighborPlayer = neighbor;
      if (this.player.isAlliedWith(neighborPlayer)) continue;
      if (this.player.isOnSameTeam(neighborPlayer)) continue;

      const attackers = neighborPlayer
        .incomingAttacks()
        .map((a) => a.attacker())
        .filter(
          (a): a is Player =>
            a !== this.player &&
            !this.player.isAlliedWith(a) &&
            !this.player.isOnSameTeam(a),
        );

      for (const attacker of attackers) {
        const key = `nearby:${neighborPlayer.id()}:${attacker.id()}`;
        this.lastNearbyWarActivityTick.set(key, ticks);

        const existing = this.nearbyWarDecisions.get(key);
        if (existing === undefined) {
          const decision = this.random.nextInt(0, 100) < 30 ? "join" : "watch";
          this.nearbyWarDecisions.set(key, decision);
          if (decision === "watch") continue;
        } else if (existing === "watch") {
          continue;
        }

        // Only join if one side has at least 2× the troops — one side clearly losing
        const neighborTroops = neighborPlayer.troops();
        const attackerTroops = attacker.troops();
        const stronger = Math.max(neighborTroops, attackerTroops);
        const weaker = Math.min(neighborTroops, attackerTroops);
        if (weaker <= 0 || stronger / weaker < 2) continue;

        // Attack the weaker (losing) side to claim their land before it's gone
        const target = neighborTroops < attackerTroops ? neighborPlayer : attacker;
        if (!this.player.sharesBorderWith(target)) continue;

        // Notify human players involved in this war
        const helper = target === attacker ? neighborPlayer : attacker; // the one we're indirectly helping
        if (helper.type() === PlayerType.Human) {
          this.game.displayMessage(
            `<span style="color:#44ff88">⚔ ${this.player.name()} has joined the war on your side!</span>`,
            MessageType.WAR_JOINED_WITH,
            helper.id(),
          );
        } else if (target.type() === PlayerType.Human) {
          this.game.displayMessage(
            `<span style="color:#ff4444">⚔ ${this.player.name()} has joined the war against you!</span>`,
            MessageType.WAR_JOINED_AGAINST,
            target.id(),
          );
        }

        this.setNewEnemy(target, true);
        return;
      }
    }
  }

  maybeProposeStalemate() {
    if (!this.enemy?.isAlive()) return;
    if (!this.canFormAlliances()) return;
    if (this.player.isFriendly(this.enemy)) return;

    const ticks = this.game.ticks();
    const enemyId = String(this.enemy.id());

    if (this.peaceProposeSet.has(enemyId)) return;

    if (!this.warStartInfo.has(enemyId)) {
      this.warStartInfo.set(enemyId, {
        tick: ticks,
        myTiles: this.player.numTilesOwned(),
        theirTiles: this.enemy.numTilesOwned(),
      });
      return;
    }

    const info = this.warStartInfo.get(enemyId)!;
    if (ticks - info.tick < STALEMATE_MIN_TICKS) return;

    const myChange = Math.abs(this.player.numTilesOwned() - info.myTiles) / Math.max(1, info.myTiles);
    const theirChange = Math.abs(this.enemy.numTilesOwned() - info.theirTiles) / Math.max(1, info.theirTiles);

    if (myChange > STALEMATE_TILE_THRESHOLD || theirChange > STALEMATE_TILE_THRESHOLD) {
      // War is still progressing — reset baseline
      this.warStartInfo.set(enemyId, {
        tick: ticks,
        myTiles: this.player.numTilesOwned(),
        theirTiles: this.enemy.numTilesOwned(),
      });
      return;
    }

    // Stalemate — propose peace once
    this.peaceProposeSet.add(enemyId);
    const phrase = this.random.randElement(STALEMATE_PEACE_PHRASES);
    if (this.enemy.type() === PlayerType.Human) {
      this.game.displayChat(phrase, "ally", undefined, this.enemy.id(), true, this.player.id());
    }
    this.game.addExecution(new AllianceRequestExecution(this.player, this.enemy.id()));
  }

  selectEnemy(enemies: Player[]): Player | null {
    const lateGame = this.isLateGame();

    if (this.enemy === null) {
      // In late game, prioritize attacking the human player
      if (lateGame) {
        const humanPlayer = this.game.players().find(
          (p) => p.isAlive() && p.type() === PlayerType.Human,
        );
        if (humanPlayer && !this.player.isFriendly(humanPlayer)) {
          this.setNewEnemy(humanPlayer, true);
        }
      }

      // Save up troops until we reach the reserve ratio
      if (!this.hasReserveRatioTroops()) return null;

      // Maybe save up troops until we reach the trigger ratio
      if (!this.hasTriggerRatioTroops() && !this.random.chance(lateGame ? 3 : 10)) return null;

      if (this.enemy === null) {
        // Prefer neighboring bots
        const bots = this.player
          .neighbors()
          .filter(
            (n): n is Player => n.isPlayer() && n.type() === PlayerType.Bot,
          );
        if (bots.length > 0) {
          const density = (p: Player) => p.troops() / p.numTilesOwned();
          let lowestDensityBot: Player | undefined;
          let lowestDensity = Infinity;

          for (const bot of bots) {
            const currentDensity = density(bot);
            if (currentDensity < lowestDensity) {
              lowestDensity = currentDensity;
              lowestDensityBot = bot;
            }
          }

          if (lowestDensityBot !== undefined) {
            this.setNewEnemy(lowestDensityBot);
          }
        }
      }

      // Retaliate against incoming attacks
      if (this.enemy === null) {
        // Only after clearing bots
        this.checkIncomingAttacks();
      }

      // Select the most hated player
      if (this.enemy === null && this.random.chance(2)) {
        // 50% chance
        const mostHated = this.player.allRelationsSorted()[0];
        if (
          mostHated !== undefined &&
          mostHated.relation === Relation.Hostile
        ) {
          this.setNewEnemy(mostHated.player);
        }
      }

      // Select the weakest player
      if (this.enemy === null && enemies.length > 0) {
        this.setNewEnemy(enemies[0]);
      }

      // Select a random player
      if (this.enemy === null && enemies.length > 0) {
        this.setNewEnemy(this.random.randElement(enemies));
      }
    }

    // Sanity check, don't attack our allies or teammates
    return this.enemySanityCheck();
  }

  selectRandomEnemy(): Player | TerraNullius | null {
    const lateGame = this.isLateGame();

    if (this.enemy === null) {
      // In late game, prioritize the human player first
      if (lateGame) {
        const humanPlayer = this.game.players().find(
          (p) => p.isAlive() && p.type() === PlayerType.Human,
        );
        if (humanPlayer && !this.player.isFriendly(humanPlayer)) {
          this.setNewEnemy(humanPlayer, true);
        }
      }

      if (this.enemy === null) {
        // Save up troops until we reach the trigger ratio (looser in late game)
        if (!this.hasTriggerRatioTroops() && !lateGame) return null;

        // Choose a new enemy randomly
        const neighbors = this.player.neighbors();
        for (const neighbor of this.random.shuffleArray(neighbors)) {
          if (!neighbor.isPlayer()) continue;
          if (this.player.isFriendly(neighbor)) continue;
          if (neighbor.type() === PlayerType.FakeHuman) {
            if (this.random.chance(2)) {
              continue;
            }
          }
          this.setNewEnemy(neighbor);
        }
      }

      // Retaliate against incoming attacks
      if (this.enemy === null) {
        this.checkIncomingAttacks();
      }

      // Select a traitor as an enemy
      if (this.enemy === null) {
        const toAttack = this.getNeighborTraitorToAttack();
        if (toAttack !== null) {
          if (!this.player.isFriendly(toAttack) && this.random.chance(3)) {
            this.setNewEnemy(toAttack);
          }
        }
      }
    }

    // Sanity check, don't attack our allies or teammates
    return this.enemySanityCheck();
  }

  private enemySanityCheck(): Player | null {
    if (this.enemy && this.player.isFriendly(this.enemy)) {
      this.clearEnemy();
    }
    return this.enemy;
  }

  sendAttack(target: Player | TerraNullius) {
    if (target.isPlayer() && this.player.isOnSameTeam(target)) return;
    const maxTroops = this.game.config().maxTroops(this.player);
    const reserveRatio = target.isPlayer()
      ? this.reserveRatio
      : this.expandRatio;
    const targetTroops = maxTroops * reserveRatio;
    const troops = this.player.troops() - targetTroops;
    if (troops < 1) return;
    this.game.addExecution(
      new AttackExecution(
        troops,
        this.player,
        target.isPlayer() ? target.id() : null,
      ),
    );
  }
}
