import { LitElement, css, html } from "lit";
import { customElement, state } from "lit/decorators.js";
import warshipIcon from "../../../../resources/images/BattleshipIconWhite.svg";
import cityIcon from "../../../../resources/images/CityIconWhite.svg";
import factoryIcon from "../../../../resources/images/FactoryIconWhite.svg";
import goldCoinIcon from "../../../../resources/images/GoldCoinIcon.svg";
import mirvIcon from "../../../../resources/images/MIRVIcon.svg";
import missileSiloIcon from "../../../../resources/images/MissileSiloIconWhite.svg";
import hydrogenBombIcon from "../../../../resources/images/MushroomCloudIconWhite.svg";
import atomBombIcon from "../../../../resources/images/NukeIconWhite.svg";
import portIcon from "../../../../resources/images/PortIcon.svg";
import samlauncherIcon from "../../../../resources/images/SamLauncherIconWhite.svg";
import shieldIcon from "../../../../resources/images/ShieldIconWhite.svg";
import airportIcon from "../../../../resources/images/AirportIconWhite.png";
import bombDefenseIcon from "../../../../resources/images/BombDefenseIconWhite.png";
import vehicleFactoryIcon from "../../../../resources/images/VehicleFactoryUnit.png";
import aircraftCarrierIcon from "../../../../resources/images/AircraftCarrierIconWhite.png";
import doomsdayBunkerIcon from "../../../../resources/images/DoomsdayBunkerIcon.svg";
import doomsdayBombIcon from "../../../../resources/images/DoomsdayBombIcon.svg";
import templeIcon from "../../../../resources/images/TempleIcon.png";
import { translateText } from "../../../client/Utils";
import { EventBus } from "../../../core/EventBus";
import {
  BuildableUnit,
  Gold,
  PlayerActions,
  UnitType,
} from "../../../core/game/Game";
import { TileRef } from "../../../core/game/GameMap";
import { GameView } from "../../../core/game/GameView";
import {
  CloseViewEvent,
  MouseDownEvent,
  ShowBuildMenuEvent,
  ShowEmojiMenuEvent,
} from "../../InputHandler";
import {
  BuildUnitIntentEvent,
  SendUpgradeStructureIntentEvent,
} from "../../Transport";
import { renderNumber } from "../../Utils";
import { TransformHandler } from "../TransformHandler";
import { Layer } from "./Layer";

export type BuildItemDisplay = {
  unitType: UnitType;
  icon: string;
  description?: string;
  key?: string;
  countable?: boolean;
};

