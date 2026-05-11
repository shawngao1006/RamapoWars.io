import { LitElement, html, css } from "lit";
import { customElement, state } from "lit/decorators.js";
import { EventBus } from "../../../core/EventBus";
import { UnitType } from "../../../core/game/Game";
import { GameView, UnitView } from "../../../core/game/GameView";
import { AirportSelectEvent } from "../../InputHandler";
import { BuildPlaneIntentEvent } from "../../Transport";
import { renderNumber } from "../../Utils";
import { UIState } from "../UIState";
import { Layer } from "./Layer";

import fighterPlaneImg from "../../../../resources/images/FighterPlaneOption.png";
import bomberPlaneImg from "../../../../resources/images/BomberPlaneOption.png";
import airWarshipImg from "../../../../resources/images/AirWarshipOption.png";

@customElement("airport-ui")
export class AirportUI extends LitElement implements Layer {
  public game!: GameView;
  public eventBus!: EventBus;
  public uiState: UIState | null = null;

  @state() private selectedAirport: UnitView | null = null;
  @state() private visible = false;

  createRenderRoot() {
    return this;
  }

  init() {
    this.eventBus.on(AirportSelectEvent, (e) => this.onAirportSelect(e));
  }

  private onAirportSelect(event: AirportSelectEvent) {
    if (event.unitId === null) {
      this.selectedAirport = null;
      this.visible = false;
      this.requestUpdate();
      return;
    }
    const unit = this.game.unit(event.unitId);
    if (
      unit &&
      (unit.type() === UnitType.Airport || unit.type() === UnitType.AircraftCarrier) &&
      unit.isActive()
    ) {
      this.selectedAirport = unit;
      this.visible = true;
    } else {
      this.selectedAirport = null;
      this.visible = false;
    }
    this.requestUpdate();
  }

  tick() {
    if (this.selectedAirport && !this.selectedAirport.isActive()) {
      this.selectedAirport = null;
      this.visible = false;
      this.requestUpdate();
    }
  }

  private suppressClick() {
    if (this.uiState) this.uiState.suppressNextClick = true;
  }

  private close() {
    this.visible = false;
    this.selectedAirport = null;
    this.requestUpdate();
  }

  private canAfford(type: UnitType): boolean {
    const player = this.game?.myPlayer();
    if (!player) return false;
    const info = this.game?.config().unitInfo(type);
    if (!info) return false;
    const cost = info.cost(player);
    return player.gold() >= cost;
  }

  private getCost(type: UnitType): bigint {
    const player = this.game?.myPlayer();
    if (!player) return 0n;
    const info = this.game?.config().unitInfo(type);
    if (!info) return 0n;
    return info.cost(player);
  }

  private buildPlane(
    planeType: UnitType.FighterPlane | UnitType.BomberPlane | UnitType.AirWarship,
  ) {
    if (!this.selectedAirport) return;
    if (!this.canAfford(planeType)) return;
    const typeStr =
      planeType === UnitType.FighterPlane
        ? "Fighter Plane"
        : planeType === UnitType.AirWarship
          ? "Air Warship"
          : "Bomber Plane";
    this.eventBus.emit(
      new BuildPlaneIntentEvent(this.selectedAirport.id(), typeStr),
    );
    this.close();
  }

  render() {
    if (!this.visible || !this.selectedAirport || !this.game) {
      return html``;
    }

    const fighterAffordable = this.canAfford(UnitType.FighterPlane);
    const bomberAffordable = this.canAfford(UnitType.BomberPlane);
    const airWarshipAffordable = this.canAfford(UnitType.AirWarship);
    const fighterCost = this.getCost(UnitType.FighterPlane);
    const bomberCost = this.getCost(UnitType.BomberPlane);
    const airWarshipCost = this.getCost(UnitType.AirWarship);

    return html`
      <div
        class="fixed inset-0 z-[2000] flex items-center justify-center pointer-events-none"
      >
        <div
          class="pointer-events-auto bg-gray-900/95 border border-gray-600 rounded-xl p-4 shadow-2xl backdrop-blur-sm w-96"
        >
          <div class="flex items-center justify-between mb-4">
            <h3 class="text-white font-bold text-lg">${this.selectedAirport?.type() === UnitType.AircraftCarrier ? "Aircraft Carrier" : "Airport"}</h3>
            <button
              class="text-gray-400 hover:text-white text-2xl leading-none px-2"
              @pointerdown=${() => this.suppressClick()}
              @click=${() => this.close()}
            >
              ✕
            </button>
          </div>

          <div class="grid grid-cols-3 gap-3">
            <div
              class="flex flex-col items-center gap-2 p-3 rounded-lg border cursor-pointer transition-all
                ${fighterAffordable
                  ? "border-gray-500 hover:border-blue-400 hover:bg-gray-800/60 bg-gray-800/40"
                  : "border-gray-700 bg-gray-800/20 opacity-50 cursor-not-allowed"}"
              @pointerdown=${() => this.suppressClick()}
              @click=${() =>
                fighterAffordable && this.buildPlane(UnitType.FighterPlane)}
            >
              <img
                src=${fighterPlaneImg}
                alt="Fighter Plane"
                class="w-14 h-14 object-contain"
                style="image-rendering: pixelated;"
              />
              <span class="text-white text-xs font-semibold text-center">Fighter Plane</span>
              <span class="text-xs font-bold ${fighterAffordable ? "text-yellow-300" : "text-red-400"}">
                ${renderNumber(fighterCost)} gold
              </span>
            </div>

            <div
              class="flex flex-col items-center gap-2 p-3 rounded-lg border cursor-pointer transition-all
                ${bomberAffordable
                  ? "border-gray-500 hover:border-blue-400 hover:bg-gray-800/60 bg-gray-800/40"
                  : "border-gray-700 bg-gray-800/20 opacity-50 cursor-not-allowed"}"
              @pointerdown=${() => this.suppressClick()}
              @click=${() =>
                bomberAffordable && this.buildPlane(UnitType.BomberPlane)}
            >
              <img
                src=${bomberPlaneImg}
                alt="Bomber Plane"
                class="w-14 h-14 object-contain"
                style="image-rendering: pixelated;"
              />
              <span class="text-white text-xs font-semibold text-center">Bomber Plane</span>
              <span class="text-xs font-bold ${bomberAffordable ? "text-yellow-300" : "text-red-400"}">
                ${renderNumber(bomberCost)} gold
              </span>
            </div>

            <div
              class="flex flex-col items-center gap-2 p-3 rounded-lg border cursor-pointer transition-all
                ${airWarshipAffordable
                  ? "border-gray-500 hover:border-blue-400 hover:bg-gray-800/60 bg-gray-800/40"
                  : "border-gray-700 bg-gray-800/20 opacity-50 cursor-not-allowed"}"
              @pointerdown=${() => this.suppressClick()}
              @click=${() =>
                airWarshipAffordable && this.buildPlane(UnitType.AirWarship)}
            >
              <img
                src=${airWarshipImg}
                alt="Air Warship"
                class="w-14 h-14 object-contain"
                style="image-rendering: pixelated;"
              />
              <span class="text-white text-xs font-semibold text-center">Air Warship</span>
              <span class="text-xs font-bold ${airWarshipAffordable ? "text-yellow-300" : "text-red-400"}">
                ${renderNumber(airWarshipCost)} gold
              </span>
            </div>
          </div>

        </div>
      </div>
    `;
  }
}
