import { extend } from "colord";
import a11yPlugin from "colord/plugins/a11y";
import { OutlineFilter } from "pixi-filters";
import * as PIXI from "pixi.js";
import bitmapFont from "../../../../resources/fonts/round_6x6_modified.xml";
import { Theme } from "../../../core/configuration/Config";
import { EventBus } from "../../../core/EventBus";
import {
  BuildableUnit,
  Cell,
  PlayerActions,
  PlayerID,
  UnitType,
} from "../../../core/game/Game";
import { TileRef } from "../../../core/game/GameMap";
import { GameUpdateType } from "../../../core/game/GameUpdates";
import { GameView, UnitView } from "../../../core/game/GameView";
import {
  MouseMoveEvent,
  MouseUpEvent,
  ToggleStructureEvent as ToggleStructuresEvent,
} from "../../InputHandler";
import {
  BuildUnitIntentEvent,
  SendUpgradeStructureIntentEvent,
} from "../../Transport";
import {
  DOOMSDAY_COUNTDOWN_TICKS,
} from "../../../core/execution/DoomsdayBombExecution";
import { activeDoomsdayBombs } from "./DoomsdayTimer";
import { TransformHandler } from "../TransformHandler";
import { UIState } from "../UIState";
import { Layer } from "./Layer";
import {
  DOTS_ZOOM_THRESHOLD,
  ICON_SCALE_FACTOR_ZOOMED_IN,
  ICON_SCALE_FACTOR_ZOOMED_OUT,
  ICON_SIZE,
  LEVEL_SCALE_FACTOR,
  OFFSET_ZOOM_Y,
  SpriteFactory,
  STRUCTURE_SHAPES,
  ZOOM_THRESHOLD,
} from "./StructureDrawingUtils";

extend([a11yPlugin]);

class StructureRenderInfo {
  public isOnScreen = false;
  public healthBar: PIXI.Graphics | null = null;
  public lastHealth = -1;
  constructor(
    public unit: UnitView,
    public owner: PlayerID,
    public iconContainer: PIXI.Container,
    public levelContainer: PIXI.Container,
    public dotContainer: PIXI.Container,
    public level = 0,
    public underConstruction = true,
  ) {}
}

export class StructureIconsLayer implements Layer {
  private ghostUnit: {
    container: PIXI.Container;
    range: PIXI.Container | null;
    buildableUnit: BuildableUnit;
    hasLoaded: boolean;
    createdAt: number;
  } | null = null;
  private pixicanvas: HTMLCanvasElement;
  private iconsStage: PIXI.Container;
  private ghostStage: PIXI.Container;
  private levelsStage: PIXI.Container;
  private healthStage: PIXI.Container;
  private readonly rootStage: PIXI.Container = new PIXI.Container();
  public playerActions: PlayerActions | null = null;
  private dotsStage: PIXI.Container;
  private readonly theme: Theme;
  private renderer: PIXI.Renderer;
  private renders: StructureRenderInfo[] = [];
  private readonly seenUnits: Set<UnitView> = new Set();
  private readonly mousePos = { x: 0, y: 0 };
  private renderSprites = true;
  private liveRangeGraphic: PIXI.Graphics | null = null;
  private readonly doomsdayRingGraphic: PIXI.Graphics = new PIXI.Graphics();
  private hoveredRangeUnit: UnitView | null = null;
  private readonly factory: SpriteFactory;
  private readonly structures: Map<UnitType, { visible: boolean }> = new Map([
    [UnitType.City, { visible: true }],
    [UnitType.Factory, { visible: true }],
    [UnitType.DefensePost, { visible: true }],
    [UnitType.Port, { visible: true }],
    [UnitType.MissileSilo, { visible: true }],
    [UnitType.SAMLauncher, { visible: true }],
    [UnitType.Airport, { visible: true }],
    [UnitType.BombDefense, { visible: true }],
    [UnitType.VehicleFactory, { visible: true }],
    [UnitType.DoomsdayBunker, { visible: true }],
    [UnitType.DoomsdayBomb, { visible: true }],
  ]);
  private lastGhostQueryAt: number;
  potentialUpgrade: StructureRenderInfo | undefined;
  private lastUpgradeTime = 0;

