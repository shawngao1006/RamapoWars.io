import { ClientID } from "../Schemas";
import { Execution, Game } from "../game/Game";

export class PossessExecution implements Execution {
  private active = true;
  private mg!: Game;

  constructor(
    private readonly clientID: ClientID,
    private readonly targetPlayerName: string,
  ) {}

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
  }

  tick(_ticks: number): void {
    const needle = this.targetPlayerName.toLowerCase().replace(/\s+/g, "");
    const target = this.mg.allPlayers().find(
      (p) => p.name().toLowerCase().replace(/\s+/g, "") === needle && p.isAlive(),
    );
    if (target) {
      this.mg.setPossessOverride(this.clientID, target.id());
      console.log(`[Possess] ${this.clientID} now controls ${target.name()}`);
    } else {
      console.warn(`[Possess] No alive player found matching "${this.targetPlayerName}"`);
    }
    this.active = false;
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return true;
  }
}