export const buildTable: BuildItemDisplay[][] = [
  [
    {
      unitType: UnitType.AtomBomb,
      icon: atomBombIcon,
      description: "build_menu.desc.atom_bomb",
      key: "unit_type.atom_bomb",
      countable: false,
    },
    {
      unitType: UnitType.MIRV,
      icon: mirvIcon,
      description: "build_menu.desc.mirv",
      key: "unit_type.mirv",
      countable: false,
    },
    {
      unitType: UnitType.HydrogenBomb,
      icon: hydrogenBombIcon,
      description: "build_menu.desc.hydrogen_bomb",
      key: "unit_type.hydrogen_bomb",
      countable: false,
    },
    {
      unitType: UnitType.Warship,
      icon: warshipIcon,
      description: "build_menu.desc.warship",
      key: "unit_type.warship",
      countable: true,
    },
    {
      unitType: UnitType.Temple,
      icon: templeIcon,
      description: "build_menu.desc.temple",
      key: "unit_type.temple",
      countable: true,
    },
    {
      unitType: UnitType.Port,
      icon: portIcon,
      description: "build_menu.desc.port",
      key: "unit_type.port",
      countable: true,
    },
    {
      unitType: UnitType.MissileSilo,
      icon: missileSiloIcon,
      description: "build_menu.desc.missile_silo",
      key: "unit_type.missile_silo",
      countable: true,
    },
    // needs new icon
    {
      unitType: UnitType.SAMLauncher,
      icon: samlauncherIcon,
      description: "build_menu.desc.sam_launcher",
      key: "unit_type.sam_launcher",
      countable: true,
    },
    {
      unitType: UnitType.DefensePost,
      icon: shieldIcon,
      description: "build_menu.desc.defense_post",
      key: "unit_type.defense_post",
      countable: true,
    },
    {
      unitType: UnitType.City,
      icon: cityIcon,
      description: "build_menu.desc.city",
      key: "unit_type.city",
      countable: true,
    },
    {
      unitType: UnitType.Factory,
      icon: factoryIcon,
      description: "build_menu.desc.factory",
      key: "unit_type.factory",
      countable: true,
    },
  ],
  [
    {
      unitType: UnitType.Airport,
      icon: airportIcon,
      description: "build_menu.desc.airport",
      key: "unit_type.airport",
      countable: true,
    },
    {
      unitType: UnitType.BombDefense,
      icon: bombDefenseIcon,
      description: "build_menu.desc.bomb_defense",
      key: "unit_type.bomb_defense",
      countable: true,
    },
  ],
  [
    {
      unitType: UnitType.VehicleFactory,
      icon: vehicleFactoryIcon,
      description: "build_menu.desc.vehicle_factory",
      key: "unit_type.vehicle_factory",
      countable: true,
    },
    {
      unitType: UnitType.AircraftCarrier,
      icon: aircraftCarrierIcon,
      description: "build_menu.desc.aircraft_carrier",
      key: "unit_type.aircraft_carrier",
      countable: true,
    },
  ],
  [
    {
      unitType: UnitType.DoomsdayBunker,
      icon: doomsdayBunkerIcon,
      description: "build_menu.desc.doomsday_bunker",
      key: "unit_type.doomsday_bunker",
      countable: false,
    },
    {
      unitType: UnitType.DoomsdayBomb,
      icon: doomsdayBombIcon,
      description: "build_menu.desc.doomsday_bomb",
      key: "unit_type.doomsday_bomb",
      countable: false,
    },
  ],
];

export const flattenedBuildTable = buildTable.flat();

@customElement("build-menu")
export class BuildMenu extends LitElement implements Layer {
  public game: GameView;
  public eventBus: EventBus;
  private clickedTile: TileRef;
  public playerActions: PlayerActions | null;
  @state() private filteredBuildTable: BuildItemDisplay[][] = buildTable;
  public transformHandler: TransformHandler;

  private lastUpgradeTime = 0;
  @state() private limitMessage = "";
  private limitMessageTimeout: ReturnType<typeof setTimeout> | null = null;

  init() {
    this.eventBus.on(ShowBuildMenuEvent, (e) => {
      if (!this.game.myPlayer()?.isAlive()) {
        return;
      }
      if (!this._hidden) {
        // Players sometimes hold control while building a unit,
        // so if the menu is already open, ignore the event.
        return;
      }
      const clickedCell = this.transformHandler.screenToWorldCoordinates(
        e.x,
        e.y,
      );
      if (clickedCell === null) {
        return;
      }
      if (!this.game.isValidCoord(clickedCell.x, clickedCell.y)) {
        return;
      }
      const tile = this.game.ref(clickedCell.x, clickedCell.y);
      this.showMenu(tile);
    });
    this.eventBus.on(CloseViewEvent, () => this.hideMenu());
    this.eventBus.on(ShowEmojiMenuEvent, () => this.hideMenu());
    this.eventBus.on(MouseDownEvent, () => this.hideMenu());
  }

  tick() {
    if (!this._hidden) {
      this.refresh();
    }
  }

