import { colord, Colord } from "colord";
import { Theme } from "../../../core/configuration/Config";
import { EventBus } from "../../../core/EventBus";
import { TransformHandler } from "../TransformHandler";
import { Layer } from "./Layer";

import cityIcon from "../../../../resources/images/buildings/cityAlt1.png";
import factoryIcon from "../../../../resources/images/buildings/factoryAlt1.png";
import shieldIcon from "../../../../resources/images/buildings/fortAlt3.png";
import anchorIcon from "../../../../resources/images/buildings/port1.png";
import missileSiloIcon from "../../../../resources/images/buildings/silo1.png";
import SAMMissileIcon from "../../../../resources/images/buildings/silo4.png";
import airportIcon from "../../../../resources/images/AirportIconWhite.png";
import vehicleFactoryIcon from "../../../../resources/images/VehicleFactoryIconWhite.png";
import templeIcon from "../../../../resources/images/TempleIcon.png";
import { Cell, UnitType } from "../../../core/game/Game";
import { euclDistFN, isometricDistFN } from "../../../core/game/GameMap";
import { GameUpdateType } from "../../../core/game/GameUpdates";
import { GameView, UnitView } from "../../../core/game/GameView";

const underConstructionColor = colord({ r: 150, g: 150, b: 150 });

// Base radius values and scaling factor for unit borders and territories
const BASE_BORDER_RADIUS = 16.5;
const BASE_TERRITORY_RADIUS = 13.5;
const RADIUS_SCALE_FACTOR = 0.5;
const ZOOM_THRESHOLD = 4.3; // below this zoom level, structures are not rendered
const TEMPLE_ZOOM_THRESHOLD = 0; // temple cross markers always visible at any zoom

type UnitRenderConfig = {
  icon: string;
  borderRadius: number;
  territoryRadius: number;
  useStructureStyle?: boolean;
  iconSize?: number;
  colorize?: boolean;
};

export class StructureLayer implements Layer {
  private canvas: HTMLCanvasElement;
  private context: CanvasRenderingContext2D;
  private readonly unitIcons: Map<string, HTMLImageElement> = new Map();
  private readonly theme: Theme;
  private readonly tempCanvas: HTMLCanvasElement;
  private readonly tempContext: CanvasRenderingContext2D;
  private readonly colorizedIconCache: Map<string, HTMLCanvasElement> = new Map();

  // Configuration for supported unit types only
  private readonly unitConfigs: Partial<Record<UnitType, UnitRenderConfig>> = {
    [UnitType.Port]: {
      icon: anchorIcon,
      borderRadius: BASE_BORDER_RADIUS * RADIUS_SCALE_FACTOR,
      territoryRadius: BASE_TERRITORY_RADIUS * RADIUS_SCALE_FACTOR,
    },
    [UnitType.City]: {
      icon: cityIcon,
      borderRadius: BASE_BORDER_RADIUS * RADIUS_SCALE_FACTOR,
      territoryRadius: BASE_TERRITORY_RADIUS * RADIUS_SCALE_FACTOR,
    },
    [UnitType.Factory]: {
      icon: factoryIcon,
      borderRadius: BASE_BORDER_RADIUS * RADIUS_SCALE_FACTOR,
      territoryRadius: BASE_TERRITORY_RADIUS * RADIUS_SCALE_FACTOR,
    },
    [UnitType.MissileSilo]: {
      icon: missileSiloIcon,
      borderRadius: BASE_BORDER_RADIUS * RADIUS_SCALE_FACTOR,
      territoryRadius: BASE_TERRITORY_RADIUS * RADIUS_SCALE_FACTOR,
    },
    [UnitType.DefensePost]: {
      icon: shieldIcon,
      borderRadius: BASE_BORDER_RADIUS * RADIUS_SCALE_FACTOR,
      territoryRadius: BASE_TERRITORY_RADIUS * RADIUS_SCALE_FACTOR,
    },
    [UnitType.SAMLauncher]: {
      icon: SAMMissileIcon,
      borderRadius: BASE_BORDER_RADIUS * RADIUS_SCALE_FACTOR,
      territoryRadius: BASE_TERRITORY_RADIUS * RADIUS_SCALE_FACTOR,
    },
    [UnitType.Airport]: {
      icon: airportIcon,
      borderRadius: BASE_BORDER_RADIUS * RADIUS_SCALE_FACTOR,
      territoryRadius: BASE_TERRITORY_RADIUS * RADIUS_SCALE_FACTOR,
    },
    [UnitType.VehicleFactory]: {
      icon: vehicleFactoryIcon,
      borderRadius: BASE_BORDER_RADIUS * RADIUS_SCALE_FACTOR,
      territoryRadius: BASE_TERRITORY_RADIUS * RADIUS_SCALE_FACTOR,
    },
    [UnitType.Temple]: {
      icon: templeIcon,
      borderRadius: BASE_BORDER_RADIUS * RADIUS_SCALE_FACTOR,
      territoryRadius: BASE_TERRITORY_RADIUS * RADIUS_SCALE_FACTOR,
      iconSize: 12,
      colorize: true,
    },
  };

