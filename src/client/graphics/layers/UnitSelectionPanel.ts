import { LitElement, html } from "lit";
import { customElement, state } from "lit/decorators.js";
import { EventBus } from "../../../core/EventBus";
import { UnitType } from "../../../core/game/Game";
import { GameView, UnitView } from "../../../core/game/GameView";
import { getStoredCount } from "../../../core/execution/CarrierStorage";
import { UnitSelectionEvent } from "../../InputHandler";
import {
  LandPlaneIntentEvent,
  MoveAirWarshipIntentEvent,
  MovePlaneIntentEvent,
  MoveWarshipIntentEvent,
  MoveTankIntentEvent,
  StoreCarrierIntentEvent,
  ReleasePlanesIntentEvent,
} from "../../Transport";
import { UIState } from "../UIState";
import { Layer } from "./Layer";

import warshipImg from "../../../../resources/images/BattleshipIconWhite.svg";
import fighterPlaneImg from "../../../../resources/images/FighterPlaneUnit.png";
import bomberPlaneImg from "../../../../resources/images/BomberPlaneUnit.png";
import airWarshipImg from "../../../../resources/images/AirWarshipIconWhite.png";
import lightTankImg from "../../../../resources/images/LightTankOption.png";
import heavyTankImg from "../../../../resources/images/HeavyTankOption.png";
import carrierImg from "../../../../resources/images/AircraftCarrierIconWhite.png";

@customElement("unit-selection-panel")
export class UnitSelectionPanel extends LitElement implements Layer {
  public game!: GameView;
  public eventBus!: EventBus;
  public uiState: UIState | null = null;

  @state() private selectedUnit: UnitView | null = null;

  createRenderRoot() {
    return this;
  }

  init() {
    this.eventBus.on(UnitSelectionEvent, (e) => this.onUnitSelection(e));
  }

  private onUnitSelection(event: UnitSelectionEvent) {
    if (event.isSelected && event.unit) {
      this.selectedUnit = event.unit;
    } else {
      this.selectedUnit = null;
    }
    this.requestUpdate();
  }

  tick() {
    if (this.selectedUnit && !this.selectedUnit.isActive()) {
      this.selectedUnit = null;
    }
    if (this.selectedUnit) {
      this.requestUpdate();
    }
  }

  private close() {
    if (this.selectedUnit) {
      this.eventBus.emit(new UnitSelectionEvent(this.selectedUnit, false));
    }
    this.selectedUnit = null;
    this.requestUpdate();
  }

  private getUnitImage(): string {
    if (!this.selectedUnit) return warshipImg;
    switch (this.selectedUnit.type()) {
      case UnitType.FighterPlane:
        return fighterPlaneImg;
      case UnitType.BomberPlane:
        return bomberPlaneImg;
      case UnitType.AirWarship:
        return airWarshipImg;
      case UnitType.LightTank:
        return lightTankImg;
      case UnitType.HeavyTank:
        return heavyTankImg;
      case UnitType.AircraftCarrier:
        return carrierImg;
      default:
        return warshipImg;
    }
  }

  private getUnitLabel(): string {
    if (!this.selectedUnit) return "Unit";
    switch (this.selectedUnit.type()) {
      case UnitType.FighterPlane:
        return "Transport Plane";
      case UnitType.BomberPlane:
        return "Bomber Plane";
      case UnitType.Warship:
        return "Warship";
      case UnitType.AirWarship:
        return "Air Warship";
      case UnitType.LightTank:
        return "Light Tank";
      case UnitType.HeavyTank:
        return "Heavy Tank";
      case UnitType.AircraftCarrier:
        return "Aircraft Carrier";
      default:
        return "Unit";
    }
  }

  private getHealthPercent(): number {
    if (!this.selectedUnit) return 100;
    const maxHealth = this.game?.config().unitInfo(this.selectedUnit.type())?.maxHealth;
    if (!maxHealth) return 100;
    return Math.max(0, Math.min(100, (this.selectedUnit.health() / maxHealth) * 100));
  }