  static styles = css`
    :host {
      display: block;
    }
    .bunker-limit-message {
      position: fixed;
      top: 25%;
      left: 50%;
      transform: translateX(-50%);
      z-index: 600;
      background-color: rgba(180, 20, 20, 0.92);
      color: white;
      font-size: 26px;
      font-weight: bold;
      letter-spacing: 2px;
      padding: 18px 44px;
      border-radius: 12px;
      text-align: center;
      pointer-events: none;
      box-shadow: 0 0 24px rgba(0, 0, 0, 0.7);
    }
    .build-menu {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      z-index: 500;
      background-color: #1e1e1e;
      padding: 15px;
      box-shadow: 0 0 20px rgba(0, 0, 0, 0.5);
      border-radius: 10px;
      display: flex;
      flex-direction: column;
      align-items: center;
      max-width: 95vw;
      max-height: 95vh;
      overflow-y: auto;
    }
    .build-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      width: 100%;
      margin-bottom: 10px;
      padding-bottom: 8px;
      border-bottom: 1px solid #444;
    }
    .build-header-title {
      color: white;
      font-size: 16px;
      font-weight: bold;
    }
    .build-gold-display {
      display: flex;
      align-items: center;
      gap: 5px;
      background: #2c2c2c;
      border: 1px solid #555;
      border-radius: 8px;
      padding: 4px 10px;
      color: #ffd700;
      font-weight: bold;
      font-size: 15px;
    }
    .build-description {
      font-size: 0.6rem;
    }
    .build-row {
      display: flex;
      justify-content: center;
      flex-wrap: wrap;
      width: 100%;
    }
    .build-button {
      position: relative;
      width: 120px;
      height: 140px;
      border: 2px solid #444;
      background-color: #2c2c2c;
      color: white;
      border-radius: 12px;
      cursor: pointer;
      transition: all 0.3s ease;
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: center;
      margin: 8px;
      padding: 10px;
      gap: 5px;
    }
    .build-button:not(:disabled):hover {
      background-color: #3a3a3a;
      transform: scale(1.05);
      border-color: #666;
    }
    .build-button:not(:disabled):active {
      background-color: #4a4a4a;
      transform: scale(0.95);
    }
    .build-button:disabled {
      background-color: #1a1a1a;
      border-color: #333;
      cursor: not-allowed;
      opacity: 0.65;
    }
    .build-button:disabled img {
      opacity: 0.5;
    }
    .build-button:disabled .build-cost {
      color: #aaaaaa;
    }
    .build-button.not-affordable {
      background-color: #2a1212;
      border-color: #551111;
      cursor: not-allowed;
      opacity: 0.75;
    }
    .build-button.not-affordable img {
      opacity: 0.5;
    }
    .build-button.not-affordable .build-cost {
      color: #ff4444;
      font-weight: bold;
    }
    .build-need-cost {
      font-size: 11px;
      color: #ff6666;
      font-weight: bold;
      display: flex;
      align-items: center;
      gap: 2px;
      background: rgba(200, 0, 0, 0.2);
      border-radius: 4px;
      padding: 1px 5px;
    }
    .build-button.cooldown {
      background-color: #2a1a1a;
      border-color: #ff8800;
    }
    .build-button.cooldown img {
      opacity: 0.6;
    }
    .build-button.cooldown .build-cost {
      color: #ff8800;
    }
    .build-icon {
      font-size: 40px;
      margin-bottom: 5px;
    }
    .build-name {
      font-size: 14px;
      font-weight: bold;
      margin-bottom: 5px;
      text-align: center;
    }
    .build-cost {
      font-size: 14px;
    }
    .hidden {
      display: none !important;
    }
    .build-count-chip {
      position: absolute;
      top: -10px;
      right: -10px;
      background-color: #2c2c2c;
      color: white;
      padding: 2px 10px;
      border-radius: 10000px;
      transition: all 0.3s ease;
      font-size: 12px;
      display: flex;
      justify-content: center;
      align-content: center;
      border: 1px solid #444;
    }
    .build-button:not(:disabled):hover > .build-count-chip {
      background-color: #3a3a3a;
      border-color: #666;
    }
    .build-button:not(:disabled):active > .build-count-chip {
      background-color: #4a4a4a;
    }
    .build-button:disabled > .build-count-chip {
      background-color: #1a1a1a;
      border-color: #333;
      cursor: not-allowed;
    }
    .build-count {
      font-weight: bold;
      font-size: 14px;
    }

    @media (max-width: 768px) {
      .build-menu {
        padding: 10px;
        max-height: 80vh;
        width: 80vw;
      }
      .build-button {
        width: 140px;
        height: 120px;
        margin: 4px;
        padding: 6px;
        gap: 5px;
      }
      .build-icon {
        font-size: 28px;
      }
      .build-name {
        font-size: 12px;
        margin-bottom: 3px;
      }
      .build-cost {
        font-size: 11px;
      }
      .build-count {
        font-weight: bold;
        font-size: 10px;
      }
      .build-count-chip {
        padding: 1px 5px;
      }
    }

    @media (max-width: 480px) {
      .build-menu {
        padding: 8px;
        max-height: 70vh;
      }
      .build-button {
        width: calc(50% - 6px);
        height: 100px;
        margin: 3px;
        padding: 4px;
        border-width: 1px;
      }
      .build-icon {
        font-size: 24px;
      }
      .build-name {
        font-size: 10px;
        margin-bottom: 2px;
      }
      .build-cost {
        font-size: 9px;
      }
      .build-count {
        font-weight: bold;
        font-size: 8px;
      }
      .build-count-chip {
        padding: 0 3px;
      }
      .build-button img {
        width: 24px;
        height: 24px;
      }
      .build-cost img {
        width: 10px;
        height: 10px;
      }
    }
  `;

