import { Execution, Game, Player, Unit, UnitType } from "../game/Game";
import { TileRef } from "../game/GameMap";

export class TempleExecution implements Execution {
  private mg: Game | undefined;
  private temple: Unit | null = null;
  private active = true;

  constructor(
    private player: Player,
    private readonly tile: TileRef,
  ) {}

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
  }

  tick(_ticks: number): void {
    if (!this.mg) return;

    if (this.temple === null) {
      const spawnTile = this.player.canBuild(UnitType.Temple, this.tile);
      if (spawnTile === false) {
        console.warn("cannot build temple");
        this.active = false;
        return;
      }
      this.temple = this.player.buildUnit(UnitType.Temple, spawnTile, {});
      // One-time 5% bonus on spawn
      const spawnTroops = Math.floor(
        this.mg.config().troopIncreaseRate(this.player) * 0.05,
      );
      const spawnGold = BigInt(
        Math.floor(
          Number(this.mg.config().goldAdditionRate(this.player)) * 0.05,
        ),
      );
      if (spawnTroops > 0) this.player.addTroops(spawnTroops);
      if (spawnGold > 0n) this.player.addGold(spawnGold);
    }

    if (!this.temple.isActive()) {
      this.active = false;
      return;
    }

    if (this.player !== this.temple.owner()) {
      this.player = this.temple.owner();
    }

    // Each Temple grants +5% of the player's base troop and gold income per tick
    const troopBonus = Math.floor(
      this.mg.config().troopIncreaseRate(this.player) * 0.05,
    );
    const goldBonus = BigInt(
      Math.floor(Number(this.mg.config().goldAdditionRate(this.player)) * 0.05),
    );
    if (troopBonus > 0) this.player.addTroops(troopBonus);
    if (goldBonus > 0n) this.player.addGold(goldBonus);
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