  constructor(
    private readonly game: GameView,
    private readonly eventBus: EventBus,
    private readonly transformHandler: TransformHandler,
  ) {
    this.theme = game.config().theme();
    this.tempCanvas = document.createElement("canvas");
    const tempContext = this.tempCanvas.getContext("2d");
    if (tempContext === null) throw new Error("2d context not supported");
    this.tempContext = tempContext;
    this.loadIconData();
  }

  private loadIcon(unitType: string, config: UnitRenderConfig) {
    const image = new Image();
    image.src = config.icon;
    image.onload = () => {
      this.unitIcons.set(unitType, image);
      console.log(
        `icon loaded: ${unitType}, size: ${image.width}x${image.height}`,
      );
    };
    image.onerror = () => {
      console.error(`Failed to load icon for ${unitType}: ${config.icon}`);
    };
  }

  private loadIconData() {
    Object.entries(this.unitConfigs).forEach(([unitType, config]) => {
      this.loadIcon(unitType, config);
    });
  }

  shouldTransform(): boolean {
    return true;
  }

  tick() {
    const updates = this.game.updatesSinceLastTick();
    const unitUpdates = updates !== null ? updates[GameUpdateType.Unit] : [];
    for (const u of unitUpdates) {
      const unit = this.game.unit(u.id);
      if (unit === undefined) continue;
      this.handleUnitRendering(unit);
    }
  }

  init() {
    this.redraw();
  }

  redraw() {
    console.log("structure layer redrawing");
    this.canvas = document.createElement("canvas");
    const context = this.canvas.getContext("2d", { alpha: true });
    if (context === null) throw new Error("2d context not supported");
    this.context = context;

    // Enable smooth scaling
    this.context.imageSmoothingEnabled = true;
    this.context.imageSmoothingQuality = "high";

    this.canvas.width = this.game.width() * 2;
    this.canvas.height = this.game.height() * 2;

    Promise.all(
      Array.from(this.unitIcons.values()).map((img) =>
        img.decode?.().catch(() => {}),
      ),
    ).finally(() => {
      this.game.units().forEach((u) => this.handleUnitRendering(u));
    });
  }