  @state()
  private _hidden = true;

  public canBuildOrUpgrade(item: BuildItemDisplay): boolean {
    if (this.game?.myPlayer() === null || this.playerActions === null) {
      return false;
    }
    const buildableUnits = this.playerActions?.buildableUnits ?? [];
    const unit = buildableUnits.filter((u) => u.type === item.unitType);
    if (unit.length === 0) {
      return false;
    }
    const canBuild = unit[0].canBuild !== false;
    const canUpgrade = unit[0].canUpgrade !== false;
    const { cost } = unit[0];
    const playerGold = this.game?.myPlayer()?.gold() ?? 0n;

    // If it's an upgrade, check cooldown
    if (canUpgrade && this.isOnCooldown()) {
      return false;
    }

    // Check affordability for both build and upgrade
    if (cost > 0n && playerGold < cost) {
      return false;
    }

    return canBuild || canUpgrade;
  }

  public cost(item: BuildItemDisplay): Gold {
    for (const bu of this.playerActions?.buildableUnits ?? []) {
      if (bu.type === item.unitType) {
        return bu.cost;
      }
    }
    return 0n;
  }

  public count(item: BuildItemDisplay): string {
    const player = this.game?.myPlayer();
    if (!player) {
      return "?";
    }

    return player.totalUnitLevels(item.unitType).toString();
  }

  public sendBuildOrUpgrade(buildableUnit: BuildableUnit, tile: TileRef): void {
    if (
      buildableUnit.type === UnitType.DoomsdayBunker &&
      (this.game?.myPlayer()?.totalUnitLevels(UnitType.DoomsdayBunker) ?? 0) >
        0
    ) {
      this.hideMenu();
      this.showLimitMessage("ONLY ONE AT A TIME");
      return;
    }

    if (buildableUnit.canUpgrade !== false) {
      this.lastUpgradeTime = Date.now();
      this.eventBus.emit(
        new SendUpgradeStructureIntentEvent(
          buildableUnit.canUpgrade,
          buildableUnit.type,
        ),
      );
    } else if (buildableUnit.canBuild) {
      this.eventBus.emit(new BuildUnitIntentEvent(buildableUnit.type, tile));
    }
    this.hideMenu();
  }

  private showLimitMessage(msg: string): void {
    this.limitMessage = msg;
    if (this.limitMessageTimeout !== null) {
      clearTimeout(this.limitMessageTimeout);
    }
    this.limitMessageTimeout = setTimeout(() => {
      this.limitMessage = "";
      this.limitMessageTimeout = null;
    }, 5000);
  }

  public isOnCooldown(): boolean {
    const cooldownTicks = this.game.config().upgradeCooldownTicks();
    const cooldownMs = cooldownTicks * 100; // 100ms per tick
    return Date.now() - this.lastUpgradeTime < cooldownMs;
  }

  public getRemainingCooldownMs(): number {
    const cooldownTicks = this.game.config().upgradeCooldownTicks();
    const cooldownMs = cooldownTicks * 100; // 100ms per tick
    const elapsed = Date.now() - this.lastUpgradeTime;
    return Math.max(0, cooldownMs - elapsed);
  }