  constructor(
    private readonly game: GameView,
    private readonly eventBus: EventBus,
    public uiState: UIState,
    private readonly transformHandler: TransformHandler,
  ) {
    this.theme = game.config().theme();
    this.factory = new SpriteFactory(
      this.theme,
      game,
      transformHandler,
      this.renderSprites,
    );
    this.factory.onTextureInvalidated = (unitType: UnitType) => {
      this.recreateSpritesForType(unitType);
    };
  }

  async setupRenderer() {
    try {
      await PIXI.Assets.load(bitmapFont);
    } catch (error) {
      console.error("Failed to load bitmap font:", error);
    }
    this.renderer = new PIXI.WebGLRenderer();
    this.pixicanvas = document.createElement("canvas");
    this.pixicanvas.width = window.innerWidth;
    this.pixicanvas.height = window.innerHeight;

    this.iconsStage = new PIXI.Container();
    this.iconsStage.position.set(0, 0);
    this.iconsStage.setSize(this.pixicanvas.width, this.pixicanvas.height);

    this.ghostStage = new PIXI.Container();
    this.ghostStage.position.set(0, 0);
    this.ghostStage.setSize(this.pixicanvas.width, this.pixicanvas.height);

    this.levelsStage = new PIXI.Container();
    this.levelsStage.position.set(0, 0);
    this.levelsStage.setSize(this.pixicanvas.width, this.pixicanvas.height);

    this.dotsStage = new PIXI.Container();
    this.dotsStage.position.set(0, 0);
    this.dotsStage.setSize(this.pixicanvas.width, this.pixicanvas.height);

    this.healthStage = new PIXI.Container();
    this.healthStage.position.set(0, 0);
    this.healthStage.setSize(this.pixicanvas.width, this.pixicanvas.height);

    this.rootStage.addChild(
      this.dotsStage,
      this.iconsStage,
      this.levelsStage,
      this.healthStage,
      this.ghostStage,
      this.doomsdayRingGraphic,
    );
    this.rootStage.position.set(0, 0);
    this.rootStage.setSize(this.pixicanvas.width, this.pixicanvas.height);

    await this.renderer.init({
      canvas: this.pixicanvas,
      resolution: 1,
      width: this.pixicanvas.width,
      height: this.pixicanvas.height,
      antialias: false,
      clearBeforeRender: true,
      backgroundAlpha: 0,
      backgroundColor: 0x00000000,
    });
  }

  shouldTransform(): boolean {
    return false;
  }

  async init() {
    this.eventBus.on(ToggleStructuresEvent, (e) =>
      this.toggleStructures(e.structureTypes),
    );
    this.eventBus.on(MouseMoveEvent, (e) => this.moveGhost(e));

    this.eventBus.on(MouseUpEvent, (e) => this.createStructure(e));

    window.addEventListener("resize", () => this.resizeCanvas());
    await this.setupRenderer();
    this.redraw();
  }

  resizeCanvas() {
    if (this.renderer) {
      this.pixicanvas.width = window.innerWidth;
      this.pixicanvas.height = window.innerHeight;
      this.renderer.resize(innerWidth, innerHeight, 1);
    }
  }

  tick() {
    this.game
      .updatesSinceLastTick()
      ?.[GameUpdateType.Unit]?.map((unit) => this.game.unit(unit.id))
      ?.forEach((unitView) => {
        if (unitView === undefined) return;

        if (unitView.isActive()) {
          this.handleActiveUnit(unitView);
        } else if (this.seenUnits.has(unitView)) {
          this.handleInactiveUnit(unitView);
        }
      });
    this.renderSprites =
      this.game.config().userSettings()?.structureSprites() ?? true;

    for (const render of this.renders) {
      this.updateHealthBar(render);
    }

    // Draw expanding white ring for active doomsday bomb explosions
    this.updateDoomsdayRing();

    // Keep live range circle positioned at the hovered unit (carrier can move)
    if (this.hoveredRangeUnit) {
      if (!this.hoveredRangeUnit.isActive()) {
        this.showLiveRangeFor(null);
      } else if (this.liveRangeGraphic) {
        const screenPos = this.transformHandler.worldToScreenCoordinates(
          new Cell(
            this.game.x(this.hoveredRangeUnit.tile()),
            this.game.y(this.hoveredRangeUnit.tile()),
          ),
        );
        this.liveRangeGraphic.position.set(screenPos.x, screenPos.y);
        this.liveRangeGraphic.scale.set(this.transformHandler.scale);
      }
    }
  }

