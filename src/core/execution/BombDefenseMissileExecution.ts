import { Execution, Game, Player, Unit, UnitType } from "../game/Game";
import { AirPathFinder } from "../pathfinding/PathFinding";
import { PseudoRandom } from "../PseudoRandom";
import { TileRef } from "../game/GameMap";

export class BombDefenseMissileExecution implements Execution {
  private active = true;
  private pathFinder: AirPathFinder | undefined;
  private missile: Unit | undefined;
  private mg: Game | undefined;
  private readonly speed = 8;

  constructor(
    private readonly spawn: TileRef,
    private readonly owner: Player,
    private readonly ownerUnit: Unit,
    private readonly target: Unit,
  ) {}

  init(mg: Game, _ticks: number): void {
    this.pathFinder = new AirPathFinder(mg, new PseudoRandom(mg.ticks()));
    this.mg = mg;
  }

  tick(_ticks: number): void {
    if (!this.mg || !this.pathFinder) return;

    this.missile ??= this.owner.buildUnit(UnitType.SAMMissile, this.spawn, {});

    if (!this.missile.isActive()) {
      this.active = false;
      return;
    }

    if (!this.target.isActive() || !this.ownerUnit.isActive()) {
      this.missile.delete(false);
      this.active = false;
      return;
    }

    const targetTile = this.target.tile();

    for (let i = 0; i < this.speed; i++) {
      if (!this.target.isActive()) {
        this.missile.delete(false);
        this.active = false;
        return;
      }

      const currentTarget = this.target.tile();
      const result = this.pathFinder.nextTile(this.missile.tile(), currentTarget);

      if (result === true) {
        this.killTarget();
        return;
      }

      this.missile.move(result);

      const dist = this.mg.manhattanDist(this.missile.tile(), targetTile);
      if (dist <= 2) {
        this.killTarget();
        return;
      }
    }
  }

  private killTarget(): void {
    if (this.mg && this.target.isActive()) {
      const maxHealth =
        this.mg.unitInfo(this.target.type()).maxHealth ?? this.target.health();
      this.target.modifyHealth(-maxHealth, this.owner);
    }
    this.missile?.delete(false);
    this.active = false;
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