  renderLayer(context: CanvasRenderingContext2D) {
    const { scale } = this.transformHandler;
    const spritesEnabled = this.game.config().userSettings()?.structureSprites();
    if (!spritesEnabled) return;

    if (scale > ZOOM_THRESHOLD) {
      context.drawImage(
        this.canvas,
        -this.game.width() / 2,
        -this.game.height() / 2,
        this.game.width(),
        this.game.height(),
      );
      return;
    }

    if (scale > TEMPLE_ZOOM_THRESHOLD) {
      context.save();
      const offsetX = -this.game.width() / 2;
      const offsetY = -this.game.height() / 2;
      for (const unit of this.game.units()) {
        if (unit.type() !== UnitType.Temple || !unit.isActive()) continue;
        const tile = unit.tile();
        const cx = this.game.x(tile) + offsetX;
        const cy = this.game.y(tile) + offsetY;
        const arm = 4;
        const thickness = 1.5;
        context.fillStyle = "#cc0000";
        context.fillRect(cx - thickness / 2, cy - arm, thickness, arm * 2);
        context.fillRect(cx - arm, cy - thickness / 2, arm * 2, thickness);
      }
      context.restore();
    }
  }

  private isUnitTypeSupported(unitType: UnitType): boolean {
    return unitType in this.unitConfigs;
  }

  private drawBorder(
    unit: UnitView,
    borderColor: Colord,
    config: UnitRenderConfig,
  ) {
    // Draw border and territory
    for (const tile of this.game.bfs(
      unit.tile(),
      isometricDistFN(unit.tile(), config.borderRadius, true),
    )) {
      this.paintCell(
        new Cell(this.game.x(tile), this.game.y(tile)),
        borderColor,
        255,
      );
    }

    for (const tile of this.game.bfs(
      unit.tile(),
      isometricDistFN(unit.tile(), config.territoryRadius, true),
    )) {
      this.paintCell(
        new Cell(this.game.x(tile), this.game.y(tile)),
        unit.type() === UnitType.Construction
          ? underConstructionColor
          : unit.owner().territoryColor(),
        130,
      );
    }
  }

  private handleUnitRendering(unit: UnitView) {
    const unitType = unit.constructionType() ?? unit.type();
    const iconType = unitType;
    if (!this.isUnitTypeSupported(unitType)) return;

    const config = this.unitConfigs[unitType];
    let icon: HTMLImageElement | undefined;
    let borderColor = unit.owner().borderColor();

    // Handle cooldown states and special icons
    if (unit.type() === UnitType.Construction) {
      icon = this.unitIcons.get(iconType);
      borderColor = underConstructionColor;
    } else {
      icon = this.unitIcons.get(iconType);
    }

    if (!config || !icon) return;

    // Clear previous rendering
    for (const tile of this.game.bfs(
      unit.tile(),
      euclDistFN(unit.tile(), config.borderRadius + 1, true),
    )) {
      this.clearCell(new Cell(this.game.x(tile), this.game.y(tile)));
    }

    if (!unit.isActive()) return;

    if (!config.useStructureStyle) {
      this.drawBorder(unit, borderColor, config);
    }

    if (config.useStructureStyle) {
      this.drawColorizedIcon(unit, icon);
      return;
    }

    const rawSize = config.iconSize ?? (icon.width >> 1);
    const scaledWidth = rawSize;
    const scaledHeight = rawSize;
    const startX = this.game.x(unit.tile()) - (scaledWidth >> 1);
    const startY = this.game.y(unit.tile()) - (scaledHeight >> 1);

    this.renderIcon(icon, startX, startY - 4, scaledWidth, scaledHeight, unit, config.colorize ?? false);

    // Draw health bar if the unit has been damaged
    if (unit.hasHealth()) {
      const { maxHealth } = this.game.config().unitInfo(unit.type());
      if (maxHealth !== undefined && unit.health() < maxHealth) {
        this.drawHealthBar(
          this.game.x(unit.tile()),
          this.game.y(unit.tile()),
          unit.health() / maxHealth,
        );
      }
    }
  }