  redraw() {
    this.resizeCanvas();
  }

  renderLayer(mainContext: CanvasRenderingContext2D) {
    if (!this.renderer) {
      return;
    }

    if (this.ghostUnit) {
      if (this.uiState.ghostStructure === null) {
        this.removeGhostStructure();
      } else if (
        this.uiState.ghostStructure !== this.ghostUnit.buildableUnit.type
      ) {
        this.clearGhostStructure();
      }
    } else if (this.uiState.ghostStructure !== null) {
      this.createGhostStructure(this.uiState.ghostStructure);
    }
    this.renderGhost();

    if (this.transformHandler.hasChanged()) {
      for (const render of this.renders) {
        this.computeNewLocation(render);
      }
    }
    const { scale } = this.transformHandler;

    this.dotsStage.visible = scale <= DOTS_ZOOM_THRESHOLD;
    this.iconsStage.visible =
      scale > DOTS_ZOOM_THRESHOLD &&
      (scale <= ZOOM_THRESHOLD || !this.renderSprites);
    this.levelsStage.visible = scale > ZOOM_THRESHOLD && this.renderSprites;
    this.healthStage.visible = scale > DOTS_ZOOM_THRESHOLD;
    this.renderer.render(this.rootStage);
    mainContext.drawImage(this.renderer.canvas, 0, 0);
  }

  renderGhost() {
    if (!this.ghostUnit) return;

    const now = performance.now();
    if (now - this.lastGhostQueryAt < 50) {
      return;
    }
    const rect = this.transformHandler.boundingRect();
    if (!rect) return;

    const localX = this.mousePos.x - rect.left;
    const localY = this.mousePos.y - rect.top;
    this.lastGhostQueryAt = now;
    let tileRef: TileRef | undefined;
    const tile = this.transformHandler.screenToWorldCoordinates(localX, localY);
    if (this.game.isValidCoord(tile.x, tile.y)) {
      tileRef = this.game.ref(tile.x, tile.y);
    }

    this.game
      ?.myPlayer()
      ?.actions(tileRef)
      .then((actions) => {
        if (this.potentialUpgrade) {
          this.potentialUpgrade.iconContainer.filters = [];
          this.potentialUpgrade.dotContainer.filters = [];
        }
        this.ghostUnit?.container && (this.ghostUnit.container.filters = []);

        if (!this.ghostUnit) return;
        this.ghostUnit.hasLoaded = true;

        const unit = actions.buildableUnits.find(
          (u) => u.type === this.ghostUnit!.buildableUnit.type,
        );
        if (!unit) {
          Object.assign(this.ghostUnit.buildableUnit, {
            canBuild: false,
            canUpgrade: false,
          });
          this.ghostUnit.container.filters = [
            new OutlineFilter({ thickness: 2, color: "rgba(255, 0, 0, 1)" }),
          ];
          return;
        }

        this.ghostUnit.buildableUnit = unit;

        if (unit.canUpgrade) {
          // Check if on cooldown
          if (this.isOnCooldown()) {
            this.ghostUnit.container.filters = [
              new OutlineFilter({ thickness: 2, color: "rgba(255, 136, 0, 1)" }), // Orange color for cooldown
            ];
            return;
          }

          this.potentialUpgrade = this.renders.find(
            (r) =>
              r.unit.id() === unit.canUpgrade &&
              r.unit.owner().id() === this.game.myPlayer()?.id(),
          );
          if (this.potentialUpgrade) {
            this.potentialUpgrade.iconContainer.filters = [
              new OutlineFilter({ thickness: 2, color: "rgba(0, 255, 0, 1)" }),
            ];
            this.potentialUpgrade.dotContainer.filters = [
              new OutlineFilter({ thickness: 2, color: "rgba(0, 255, 0, 1)" }),
            ];
          }
        } else if (unit.canBuild === false) {
          this.ghostUnit.container.filters = [
            new OutlineFilter({ thickness: 2, color: "rgba(255, 0, 0, 1)" }),
          ];
        }

        const { scale } = this.transformHandler;
        const s =
          scale >= ZOOM_THRESHOLD
            ? Math.max(1, scale / ICON_SCALE_FACTOR_ZOOMED_IN)
            : Math.min(1, scale / ICON_SCALE_FACTOR_ZOOMED_OUT);
        this.ghostUnit.container.scale.set(s);
        this.ghostUnit.range?.scale.set(this.transformHandler.scale);
      });
  }

