import { Fx } from "./Fx";

export class CrashingPlaneFx implements Fx {
  private elapsedTime = 0;
  private readonly duration = 1200;

  constructor(
    private readonly x: number,
    private readonly y: number,
    private readonly sprite: HTMLCanvasElement,
    private readonly size = 14,
  ) {}

  renderTick(frameTime: number, ctx: CanvasRenderingContext2D): boolean {
    this.elapsedTime += frameTime;
    if (this.elapsedTime >= this.duration) return false;

    const t = this.elapsedTime / this.duration;
    const alpha = Math.max(0, 1 - t * 1.1);
    const rotation = t * Math.PI * 3;
    const dy = t * 18;
    const scale = Math.max(0.3, 1 - t * 0.5);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(Math.round(this.x), Math.round(this.y + dy));
    ctx.rotate(rotation);
    ctx.scale(scale, scale);
    ctx.drawImage(
      this.sprite,
      -this.size / 2,
      -this.size / 2,
      this.size,
      this.size,
    );
    ctx.restore();

    return true;
  }
}
