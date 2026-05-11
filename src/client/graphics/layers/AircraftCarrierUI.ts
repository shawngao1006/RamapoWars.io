import { LitElement, html } from "lit";
import { customElement, state } from "lit/decorators.js";
import { EventBus } from "../../../core/EventBus";
import { UnitType } from "../../../core/game/Game";
import { GameView, UnitView } from "../../../core/game/GameView";
import { getStoredCount } from "../../../core/execution/CarrierStorage";
import {
  AircraftCarrierSelectEvent,
  UnitSelectionEvent,
} from "../../InputHandler";
import {
  StoreCarrierIntentEvent,
  ReleasePlanesIntentEvent,
} from "../../Transport";
import { Layer } from "./Layer";

import fighterPlaneImg from "../../../../resources/images/FighterPlaneOption.png";
import bomberPlaneImg from "../../../../resources/images/BomberPlaneOption.png";
import airWarshipImg from "../../../../resources/images/AirWarshipOption.png";

@customElement("aircraft-carrier-ui")
export class AircraftCarrierUI extends LitElement implements Layer {
  public game!: GameView;
  public eventBus!: EventBus;

  @state() private selectedCarrier: UnitView | null = null;
  @state() private visible = false;

  createRenderRoot() {
    return this;
  }

  init() {
    this.eventBus.on(AircraftCarrierSelectEvent, (e) =>
      this.onCarrierSelect(e),
    );
  }

  private onCarrierSelect(event: AircraftCarrierSelectEvent) {
    if (event.unitId === null) {
      this.selectedCarrier = null;
      this.visible = false;
      this.requestUpdate();
      return;
    }
    const unit = this.game.unit(event.unitId);
    if (unit && unit.type() === UnitType.AircraftCarrier && unit.isActive()) {
      this.selectedCarrier = unit;
      this.visible = true;
    } else {
      this.selectedCarrier = null;
      this.visible = false;
    }
    this.requestUpdate();
  }

  tick() {
    if (this.selectedCarrier && !this.selectedCarrier.isActive()) {
      this.selectedCarrier = null;
      this.visible = false;
      this.requestUpdate();
    }
  }

  private close() {
    this.visible = false;
    this.selectedCarrier = null;
    this.requestUpdate();
  }

  private storePlanes() {
    if (!this.selectedCarrier) return;
    this.eventBus.emit(new StoreCarrierIntentEvent(this.selectedCarrier.id()));
    this.close();
  }

  private releasePlanes() {
    if (!this.selectedCarrier) return;
    this.eventBus.emit(
      new ReleasePlanesIntentEvent(this.selectedCarrier.id()),
    );
    this.close();
  }

  private enterMoveMode() {
    if (!this.selectedCarrier) return;
    this.eventBus.emit(new UnitSelectionEvent(this.selectedCarrier, true));
    this.close();
  }

  render() {
    if (!this.visible || !this.selectedCarrier || !this.game) {
      return html``;
    }

    const storedCount = getStoredCount(this.selectedCarrier.id());
    const hasStored = storedCount > 0;

    return html`
      <div
        class="fixed inset-0 z-[2000] flex items-center justify-center pointer-events-none"
      >
        <div
          class="pointer-events-auto bg-gray-900/95 border border-gray-600 rounded-xl p-4 shadow-2xl backdrop-blur-sm w-96"
        >
          <div class="flex items-center justify-between mb-4">
            <h3 class="text-white font-bold text-lg">Aircraft Carrier</h3>
            <button
              class="text-gray-400 hover:text-white text-2xl leading-none px-2"
              @click=${() => this.close()}
            >
              ✕
            </button>
          </div>

          <div class="flex flex-col gap-3">
            <div
              class="flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-all
                border-gray-500 hover:border-blue-400 hover:bg-gray-800/60 bg-gray-800/40"
              @click=${() => this.storePlanes()}
            >
              <img
                src=${fighterPlaneImg}
                alt="Store Plane"
                class="w-10 h-10 object-contain flex-shrink-0"
                style="image-rendering: pixelated;"
              />
              <div class="flex flex-col">
                <span class="text-white text-sm font-semibold">Store Plane</span>
                <span class="text-xs text-gray-400">Collect nearby planes into carrier</span>
              </div>
            </div>

            <div
              class="flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-all
                ${hasStored
                  ? "border-gray-500 hover:border-green-400 hover:bg-gray-800/60 bg-gray-800/40"
                  : "border-gray-700 bg-gray-800/20 opacity-50 cursor-not-allowed"}"
              @click=${() => hasStored && this.releasePlanes()}
            >
              <img
                src=${airWarshipImg}
                alt="Release Plane"
                class="w-10 h-10 object-contain flex-shrink-0"
                style="image-rendering: pixelated;"
              />
              <div class="flex flex-col">
                <span class="text-white text-sm font-semibold">Release Plane</span>
                <span class="text-xs font-bold ${hasStored ? "text-yellow-300" : "text-gray-500"}">
                  ${storedCount} stored
                </span>
              </div>
            </div>

            <div
              class="flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-all
                border-gray-500 hover:border-yellow-400 hover:bg-gray-800/60 bg-gray-800/40"
              @click=${() => this.enterMoveMode()}
            >
              <img
                src=${bomberPlaneImg}
                alt="Move Carrier"
                class="w-10 h-10 object-contain flex-shrink-0"
                style="image-rendering: pixelated; filter: hue-rotate(180deg);"
              />
              <div class="flex flex-col">
                <span class="text-white text-sm font-semibold">Move Carrier</span>
                <span class="text-xs text-gray-400">Then click an ocean tile</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }
}