  private isOnCooldown(): boolean {
    const cooldownTicks = this.game.config().upgradeCooldownTicks();
    const cooldownMs = cooldownTicks * 100; // 100ms per tick
    return Date.now() - this.lastUpgradeTime < cooldownMs;
  }

  private createStructure(e: MouseUpEvent) {
    if (!this.ghostUnit) return;
    if (!this.ghostUnit.hasLoaded) {
      if (Date.now() - this.ghostUnit.createdAt > 300) {
        this.removeGhostStructure();
      }
      return;
    }
    if (
      this.ghostUnit.buildableUnit.canBuild === false &&
      this.ghostUnit.buildableUnit.canUpgrade === false
    ) {
      this.removeGhostStructure();
      return;
    }
    const rect = this.transformHandler.boundingRect();
    if (!rect) return;
    const x = e.x - rect.left;
    const y = e.y - rect.top;
    const tile = this.transformHandler.screenToWorldCoordinates(x, y);
    if (this.ghostUnit.buildableUnit.canUpgrade !== false) {
      this.lastUpgradeTime = Date.now();
      this.eventBus.emit(
        new SendUpgradeStructureIntentEvent(
          this.ghostUnit.buildableUnit.canUpgrade,
          this.ghostUnit.buildableUnit.type,
        ),
      );
    } else if (this.ghostUnit.buildableUnit.canBuild) {
      this.eventBus.emit(
        new BuildUnitIntentEvent(
          this.ghostUnit.buildableUnit.type,
          this.game.ref(tile.x, tile.y),
        ),
      );
    }
    this.removeGhostStructure();
  }

  private showLiveRangeFor(unit: UnitView | null) {
    if (this.liveRangeGraphic) {
      this.liveRangeGraphic.destroy();
      this.liveRangeGraphic = null;
    }
    this.hoveredRangeUnit = unit;
    if (!unit || !unit.isActive() || !this.ghostStage) return;
    const screenPos = this.transformHandler.worldToScreenCoordinates(
      new Cell(this.game.x(unit.tile()), this.game.y(unit.tile())),
    );
    const radius = unit.type() === UnitType.AircraftCarrier ? 35 : 60;
    this.liveRangeGraphic = new PIXI.Graphics();
    this.liveRangeGraphic
      .circle(0, 0, radius)
      .stroke({ width: 1.5, color: 0xffffff, alpha: 0.5 });
    this.liveRangeGraphic.position.set(screenPos.x, screenPos.y);
    this.liveRangeGraphic.scale.set(this.transformHandler.scale);
    this.ghostStage.addChild(this.liveRangeGraphic);
  }

  private moveGhost(e: MouseMoveEvent) {
    this.mousePos.x = e.x;
    this.mousePos.y = e.y;

    if (!this.ghostUnit) {
      // When not placing a structure, detect hover over BombDefense / AircraftCarrier
      const worldCoord = this.transformHandler.screenToWorldCoordinates(e.x, e.y);
      if (this.game.isValidCoord(worldCoord.x, worldCoord.y)) {
        const hoverRef = this.game.ref(worldCoord.x, worldCoord.y);
        const HOVER_RANGE = 12;
        const rangeUnit =
          [
            ...this.game.units(UnitType.BombDefense),
            ...this.game.units(UnitType.AircraftCarrier),
          ]
            .filter(
              (u) =>
                u.isActive() &&
                this.game.manhattanDist(u.tile(), hoverRef) <= HOVER_RANGE,
            )
            .sort(
              (a, b) =>
                this.game.manhattanDist(a.tile(), hoverRef) -
                this.game.manhattanDist(b.tile(), hoverRef),
            )[0] ?? null;
        if (rangeUnit !== this.hoveredRangeUnit) {
          this.showLiveRangeFor(rangeUnit);
        }
      } else if (this.hoveredRangeUnit) {
        this.showLiveRangeFor(null);
      }
      return;
    }

    // Ghost is active — hide any live range
    if (this.hoveredRangeUnit) {
      this.showLiveRangeFor(null);
    }

    const rect = this.transformHandler.boundingRect();
    if (!rect) return;

    const localX = e.x - rect.left;
    const localY = e.y - rect.top;
    this.ghostUnit.container.position.set(localX, localY);
    this.ghostUnit.range?.position.set(localX, localY);
  }