  private drawHealthBar(cx: number, cy: number, fraction: number) {
    const barWidth = 16;
    const barHeight = 3;
    const barX = (cx - barWidth / 2) * 2;
    const barY = (cy - 14) * 2;

    // Background (red/dark)
    this.context.fillStyle = "rgba(180,0,0,0.85)";
    this.context.fillRect(barX, barY, barWidth * 2, barHeight * 2);

    // Foreground (green health)
    this.context.fillStyle = "rgba(0,200,0,0.95)";
    this.context.fillRect(barX, barY, Math.round(barWidth * 2 * fraction), barHeight * 2);

    // Thin border
    this.context.strokeStyle = "rgba(0,0,0,0.7)";
    this.context.lineWidth = 1;
    this.context.strokeRect(barX, barY, barWidth * 2, barHeight * 2);
  }

  private renderIcon(
    image: HTMLImageElement,
    startX: number,
    startY: number,
    width: number,
    height: number,
    unit: UnitView,
    colorize = false,
  ) {
    let color = unit.owner().borderColor();
    if (unit.type() === UnitType.Construction) {
      color = underConstructionColor;
    }

    this.tempCanvas.width = width * 2;
    this.tempCanvas.height = height * 2;

    this.tempContext.imageSmoothingEnabled = true;
    this.tempContext.imageSmoothingQuality = "high";

    if (colorize) {
      this.tempContext.globalCompositeOperation = "source-over";
      this.tempContext.fillStyle = color.toRgbString();
      this.tempContext.fillRect(0, 0, width * 2, height * 2);
      this.tempContext.globalCompositeOperation = "destination-in";
      this.tempContext.drawImage(image, 0, 0, width * 2, height * 2);
    } else {
      this.tempContext.globalCompositeOperation = "source-over";
      this.tempContext.drawImage(image, 0, 0, width * 2, height * 2);
      this.tempContext.globalCompositeOperation = "destination-in";
      this.tempContext.drawImage(image, 0, 0, width * 2, height * 2);
    }

    this.tempContext.globalCompositeOperation = "source-over";
    this.context.drawImage(this.tempCanvas, startX * 2, startY * 2);
  }

  private colorizeGrayPixels(
    icon: HTMLImageElement,
    ownerColor: Colord,
  ): HTMLCanvasElement {
    const cacheKey = `${icon.src}|${ownerColor.toHex()}`;
    const cached = this.colorizedIconCache.get(cacheKey);
    if (cached) return cached;

    const canvas = document.createElement("canvas");
    canvas.width = icon.naturalWidth || icon.width;
    canvas.height = icon.naturalHeight || icon.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(icon, 0, 0);

    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const pixels = imageData.data;
    const { r: or, g: og, b: ob } = ownerColor.toRgb();

    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const a = pixels[i + 3];
      if (a < 10) continue;

      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const saturation = max === 0 ? 0 : (max - min) / max;

      if (saturation < 0.18) {
        const lum = (r + g + b) / (3 * 255);
        pixels[i] = Math.min(255, Math.round(or * lum * 1.8));
        pixels[i + 1] = Math.min(255, Math.round(og * lum * 1.8));
        pixels[i + 2] = Math.min(255, Math.round(ob * lum * 1.8));
      }
    }

    ctx.putImageData(imageData, 0, 0);
    this.colorizedIconCache.set(cacheKey, canvas);
    return canvas;
  }

  private drawColorizedIcon(unit: UnitView, icon: HTMLImageElement) {
    const DRAW_SIZE = 24;
    const colorized = this.colorizeGrayPixels(icon, unit.owner().territoryColor());
    const cx = this.game.x(unit.tile()) * 2;
    const cy = this.game.y(unit.tile()) * 2;
    this.context.drawImage(
      colorized,
      cx - DRAW_SIZE / 2,
      cy - DRAW_SIZE / 2,
      DRAW_SIZE,
      DRAW_SIZE,
    );
  }

  paintCell(cell: Cell, color: Colord, alpha: number) {
    this.clearCell(cell);
    this.context.fillStyle = color.alpha(alpha / 255).toRgbString();
    this.context.fillRect(cell.x * 2, cell.y * 2, 2, 2);
  }

  clearCell(cell: Cell) {
    this.context.clearRect(cell.x * 2, cell.y * 2, 2, 2);
  }
}
