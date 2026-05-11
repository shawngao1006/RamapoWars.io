import { LitElement, html } from "lit";
import { customElement, state } from "lit/decorators.js";
import { EventBus } from "../../../core/EventBus";
import { UnitType } from "../../../core/game/Game";
import { GameView, UnitView } from "../../../core/game/GameView";
import { VehicleFactorySelectEvent } from "../../InputHandler";
import { BuildTankIntentEvent } from "../../Transport";
import { renderNumber } from "../../Utils";
import { Layer } from "./Layer";

import lightTankImg from "../../../../resources/images/LightTankOption.png";
import heavyTankImg from "../../../../resources/images/HeavyTankOption.png";

@customElement("vehicle-factory-ui")
export class VehicleFactoryUI extends LitElement implements Layer {
  public game!: GameView;
  public eventBus!: EventBus;

  @state() private selectedFactory: UnitView | null = null;
  @state() private visible = false;

  createRenderRoot() {
    return this;
  }

  init() {
    this.eventBus.on(VehicleFactorySelectEvent, (e) => this.onFactorySelect(e));
  }

  private onFactorySelect(event: VehicleFactorySelectEvent) {
    if (event.unitId === null) {
      this.selectedFactory = null;
      this.visible = false;
      this.requestUpdate();
      return;
    }
    const unit = this.game.unit(event.unitId);
    if (unit && unit.type() === UnitType.VehicleFactory && unit.isActive()) {
      this.selectedFactory = unit;
      this.visible = true;
    } else {
      this.selectedFactory = null;
      this.visible = false;
    }
    this.requestUpdate();
  }

  tick() {
    if (this.selectedFactory && !this.selectedFactory.isActive()) {
      this.selectedFactory = null;
      this.visible = false;
      this.requestUpdate();
    }
  }

  private close() {
    this.visible = false;
    this.selectedFactory = null;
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

  private buildTank(tankType: UnitType.LightTank | UnitType.HeavyTank) {
    if (!this.selectedFactory) return;
    if (!this.canAfford(tankType)) return;
    const typeStr = tankType === UnitType.LightTank ? "Light Tank" : "Heavy Tank";
    this.eventBus.emit(
      new BuildTankIntentEvent(this.selectedFactory.id(), typeStr),
    );
    this.close();
  }

  render() {
    if (!this.visible || !this.selectedFactory || !this.game) {
      return html``;
    }

    const lightAffordable = this.canAfford(UnitType.LightTank);
    const heavyAffordable = this.canAfford(UnitType.HeavyTank);
    const lightCost = this.getCost(UnitType.LightTank);
    const heavyCost = this.getCost(UnitType.HeavyTank);

    return html`
      <div
        class="fixed inset-0 z-[2000] flex items-center justify-center pointer-events-none"
      >
        <div
          class="pointer-events-auto bg-gray-900/95 border border-gray-600 rounded-xl p-4 shadow-2xl backdrop-blur-sm w-80"
        >
          <div class="flex items-center justify-between mb-4">
            <h3 class="text-white font-bold text-lg">Vehicle Factory</h3>
            <button
              class="text-gray-400 hover:text-white text-2xl leading-none px-2"
              @click=${() => this.close()}
            >
              ✕
            </button>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div
              class="flex flex-col items-center gap-2 p-3 rounded-lg border cursor-pointer transition-all
                ${lightAffordable
                  ? "border-gray-500 hover:border-green-400 hover:bg-gray-800/60 bg-gray-800/40"
                  : "border-gray-700 bg-gray-800/20 opacity-50 cursor-not-allowed"}"
              @click=${() => lightAffordable && this.buildTank(UnitType.LightTank)}
            >
              <img
                src=${lightTankImg}
                alt="Light Tank"
                class="w-20 h-12 object-contain"
                style="image-rendering: pixelated;"
              />
              <span class="text-white text-xs font-semibold text-center">Light Tank</span>
              <span class="text-gray-300 text-xs text-center">30k troops</span>
              <span class="text-xs font-bold ${lightAffordable ? "text-yellow-300" : "text-red-400"}">
                ${renderNumber(lightCost)} gold
              </span>
            </div>

            <div
              class="flex flex-col items-center gap-2 p-3 rounded-lg border cursor-pointer transition-all
                ${heavyAffordable
                  ? "border-gray-500 hover:border-green-400 hover:bg-gray-800/60 bg-gray-800/40"
                  : "border-gray-700 bg-gray-800/20 opacity-50 cursor-not-allowed"}"
              @click=${() => heavyAffordable && this.buildTank(UnitType.HeavyTank)}
            >
              <img
                src=${heavyTankImg}
                alt="Heavy Tank"
                class="w-20 h-14 object-contain"
                style="image-rendering: pixelated;"
              />
              <span class="text-white text-xs font-semibold text-center">Heavy Tank</span>
              <span class="text-gray-300 text-xs text-center">100k troops</span>
              <span class="text-xs font-bold ${heavyAffordable ? "text-yellow-300" : "text-red-400"}">
                ${renderNumber(heavyCost)} gold
              </span>
            </div>
          </div>

          <p class="text-gray-400 text-xs text-center mt-3">
            Select a tank and click map to deploy
          </p>
        </div>
      </div>
    `;
  }
}