  private createGhostStructure(type: UnitType | null) {
    const player = this.game.myPlayer();
    if (!player) return;
    if (type === null) {
      return;
    }
    const rect = this.transformHandler.boundingRect();
    const localX = this.mousePos.x - rect.left;
    const localY = this.mousePos.y - rect.top;
    this.ghostUnit = {
      container: this.factory.createGhostContainer(
        player,
        this.ghostStage,
        { x: localX, y: localY },
        type,
      ),
      range: this.factory.createRange(type, this.ghostStage, {
        x: localX,
        y: localY,
      }),
      buildableUnit: { type, canBuild: false, canUpgrade: false, cost: 0n },
      hasLoaded: false,
      createdAt: Date.now(),
    };
  }

  private clearGhostStructure() {
    if (this.ghostUnit) {
      this.ghostUnit.container.destroy();
      this.ghostUnit.range?.destroy();
      this.ghostUnit = null;
    }
    if (this.potentialUpgrade) {
      this.potentialUpgrade.iconContainer.filters = [];
      this.potentialUpgrade.dotContainer.filters = [];
      this.potentialUpgrade = undefined;
    }
  }

  private removeGhostStructure() {
    this.clearGhostStructure();
    this.uiState.ghostStructure = null;
  }

  private toggleStructures(toggleStructureType: UnitType[] | null): void {
    for (const [structureType, infos] of this.structures) {
      infos.visible =
        toggleStructureType?.indexOf(structureType) !== -1 ||
        toggleStructureType === null;
    }
    for (const render of this.renders) {
      this.modifyVisibility(render);
    }
  }

  private findRenderByUnit(
    unitView: UnitView,
  ): StructureRenderInfo | undefined {
    return this.renders.find((render) => render.unit.id() === unitView.id());
  }

  private handleActiveUnit(unitView: UnitView) {
    if (this.seenUnits.has(unitView)) {
      const render = this.findRenderByUnit(unitView);
      if (render) {
        this.checkForConstructionState(render, unitView);
        this.checkForOwnershipChange(render, unitView);
        this.checkForLevelChange(render, unitView);
      }
    } else if (
      this.structures.has(unitView.type()) ||
      unitView.type() === UnitType.Construction
    ) {
      this.addNewStructure(unitView);
    }
  }

  private handleInactiveUnit(unitView: UnitView) {
    const render = this.findRenderByUnit(unitView);
    if (render) {
      this.deleteStructure(render);
    }
  }

  private recreateSpritesForType(unitType: UnitType) {
    for (const render of this.renders) {
      const renderType =
        render.unit.type() === UnitType.Construction
          ? render.unit.constructionType()
          : render.unit.type();
      if (renderType !== unitType) continue;
      render.iconContainer?.destroy();
      render.dotContainer?.destroy();
      render.levelContainer?.destroy();
      render.iconContainer = this.createIconSprite(render.unit);
      render.dotContainer = this.createDotSprite(render.unit);
      render.levelContainer = this.createLevelSprite(render.unit);
      this.modifyVisibility(render);
    }
  }

  private modifyVisibility(render: StructureRenderInfo) {
    const structureType =
      render.unit.type() === UnitType.Construction
        ? render.unit.constructionType()!
        : render.unit.type();
    const structureInfos = this.structures.get(structureType);

    let focusStructure = false;
    for (const infos of this.structures.values()) {
      if (infos.visible === false) {
        focusStructure = true;
        break;
      }
    }
    if (structureInfos) {
      render.iconContainer.alpha = structureInfos.visible ? 1 : 0.3;
      render.dotContainer.alpha = structureInfos.visible ? 1 : 0.3;
      if (structureInfos.visible && focusStructure) {
        render.iconContainer.filters = [
          new OutlineFilter({ thickness: 2, color: "rgb(255, 255, 255)" }),
        ];
        render.dotContainer.filters = [
          new OutlineFilter({ thickness: 2, color: "rgb(255, 255, 255)" }),
        ];
      } else {
        render.iconContainer.filters = [];
        render.dotContainer.filters = [];
      }
    }
  }

