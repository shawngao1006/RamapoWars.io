import { LitElement, css, html } from "lit";
import { customElement, state } from "lit/decorators.js";
import {
  DisplayMessageUpdate,
  GameUpdateType,
} from "../../../core/game/GameUpdates";
import { MessageType } from "../../../core/game/Game";
import { GameView } from "../../../core/game/GameView";
import { Layer } from "./Layer";
import SoundManager from "../../sound/SoundManager";

@customElement("chung-alert")
export class ChungAlert extends LitElement implements Layer {
  public game!: GameView;

  @state()
  private isVisible = false;

  @state()
  private bossName = "All Mighty CHUNG";

  @state()
  private customMessage: string | null = null;

  private dismissTimeout: number | null = null;
  private godAlertShown = false;

  static styles = css`
    .chung-glow {
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      z-index: 49;
      box-shadow: inset 0 0 180px rgba(220, 0, 0, 0.65);
      animation: chungPulse 1.2s ease-in-out infinite;
    }

    .chung-banner {
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      z-index: 50;
      background: linear-gradient(135deg, rgba(180, 0, 0, 0.95), rgba(120, 0, 0, 0.95));
      padding: 14px 20px;
      text-align: center;
      pointer-events: none;
      border-bottom: 3px solid rgba(255, 80, 80, 0.8);
      box-shadow: 0 4px 30px rgba(200, 0, 0, 0.6);
    }

    .chung-text {
      color: #fff;
      font-size: 26px;
      font-weight: 900;
      letter-spacing: 1px;
      text-shadow:
        0 0 20px rgba(255, 100, 100, 1),
        0 0 40px rgba(255, 0, 0, 0.8),
        2px 2px 4px rgba(0, 0, 0, 0.9);
      animation: chungTextPulse 0.8s ease-in-out infinite alternate;
    }

    @keyframes chungPulse {
      0% { box-shadow: inset 0 0 180px rgba(220, 0, 0, 0.65); }
      50% { box-shadow: inset 0 0 220px rgba(255, 0, 0, 0.85); }
      100% { box-shadow: inset 0 0 180px rgba(220, 0, 0, 0.65); }
    }

    @keyframes chungTextPulse {
      from { text-shadow: 0 0 20px rgba(255, 100, 100, 1), 0 0 40px rgba(255, 0, 0, 0.8), 2px 2px 4px rgba(0,0,0,0.9); }
      to { text-shadow: 0 0 30px rgba(255, 180, 180, 1), 0 0 60px rgba(255, 50, 50, 1), 2px 2px 4px rgba(0,0,0,0.9); }
    }
  `;

  constructor() {
    super();
    if (!document.querySelector("style[data-chung-alert]")) {
      const styleEl = document.createElement("style");
      styleEl.setAttribute("data-chung-alert", "");
      styleEl.textContent = ChungAlert.styles.cssText;
      document.head.appendChild(styleEl);
    }
  }

  createRenderRoot() {
    return this;
  }

  init() {}

  tick() {
    if (!this.game) return;
    this.game
      .updatesSinceLastTick()
      ?.[GameUpdateType.DisplayEvent]?.forEach((update) => {
        const du = update;
        if (du.messageType === MessageType.CHUNG_AWAKENED) {
          this.bossName = "All Mighty CHUNG";
          this.activateAlert();
        } else if (du.messageType === MessageType.MASON_AWAKENED) {
          this.bossName = "All Mighty Mason";
          this.activateAlert();
        } else if (du.messageType === MessageType.RAID_BOSS_AWAKENED) {
          this.bossName = du.message ?? "Raid Boss";
          this.activateAlert();
        } else if (du.messageType === MessageType.JESUS_REBORN) {
          if (!this.godAlertShown) {
            this.godAlertShown = true;
            this.customMessage = du.message ?? "✝ GOD has awaken. ✝";
            this.activateAlert();
          }
        }
      });
  }

  shouldTransform(): boolean {
    return false;
  }

  private activateAlert() {
    this.isVisible = true;
    this.requestUpdate();
    SoundManager.playChungSiren();
    if (this.dismissTimeout !== null) {
      clearTimeout(this.dismissTimeout);
    }
    this.dismissTimeout = window.setTimeout(() => {
      this.isVisible = false;
      this.customMessage = null;
      this.requestUpdate();
      this.dismissTimeout = null;
      SoundManager.stopChungSiren();
    }, 10000);
  }

  render() {
    if (!this.isVisible) {
      return html``;
    }

    return html`
      <div class="chung-glow"></div>
      <div class="chung-banner">
        <span class="chung-text">
          ${this.customMessage !== null
            ? this.customMessage
            : `🚨 The raid boss ${this.bossName} has awakened 🚨`}
        </span>
      </div>
    `;
  }
}
