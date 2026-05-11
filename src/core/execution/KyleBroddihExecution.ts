import {
  Execution,
  Game,
  Nation,
  Player,
  PlayerID,
  Tick,
} from "../game/Game";
import { flattenedEmojiTable } from "../Util";
import { EmojiExecution } from "./EmojiExecution";
import { FakeHumanExecution } from "./FakeHumanExecution";
import { GameID } from "../Schemas";

export const KYLE_NAME = "Kyle Broddih";

const US_FLAG_EMOJI = "🇺🇸";
const FLAG_COOLDOWN = 40;

export class KyleBroddihExecution implements Execution {
  private readonly inner: FakeHumanExecution;
  private mg: Game | undefined;
  private player: Player | null = null;
  private readonly flagPlantedAt = new Map<PlayerID, Tick>();

  constructor(
    gameID: GameID,
    private readonly nation: Nation,
  ) {
    this.inner = new FakeHumanExecution(gameID, nation);
  }

  init(mg: Game, ticks: number): void {
    this.mg = mg;
    this.inner.init(mg, ticks);
  }

  tick(ticks: number): void {
    this.inner.tick(ticks);
    this.tryFlagPlanting(ticks);
  }

  private tryFlagPlanting(ticks: Tick): void {
    if (this.mg === undefined) return;

    if (this.player === null) {
      this.player =
        this.mg
          .players()
          .find((p) => p.id() === this.nation.playerInfo.id) ?? null;
    }
    if (this.player === null || !this.player.isAlive()) return;

    const emojiIdx = flattenedEmojiTable.indexOf(US_FLAG_EMOJI as never);
    if (emojiIdx === -1) return;

    const targets = new Set<Player>();
    for (const attack of this.player.outgoingAttacks()) {
      const t = attack.target();
      if (t.isPlayer()) targets.add(t);
    }
    for (const attack of this.player.incomingAttacks()) {
      targets.add(attack.attacker());
    }

    for (const target of targets) {
      if (target.id() === this.player.id()) continue;
      const lastSent = this.flagPlantedAt.get(target.id()) ?? -FLAG_COOLDOWN;
      if (ticks - lastSent >= FLAG_COOLDOWN) {
        this.flagPlantedAt.set(target.id(), ticks);
        this.mg.addExecution(
          new EmojiExecution(this.player, target.id(), emojiIdx),
        );
      }
    }
  }

  isActive(): boolean {
    return this.inner.isActive();
  }

  activeDuringSpawnPhase(): boolean {
    return this.inner.activeDuringSpawnPhase();
  }
}