  private checkForConstructionState(
    render: StructureRenderInfo,
    unit: UnitView,
  ) {
    if (
      render.underConstruction &&
      render.unit.type() !== UnitType.Construction
    ) {
      render.underConstruction = false;
      render.iconContainer?.destroy();
      render.dotContainer?.destroy();
      render.iconContainer = this.createIconSprite(unit);
      render.dotContainer = this.createDotSprite(unit);
      this.modifyVisibility(render);
    }
  }

  private checkForOwnershipChange(render: StructureRenderInfo, unit: UnitView) {
    if (render.owner !== unit.owner().id()) {
      render.owner = unit.owner().id();
      render.iconContainer?.destroy();
      render.dotContainer?.destroy();
      render.iconContainer = this.createIconSprite(unit);
      render.dotContainer = this.createDotSprite(unit);
      this.modifyVisibility(render);
    }
  }

  private checkForLevelChange(render: StructureRenderInfo, unit: UnitView) {
    if (render.level !== unit.level()) {
      render.level = unit.level();
      render.iconContainer?.destroy();
      render.levelContainer?.destroy();
      render.dotContainer?.destroy();
      render.iconContainer = this.createIconSprite(unit);
      render.levelContainer = this.createLevelSprite(unit);
      render.dotContainer = this.createDotSprite(unit);
      this.modifyVisibility(render);
    }
  }

  private computeNewLocation(render: StructureRenderInfo) {
    const tile = render.unit.tile();
    const worldPos = new Cell(this.game.x(tile), this.game.y(tile));
    const screenPos = this.transformHandler.worldToScreenCoordinates(worldPos);
    screenPos.x = Math.round(screenPos.x);

    const { scale } = this.transformHandler;
    screenPos.y = Math.round(
      scale >= ZOOM_THRESHOLD &&
        this.game.config().userSettings()?.structureSprites()
        ? screenPos.y - scale * OFFSET_ZOOM_Y
        : screenPos.y,
    );

    const type =
      render.unit.type() === UnitType.Construction
        ? render.unit.constructionType()
        : render.unit.type();
    const margin =
      type !== undefined && STRUCTURE_SHAPES[type] !== undefined
        ? ICON_SIZE[STRUCTURE_SHAPES[type]]
        : 28;

    const onScreen =
      screenPos.x + margin > 0 &&
      screenPos.x - margin < this.pixicanvas.width &&
      screenPos.y + margin > 0 &&
      screenPos.y - margin < this.pixicanvas.height;

    if (onScreen) {
      if (scale > ZOOM_THRESHOLD) {
        const useSprites =
          this.game.config().userSettings()?.structureSprites() ?? false;
        const target = useSprites
          ? render.levelContainer
          : render.iconContainer;
        const hidden = useSprites
          ? render.iconContainer
          : render.levelContainer;
        target.position.set(screenPos.x, screenPos.y);
        target.scale.set(
          Math.max(
            1,
            scale /
              (useSprites ? LEVEL_SCALE_FACTOR : ICON_SCALE_FACTOR_ZOOMED_IN),
          ),
        );
        target.visible = true;
        hidden.visible = false;
        render.dotContainer.visible = false;
      } else if (scale > DOTS_ZOOM_THRESHOLD) {
        render.iconContainer.position.set(screenPos.x, screenPos.y);
        render.iconContainer.scale.set(
          Math.min(1, scale / ICON_SCALE_FACTOR_ZOOMED_OUT),
        );
        render.iconContainer.visible = true;
        render.levelContainer.visible = false;
        render.dotContainer.visible = false;
      } else {
        render.dotContainer.position.set(screenPos.x, screenPos.y);
        render.dotContainer.visible = true;
        render.iconContainer.visible = false;
        render.levelContainer.visible = false;
      }
    }

    if (render.isOnScreen !== onScreen) {
      render.isOnScreen = onScreen;
      if (!onScreen) {
        render.iconContainer.visible = false;
        render.dotContainer.visible = false;
        render.levelContainer.visible = false;
      }
    }

    if (render.healthBar) {
      const BAR_W = 20;
      const BAR_H = 3;
      const yOffset = scale > ZOOM_THRESHOLD && this.renderSprites ? 22 : 14;
      render.healthBar.position.set(
        Math.round(screenPos.x - BAR_W / 2),
        Math.round(screenPos.y + yOffset),
      );
      render.healthBar.visible = onScreen;
    }
  }

