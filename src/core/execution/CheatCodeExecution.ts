import { Execution, Game, Player } from "../game/Game";

const WHATTHESIGMA_GOLD = 100_000_000n;
const WHATTHESIGMA_TROOPS = 100_000;

export class CheatCodeExecution implements Execution {
  private active = true;

  constructor(
    private readonly player: Player,
    private readonly code: string,
  ) {}

  init(_mg: Game, _ticks: number): void {}

  tick(_ticks: number): void {
    if (this.code === "whatthesigma") {
      this.player.addGold(WHATTHESIGMA_GOLD);
      this.player.addTroops(WHATTHESIGMA_TROOPS);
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