  private onWander() {
    if (!this.selectedUnit) return;
    const tile = this.selectedUnit.tile();
    const type = this.selectedUnit.type();
    if (type === UnitType.BomberPlane) {
      this.eventBus.emit(new MovePlaneIntentEvent(this.selectedUnit.id(), tile, true));
    } else if (type === UnitType.Warship) {
      this.eventBus.emit(new MoveWarshipIntentEvent(this.selectedUnit.id(), tile, true));
    } else if (type === UnitType.AirWarship) {
      this.eventBus.emit(new MoveAirWarshipIntentEvent(this.selectedUnit.id(), tile, true));
    }
    this.close();
  }

  private onSendToCarrier() {
    if (!this.selectedUnit || !this.game) return;
    const myPlayer = this.game.myPlayer();
    if (!myPlayer) return;
    const type = this.selectedUnit.type();
    const carriers = this.game
      .units(UnitType.AircraftCarrier)
      .filter((u) => u.isActive() && u.owner() === myPlayer);
    if (carriers.length === 0) {
      if (type === UnitType.BomberPlane) {
        this.eventBus.emit(
          new MovePlaneIntentEvent(this.selectedUnit.id(), this.selectedUnit.tile(), true),
        );
      } else if (type === UnitType.AirWarship) {
        this.eventBus.emit(
          new MoveAirWarshipIntentEvent(this.selectedUnit.id(), this.selectedUnit.tile(), true),
        );
      }
      this.close();
      return;
    }
    const unitTile = this.selectedUnit.tile();
    const nearestCarrier = carriers.sort(
      (a, b) =>
        this.game.manhattanDist(a.tile(), unitTile) -
        this.game.manhattanDist(b.tile(), unitTile),
    )[0];
    if (type === UnitType.AirWarship) {
      this.eventBus.emit(
        new MoveAirWarshipIntentEvent(this.selectedUnit.id(), nearestCarrier.tile()),
      );
    } else {
      this.eventBus.emit(
        new MovePlaneIntentEvent(this.selectedUnit.id(), nearestCarrier.tile()),
      );
    }
    this.close();
  }

  private onLand() {
    if (!this.selectedUnit) return;
    this.eventBus.emit(new LandPlaneIntentEvent(this.selectedUnit.id()));
    this.close();
  }

  private onStopTank() {
    if (!this.selectedUnit) return;
    this.eventBus.emit(
      new MoveTankIntentEvent(this.selectedUnit.id(), this.selectedUnit.tile()),
    );
    this.close();
  }

  private suppressClick() {
    if (this.uiState) this.uiState.suppressNextClick = true;
  }

  private onStoreFromCarrier() {
    if (!this.selectedUnit) return;
    this.eventBus.emit(new StoreCarrierIntentEvent(this.selectedUnit.id()));
  }

  private onReleaseFromCarrier() {
    if (!this.selectedUnit) return;
    this.eventBus.emit(new ReleasePlanesIntentEvent(this.selectedUnit.id()));
  }

