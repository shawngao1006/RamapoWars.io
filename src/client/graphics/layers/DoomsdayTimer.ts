import { LitElement, html } from "lit";
import { customElement, state } from "lit/decorators.js";
import { UnitType } from "../../../core/game/Game";
import { DOOMSDAY_COUNTDOWN_TICKS } from "../../../core/execution/DoomsdayBombExecution";
import { GameUpdateType } from "../../../core/game/GameUpdates";
import { GameView } from "../../../core/game/GameView";
import { TileRef } from "../../../core/game/GameMap";
import { Layer } from "./Layer";

export type DoomsdayBombState = {
  triggeredAtTick: number;
  centerTile: TileRef;
};

// Shared singleton so StructureIconsLayer can read bomb state too
export const activeDoomsdayBombs: DoomsdayBombState[] = [];

@customElement("doomsday-timer")
export class DoomsdayTimer extends LitElement implements Layer {
  public game!: GameView;

  @state() private secondsRemaining = 0;
  @state() private active = false;
  @state() private detonating = false;

  createRenderRoot() {
    return this;
  }

  init() {}

  tick() {
    const updates = this.game.updatesSinceLastTick();
    const unitUpdates = updates?.[GameUpdateType.Unit];
    if (unitUpdates) {
      for (const upd of unitUpdates) {
        if (upd.unitType !== UnitType.DoomsdayBomb) continue;
        if (!upd.isActive) {
          const tile = upd.pos as TileRef | undefined;
          if (tile !== undefined) {
            const alreadyTracked = activeDoomsdayBombs.some(
              (b) => b.centerTile === tile,
            );
            if (!alreadyTracked) {
              activeDoomsdayBombs.push({
                triggeredAtTick: this.game.ticks(),
                centerTile: tile,
              });
            }
          }
        }
      }
    }

    // Purge bombs that have finished spreading (radius reached map edge proxy)
    const mapDiag = Math.sqrt(
      this.game.width() ** 2 + this.game.height() ** 2,
    );
    const nowTick = this.game.ticks();
    for (let i = activeDoomsdayBombs.length - 1; i >= 0; i--) {
      const b = activeDoomsdayBombs[i];
      const spreadRadius =
        nowTick - (b.triggeredAtTick + DOOMSDAY_COUNTDOWN_TICKS);
      if (spreadRadius > mapDiag + 20) {
        activeDoomsdayBombs.splice(i, 1);
      }
    }

    const countdown = activeDoomsdayBombs.find((b) => {
      const elapsed = nowTick - b.triggeredAtTick;
      return elapsed < DOOMSDAY_COUNTDOWN_TICKS;
    });

    if (countdown) {
      const elapsed = nowTick - countdown.triggeredAtTick;
      const remaining = Math.max(0, DOOMSDAY_COUNTDOWN_TICKS - elapsed);
      this.secondsRemaining = Math.ceil(remaining / 10);
      this.detonating = false;
      this.active = true;
      this.requestUpdate();
      return;
    }

    if (activeDoomsdayBombs.length > 0) {
      this.active = false;
      this.requestUpdate();
      return;
    }

    if (this.active) {
      this.active = false;
      this.requestUpdate();
    }
  }

  render() {
    if (!this.active) return html``;

    const mm = String(Math.floor(this.secondsRemaining / 60)).padStart(1, "0");
    const ss = String(this.secondsRemaining % 60).padStart(2, "0");
    const timeStr = this.detonating ? "DETONATING..." : `${mm}:${ss}`;

    const bannerStyle = this.detonating
      ? "position:fixed;top:40px;left:50%;transform:translateX(-50%);z-index:2000;background:rgba(220,80,0,0.95);border:2px solid #ff8800;border-radius:10px;padding:7px 28px;color:#fff;font-family:monospace,sans-serif;font-size:1.25rem;font-weight:bold;text-align:center;letter-spacing:2px;white-space:nowrap;box-shadow:0 0 40px 10px rgba(255,120,0,0.85);pointer-events:none;animation:ddpulse 0.4s ease-in-out infinite;"
      : "position:fixed;top:40px;left:50%;transform:translateX(-50%);z-index:2000;background:rgba(160,0,0,0.92);border:2px solid #ff4444;border-radius:10px;padding:7px 28px;color:#fff;font-family:monospace,sans-serif;font-size:1.25rem;font-weight:bold;text-align:center;letter-spacing:2px;white-space:nowrap;box-shadow:0 0 24px 6px rgba(255,0,0,0.7);pointer-events:none;";

    return html`
      <style>
        @keyframes ddpulse {
          0%,
          100% {
            opacity: 1;
          }
          50% {
            opacity: 0.6;
          }
        }
      </style>
      <div style=${bannerStyle}>☢️ DOOMSDAY BOMB ACTIVE — ${timeStr} ☢️</div>
    `;
  }
}