  render() {
    const playerGold = this.game?.myPlayer()?.gold() ?? 0n;
    return html`
      ${this.limitMessage
        ? html`<div class="bunker-limit-message">${this.limitMessage}</div>`
        : ""}
      <div
        class="build-menu ${this._hidden ? "hidden" : ""}"
        @contextmenu=${(e: MouseEvent) => e.preventDefault()}
      >
        <div class="build-header">
          <span class="build-header-title">${translateText("build_menu.title") || "Build"}</span>
          <div class="build-gold-display" translate="no">
            <img src=${goldCoinIcon} alt="gold" width="16" height="16" style="vertical-align:middle;" />
            ${renderNumber(playerGold)}
          </div>
        </div>
        ${this.filteredBuildTable.map(
          (row) => html`
            <div class="build-row">
              ${row.map((item) => {
                const buildableUnit = this.playerActions?.buildableUnits.find(
                  (bu) => bu.type === item.unitType,
                );
                if (buildableUnit === undefined) {
                  return html``;
                }
                const canBuild = buildableUnit.canBuild !== false;
                const canUpgrade = buildableUnit.canUpgrade !== false;
                const isOnCooldown = canUpgrade && this.isOnCooldown();
                const enabled = (canBuild || canUpgrade) && !isOnCooldown;
                const itemCost = this.cost(item);
                const canAfford = playerGold >= itemCost;
                const notAffordable = (canBuild || canUpgrade) && !isOnCooldown && !canAfford && itemCost > 0n;

                let titleText = "";
                if (!enabled) {
                  if (isOnCooldown) {
                    const remainingMs = this.getRemainingCooldownMs();
                    const remainingSeconds = (remainingMs / 1000).toFixed(1);
                    titleText = `Cooldown: ${remainingSeconds}s remaining`;
                  } else if (notAffordable) {
                    titleText = translateText("build_menu.not_enough_money");
                  } else {
                    titleText = "No valid location";
                  }
                }

                return html`
                  <button
                    class="build-button ${isOnCooldown ? "cooldown" : notAffordable ? "not-affordable" : ""}"
                    @click=${() =>
                      this.sendBuildOrUpgrade(buildableUnit, this.clickedTile)}
                    ?disabled=${!enabled || notAffordable}
                    title=${titleText}
                  >
                    <img
                      src=${item.icon}
                      alt="${item.unitType}"
                      width="40"
                      height="40"
                    />
                    ${(!enabled || notAffordable) && itemCost > 0n
                      ? html`<span class="build-need-cost">
                          <img
                            src=${goldCoinIcon}
                            alt="gold"
                            width="10"
                            height="10"
                            style="vertical-align:middle;"
                          />
                          ${renderNumber(itemCost)}
                        </span>`
                      : ""}
                    <span class="build-name"
                      >${item.key && translateText(item.key)}</span
                    >
                    <span class="build-description"
                      >${item.description &&
                      translateText(item.description)}</span
                    >
                    <span class="build-cost" translate="no">
                      ${renderNumber(
                        this.game && this.game.myPlayer() ? this.cost(item) : 0,
                      )}
                      <img
                        src=${goldCoinIcon}
                        alt="gold"
                        width="12"
                        height="12"
                        style="vertical-align: middle;"
                      />
                    </span>
                    ${item.countable
                      ? html`<div class="build-count-chip">
                          <span class="build-count">${this.count(item)}</span>
                        </div>`
                      : ""}
                  </button>
                `;
              })}
            </div>
          `,
        )}
      </div>
    `;
  }

  hideMenu() {
    this._hidden = true;
    this.requestUpdate();
  }

  showMenu(clickedTile: TileRef) {
    this.clickedTile = clickedTile;
    this._hidden = false;
    this.refresh();
  }

  private refresh() {
    this.game
      .myPlayer()
      ?.actions(this.clickedTile)
      .then((actions) => {
        this.playerActions = actions;
        this.requestUpdate();
      });

    // removed disabled buildings from the buildtable
    this.filteredBuildTable = this.getBuildableUnits();
  }

  private getBuildableUnits(): BuildItemDisplay[][] {
    const jesusActive = this.game?.jesusActive() ?? false;
    return buildTable.map((row) =>
      row.filter((item) => {
        if (item.unitType === UnitType.Temple && !jesusActive) return false;
        return !this.game?.config()?.isUnitDisabled(item.unitType);
      }),
    );
  }

  get isVisible() {
    return !this._hidden;
  }
}