  private updateHealthBar(render: StructureRenderInfo): void {
    const { unit } = render;
    if (!unit.hasHealth()) return;

    const health = unit.health();
    if (health === render.lastHealth) return;
    render.lastHealth = health;

    const maxHealth =
      this.game.unitInfo(unit.type()).maxHealth ?? 1000;
    const fraction = Math.max(0, Math.min(1, health / maxHealth));
    const isFullHealth = fraction >= 1;

    if (isFullHealth) {
      if (render.healthBar) {
        render.healthBar.visible = false;
      }
      return;
    }

    const BAR_W = 20;
    const BAR_H = 3;

    if (!render.healthBar) {
      render.healthBar = new PIXI.Graphics();
      this.healthStage.addChild(render.healthBar);
    }

    render.healthBar.clear();
    render.healthBar.rect(0, 0, BAR_W, BAR_H).fill({ color: 0x333333 });

    const fillColor =
      fraction > 0.5 ? 0x44cc44 : fraction > 0.25 ? 0xddaa00 : 0xdd2222;
    render.healthBar
      .rect(0, 0, Math.round(BAR_W * fraction), BAR_H)
      .fill({ color: fillColor });

    render.healthBar.visible = render.isOnScreen;
  }

  private addNewStructure(unitView: UnitView) {
    this.seenUnits.add(unitView);
    const render = new StructureRenderInfo(
      unitView,
      unitView.owner().id(),
      this.createIconSprite(unitView),
      this.createLevelSprite(unitView),
      this.createDotSprite(unitView),
      unitView.level(),
      unitView.type() === UnitType.Construction,
    );
    this.renders.push(render);
    this.computeNewLocation(render);
    this.modifyVisibility(render);
  }

  private createLevelSprite(unit: UnitView): PIXI.Container {
    return this.factory.createUnitContainer(unit, {
      type: "level",
      stage: this.levelsStage,
    });
  }

  private createDotSprite(unit: UnitView): PIXI.Container {
    return this.factory.createUnitContainer(unit, {
      type: "dot",
      stage: this.dotsStage,
    });
  }

  private createIconSprite(unit: UnitView): PIXI.Container {
    return this.factory.createUnitContainer(unit, {
      type: "icon",
      stage: this.iconsStage,
    });
  }

  private updateDoomsdayRing(): void {
    this.doomsdayRingGraphic.clear();
    const nowTick = this.game.ticks();
    for (const bomb of activeDoomsdayBombs) {
      const spreadRadius =
        nowTick - (bomb.triggeredAtTick + DOOMSDAY_COUNTDOWN_TICKS);
      if (spreadRadius <= 0) continue;
      const screenPos = this.transformHandler.worldToScreenCoordinates(
        new Cell(this.game.x(bomb.centerTile), this.game.y(bomb.centerTile)),
      );
      const { scale } = this.transformHandler;
      this.doomsdayRingGraphic.circle(
        screenPos.x,
        screenPos.y,
        spreadRadius * scale,
      );
      this.doomsdayRingGraphic.stroke({
        width: 2,
        color: 0xffffff,
        alpha: 0.85,
      });
    }
  }

  private deleteStructure(render: StructureRenderInfo) {
    render.iconContainer?.destroy();
    render.levelContainer?.destroy();
    render.dotContainer?.destroy();
    render.healthBar?.destroy();
    render.healthBar = null;
    this.renders = this.renders.filter((r) => r.unit !== render.unit);
    this.seenUnits.delete(render.unit);
  }
}