  render() {
    if (!this.selectedUnit || !this.game) {
      return html``;
    }

    const healthPercent = this.getHealthPercent();
    const healthColor =
      healthPercent > 60
        ? "bg-green-500"
        : healthPercent > 30
          ? "bg-yellow-500"
          : "bg-red-500";

    const isFighterPlane = this.selectedUnit.type() === UnitType.FighterPlane;
    const isBomber = this.selectedUnit.type() === UnitType.BomberPlane;
    const isAirWarship = this.selectedUnit.type() === UnitType.AirWarship;
    const isWarship = this.selectedUnit.type() === UnitType.Warship;
    const isTank =
      this.selectedUnit.type() === UnitType.LightTank ||
      this.selectedUnit.type() === UnitType.HeavyTank;
    const isCarrier = this.selectedUnit.type() === UnitType.AircraftCarrier;

    const storedCount = isCarrier ? getStoredCount(this.selectedUnit.id()) : 0;
    const hasStored = storedCount > 0;

    return html`
      <div
        class="fixed right-4 top-1/2 -translate-y-1/2 z-[1500] pointer-events-none"
      >
        <div
          class="bg-gray-900/95 border border-gray-600 rounded-xl p-4 shadow-2xl backdrop-blur-sm w-52 pointer-events-auto"
        >
          <div class="flex items-center justify-between mb-3">
            <span class="text-white font-bold text-sm">${this.getUnitLabel()}</span>
            <button
              class="text-gray-400 hover:text-white text-lg leading-none"
              @pointerdown=${() => this.suppressClick()}
              @click=${() => this.close()}
            >
              ✕
            </button>
          </div>

          <div class="flex justify-center mb-3">
            <img
              src=${this.getUnitImage()}
              alt=${this.getUnitLabel()}
              class="w-16 h-16 object-contain"
              style="image-rendering: pixelated; filter: drop-shadow(0 0 4px rgba(100,180,255,0.6));"
            />
          </div>

          <div class="mb-4">
            <div class="flex justify-between text-xs text-gray-400 mb-1">
              <span>Health</span>
              <span>${Math.round(healthPercent)}%</span>
            </div>
            <div class="w-full bg-gray-700 rounded-full h-2">
              <div
                class="${healthColor} h-2 rounded-full transition-all"
                style="width: ${healthPercent}%"
              ></div>
            </div>
          </div>

          <div class="text-xs text-gray-400 text-center mb-3">
            ${isCarrier
              ? "Click ocean to move. Right-click for airport."
              : isFighterPlane
                ? "Click map to fly to a location, then create a colony."
                : isBomber
                  ? "Click map to send to bombing area."
                  : isAirWarship
                    ? "Click map to send to area."
                    : isWarship
                      ? "Click ocean to move. Use button to wander."
                      : isTank
                        ? "Click map to move. Attacks enemies on contact."
                        : ""}
          </div>

          ${isCarrier
            ? html`
                <div class="flex flex-col gap-2">
                  <button
                    class="w-full bg-blue-700 hover:bg-blue-600 text-white text-sm font-semibold py-2 px-3 rounded-lg transition-colors"
                    @pointerdown=${() => this.suppressClick()}
                    @click=${() => this.onStoreFromCarrier()}
                  >
                    Store Plane
                  </button>
                  <button
                    class="w-full text-white text-sm font-semibold py-2 px-3 rounded-lg transition-colors
                      ${storedCount > 0
                        ? "bg-green-700 hover:bg-green-600"
                        : "bg-gray-700 opacity-50 cursor-not-allowed"}"
                    @pointerdown=${() => this.suppressClick()}
                    @click=${() => this.onReleaseFromCarrier()}
                  >
                    Release Plane ${storedCount > 0 ? html`<span class="text-yellow-300">(${storedCount})</span>` : ""}
                  </button>
                </div>
              `
            : isFighterPlane
              ? html`
                  <button
                    class="w-full bg-teal-700 hover:bg-teal-600 text-white text-sm font-semibold py-2 px-3 rounded-lg transition-colors"
                    @pointerdown=${() => this.suppressClick()}
                    @click=${() => this.onLand()}
                  >
                    Create Colony
                  </button>
                `
              : isBomber
                ? html`
                    <button
                      class="w-full bg-blue-700 hover:bg-blue-600 text-white text-sm font-semibold py-2 px-3 rounded-lg transition-colors"
                      @pointerdown=${() => this.suppressClick()}
                      @click=${() => this.onWander()}
                    >
                      Wander
                    </button>
                  `
                : isAirWarship
                  ? html`
                      <button
                        class="w-full bg-blue-700 hover:bg-blue-600 text-white text-sm font-semibold py-2 px-3 rounded-lg transition-colors"
                        @pointerdown=${() => this.suppressClick()}
                        @click=${() => this.onWander()}
                      >
                        Wander
                      </button>
                    `
                  : isWarship
                    ? html`
                        <button
                          class="w-full bg-blue-700 hover:bg-blue-600 text-white text-sm font-semibold py-2 px-3 rounded-lg transition-colors"
                          @pointerdown=${() => this.suppressClick()}
                          @click=${() => this.onWander()}
                        >
                          Wander
                        </button>
                      `
                    : isTank
                      ? html`
                        <button
                          class="w-full bg-red-700 hover:bg-red-600 text-white text-sm font-semibold py-2 px-3 rounded-lg transition-colors"
                          @pointerdown=${() => this.suppressClick()}
                          @click=${() => this.onStopTank()}
                        >
                          Stop
                        </button>
                      `
                      : html``}
        </div>
      </div>
    `;
  }
}
