import * as PIXI from "pixi.js";
import { Theme } from "../../../core/configuration/Config";
import { Cell, UnitType } from "../../../core/game/Game";
import { GameView, PlayerView, UnitView } from "../../../core/game/GameView";
import { TransformHandler } from "../TransformHandler";

import anchorIcon from "../../../../resources/images/AnchorIcon.png";
import airportIcon from "../../../../resources/images/AirportBuildingUnit.png";
import airportCloseup from "../../../../resources/images/AirportCloseup.png";
import bombDefenseIcon from "../../../../resources/images/BombDefenseIconWhite.png";
import cityIcon from "../../../../resources/images/CityIcon.png";
import factoryIcon from "../../../../resources/images/FactoryUnit.png";
import missileSiloIcon from "../../../../resources/images/MissileSiloUnit.png";
import SAMMissileIcon from "../../../../resources/images/SamLauncherUnit.png";
import shieldIcon from "../../../../resources/images/ShieldIcon.png";
import vehicleFactoryIcon from "../../../../resources/images/VehicleFactoryUnit.png";
import doomsdayBunkerIcon from "../../../../resources/images/DoomsdayBunkerUnit.png";
import doomsdayBombIcon from "../../../../resources/images/DoomsdayBombUnit.png";
import doomsdayBunkerIconSvg from "../../../../resources/images/DoomsdayBunkerIcon.svg";
import doomsdayBombIconSvg from "../../../../resources/images/DoomsdayBombIcon.svg";
import templeIcon from "../../../../resources/images/TempleIcon.png";

export const STRUCTURE_SHAPES: Partial<Record<UnitType, ShapeType>> = {
  [UnitType.City]: "circle",
  [UnitType.Port]: "pentagon",
  [UnitType.Factory]: "circle",
  [UnitType.DefensePost]: "octagon",
  [UnitType.SAMLauncher]: "square",
  [UnitType.MissileSilo]: "triangle",
  [UnitType.Airport]: "square",
  [UnitType.BombDefense]: "octagon",
  [UnitType.VehicleFactory]: "square",
  [UnitType.Warship]: "cross",
  [UnitType.AircraftCarrier]: "cross",
  [UnitType.AtomBomb]: "cross",
  [UnitType.HydrogenBomb]: "cross",
  [UnitType.MIRV]: "cross",
  [UnitType.DoomsdayBunker]: "pentagon",
  [UnitType.DoomsdayBomb]: "triangle",
  [UnitType.Temple]: "triangle",
};
export const LEVEL_SCALE_FACTOR = 3;
export const ICON_SCALE_FACTOR_ZOOMED_IN = 3.5;
export const ICON_SCALE_FACTOR_ZOOMED_OUT = 1.4;
export const DOTS_ZOOM_THRESHOLD = 0.5;
export const ZOOM_THRESHOLD = 4.3;
export const ICON_SIZE = {
  circle: 28,
  octagon: 28,
  pentagon: 30,
  square: 28,
  triangle: 28,
  cross: 20,
};
export const OFFSET_ZOOM_Y = 4;

export type ShapeType =
  | "triangle"
  | "square"
  | "pentagon"
  | "octagon"
  | "circle"
  | "cross";

export class SpriteFactory {
  private readonly theme: Theme;
  private readonly game: GameView;
  private readonly transformHandler: TransformHandler;
  private readonly renderSprites: boolean;
  private readonly textureCache: Map<string, PIXI.Texture> = new Map();
  public onTextureInvalidated: ((unitType: UnitType) => void) | null = null;

  private readonly structuresInfos: Map<
    UnitType,
    {
      iconPath: string;
      image: HTMLImageElement | null;
      levelIconPath?: string;
      levelImage?: HTMLImageElement | null;
    }
  > = new Map([
    [UnitType.City, { iconPath: cityIcon, image: null }],
    [UnitType.Factory, { iconPath: factoryIcon, image: null }],
    [UnitType.DefensePost, { iconPath: shieldIcon, image: null }],
    [UnitType.Port, { iconPath: anchorIcon, image: null }],
    [UnitType.MissileSilo, { iconPath: missileSiloIcon, image: null }],
    [UnitType.SAMLauncher, { iconPath: SAMMissileIcon, image: null }],
    [
      UnitType.Airport,
      {
        iconPath: airportIcon,
        image: null,
        levelIconPath: airportCloseup,
        levelImage: null,
      },
    ],
    [
      UnitType.BombDefense,
      {
        iconPath: bombDefenseIcon,
        image: null,
        levelIconPath: bombDefenseIcon,
        levelImage: null,
      },
    ],
    [
      UnitType.VehicleFactory,
      {
        iconPath: vehicleFactoryIcon,
        image: null,
        levelIconPath: vehicleFactoryIcon,
        levelImage: null,
      },
    ],
    [
      UnitType.DoomsdayBunker,
      {
        iconPath: doomsdayBunkerIconSvg,
        image: null,
        levelIconPath: doomsdayBunkerIcon,
        levelImage: null,
      },
    ],
    [
      UnitType.DoomsdayBomb,
      {
        iconPath: doomsdayBombIconSvg,
        image: null,
        levelIconPath: doomsdayBombIcon,
        levelImage: null,
      },
    ],
    [UnitType.Temple, { iconPath: templeIcon, image: null }],
  ]);
  constructor(
    theme: Theme,
    game: GameView,
    transformHandler: TransformHandler,
    renderSprites: boolean,
  ) {
    this.theme = theme;
    this.game = game;
    this.transformHandler = transformHandler;
    this.renderSprites = renderSprites;
    this.structuresInfos.forEach((u, unitType) => {
      this.loadIcon(u, unitType);
      if (u.levelIconPath) {
        const img = new Image();
        img.src = u.levelIconPath;
        img.onload = () => {
          u.levelImage = img;
          this.invalidateTextureCache(unitType);
        };
      }
    });
  }

  private loadIcon(
    unitInfo: {
      iconPath: string;
      image: HTMLImageElement | null;
    },
    unitType: UnitType,
  ) {
    const image = new Image();
    image.src = unitInfo.iconPath;
    image.onload = () => {
      unitInfo.image = image;
      this.invalidateTextureCache(unitType);
    };
    image.onerror = () => {
      console.error(
        `Failed to load icon for ${unitType}: ${unitInfo.iconPath}`,
      );
    };
  }

  private invalidateTextureCache(unitType: UnitType) {
    for (const key of Array.from(this.textureCache.keys())) {
      if (
        key.endsWith(`-${unitType}-icon`) ||
        key === `construction-${unitType}-icon` ||
        key.endsWith(`-${unitType}-level`) ||
        key === `construction-${unitType}-level`
      ) {
        this.textureCache.delete(key);
      }
    }
    this.onTextureInvalidated?.(unitType);
  }

  createGhostContainer(
    player: PlayerView,
    ghostStage: PIXI.Container,
    pos: { x: number; y: number },
    structureType: UnitType,
  ): PIXI.Container {
    const parentContainer = new PIXI.Container();
    const texture = this.createTexture(structureType, player, false, true);
    const sprite = new PIXI.Sprite(texture);
    sprite.anchor.set(0.5);
    sprite.alpha = 0.5;
    parentContainer.addChild(sprite);
    parentContainer.position.set(pos.x, pos.y);
    parentContainer.scale.set(
      Math.min(1, this.transformHandler.scale / ICON_SCALE_FACTOR_ZOOMED_OUT),
    );
    ghostStage.addChild(parentContainer);
    return parentContainer;
  }

  // --- internal helpers ---

  public createUnitContainer(
    unit: UnitView,
    options: { type?: "icon" | "dot" | "level"; stage: PIXI.Container },
  ): PIXI.Container {
    const parentContainer = new PIXI.Container();
    const tile = unit.tile();
    const worldPos = new Cell(this.game.x(tile), this.game.y(tile));
    const screenPos = this.transformHandler.worldToScreenCoordinates(worldPos);

    const isConstruction = unit.type() === UnitType.Construction;
    const constructionType = unit.constructionType();
    const structureType = isConstruction ? constructionType! : unit.type();
    const { type, stage } = options;
    const { scale } = this.transformHandler;

    if (
      type === "icon" ||
      type === "dot" ||
      (type === "level" &&
        (structureType === UnitType.Airport ||
          structureType === UnitType.BombDefense ||
          structureType === UnitType.VehicleFactory ||
          structureType === UnitType.DoomsdayBunker ||
          structureType === UnitType.DoomsdayBomb))
    ) {
      if (isConstruction && constructionType === undefined) {
        console.warn(
          `Unit ${unit.id()} is a construction but has no construction type.`,
        );
        return parentContainer;
      }
      const texture =
        type === "level"
          ? this.createLevelTexture(structureType, unit.owner(), isConstruction)
          : this.createTexture(
            structureType,
            unit.owner(),
            isConstruction,
            type === "icon",
          );
      const sprite = new PIXI.Sprite(texture);
      sprite.anchor.set(0.5);
      parentContainer.addChild(sprite);
    }

    if ((type === "icon" || type === "level") && unit.level() > 1) {
      const text = new PIXI.BitmapText({
        text: unit.level().toString(),
        style: { fontFamily: "round_6x6_modified", fontSize: 14 },
      });
      text.anchor.set(0.5);

      const shape = STRUCTURE_SHAPES[structureType];
      if (shape !== undefined) {
        text.position.y = Math.round(-ICON_SIZE[shape] / 2 - 2);
      }
      parentContainer.addChild(text);
    }

    const posX = Math.round(screenPos.x);
    let posY = Math.round(screenPos.y);
    if (type === "level" && scale >= ZOOM_THRESHOLD && this.renderSprites) {
      posY = Math.round(screenPos.y - scale * OFFSET_ZOOM_Y);
    }
    parentContainer.position.set(posX, posY);

    if (type === "icon") {
      const s =
        scale >= ZOOM_THRESHOLD && !this.renderSprites
          ? Math.max(1, scale / ICON_SCALE_FACTOR_ZOOMED_IN)
          : Math.min(1, scale / ICON_SCALE_FACTOR_ZOOMED_OUT);
      parentContainer.scale.set(s);
    } else if (type === "level") {
      parentContainer.scale.set(Math.max(1, scale / LEVEL_SCALE_FACTOR));
    }

    stage.addChild(parentContainer);
    return parentContainer;
  }

  private createTexture(
    type: UnitType,
    owner: PlayerView,
    isConstruction: boolean,
    renderIcon: boolean,
  ): PIXI.Texture {
    const cacheKey = isConstruction
      ? `construction-${type}` + (renderIcon ? "-icon" : "")
      : `${this.theme.territoryColor(owner).toRgbString()}-${type}` +
        (renderIcon ? "-icon" : "");

    if (this.textureCache.has(cacheKey)) {
      return this.textureCache.get(cacheKey)!;
    }
    const shape = STRUCTURE_SHAPES[type];
    const texture = shape
      ? this.createIcon(owner, type, isConstruction, shape, renderIcon)
      : PIXI.Texture.EMPTY;
    this.textureCache.set(cacheKey, texture);
    return texture;
  }

  private createLevelTexture(
    type: UnitType,
    owner: PlayerView,
    isConstruction: boolean,
  ): PIXI.Texture {
    const cacheKey = isConstruction
      ? `construction-${type}-level`
      : `${this.theme.territoryColor(owner).toRgbString()}-${type}-level`;

    if (this.textureCache.has(cacheKey)) {
      return this.textureCache.get(cacheKey)!;
    }

    const size = 36;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d")!;

    const tc = owner.territoryColor();
    const bc = owner.borderColor();
    const darker = bc.luminance() < tc.luminance() ? bc : tc;
    const lighter = bc.luminance() < tc.luminance() ? tc : bc;

    let fillColor: string;
    let borderColor: string;
    if (isConstruction) {
      fillColor = "rgb(198, 198, 198)";
      borderColor = "rgb(128, 127, 127)";
    } else {
      fillColor = lighter.lighten(0.13).toRgbString();
      const darken = darker.isLight() ? 0.17 : 0.15;
      borderColor = darker.darken(darken).toRgbString();
    }

    const structureInfo = this.structuresInfos.get(type);
    const levelImg = structureInfo?.levelImage ?? structureInfo?.image;

    if (type === UnitType.Airport || type === UnitType.VehicleFactory) {
      if (levelImg) {
        ctx.drawImage(levelImg, 0, 0, size, size);
      }
    } else if (
      type === UnitType.DoomsdayBunker ||
      type === UnitType.DoomsdayBomb
    ) {
      // Remove white background; tint grey pixels to territory color
      if (levelImg) {
        const tintColor = isConstruction ? undefined : fillColor;
        const bgRemoved = this.removeBackground(levelImg, tintColor);
        ctx.drawImage(bgRemoved, 0, 0, size, size);
      }
    } else if (type === UnitType.BombDefense) {
      if (levelImg) {
        const colored = this.getImageColored(levelImg, borderColor);
        ctx.drawImage(colored, 0, 0, size, size);
      }
    } else {
      ctx.fillStyle = fillColor;
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 2;
      ctx.fillRect(2, 2, size - 4, size - 4);
      ctx.strokeRect(2, 2, size - 4, size - 4);

      if (levelImg) {
        const padding = 4;
        const colored = this.getImageColored(levelImg, borderColor);
        ctx.drawImage(colored, padding, padding, size - padding * 2, size - padding * 2);
      }
    }

    const texture = PIXI.Texture.from(canvas);
    this.textureCache.set(cacheKey, texture);
    return texture;
  }

  private createIcon(
    owner: PlayerView,
    structureType: UnitType,
    isConstruction: boolean,
    shape: string,
    renderIcon: boolean,
  ): PIXI.Texture {
    const structureCanvas = document.createElement("canvas");
    let iconSize = ICON_SIZE[shape];
    if (!renderIcon) {
      iconSize /= 2.5;
    }
    structureCanvas.width = Math.ceil(iconSize);
    structureCanvas.height = Math.ceil(iconSize);
    const context = structureCanvas.getContext("2d")!;

    const tc = owner.territoryColor();
    const bc = owner.borderColor();

    const darker = bc.luminance() < tc.luminance() ? bc : tc;
    const lighter = bc.luminance() < tc.luminance() ? tc : bc;

    let fillColor: string;
    let borderColor: string;
    if (isConstruction) {
      fillColor = "rgb(198, 198, 198)";
      context.fillStyle = fillColor;
      borderColor = "rgb(128, 127, 127)";
    } else {
      fillColor = lighter.lighten(0.13).toRgbString();
      context.fillStyle = lighter
        .lighten(0.13)
        .alpha(renderIcon ? 0.65 : 1)
        .toRgbString();
      const darken = darker.isLight() ? 0.17 : 0.15;
      borderColor = darker.darken(darken).toRgbString();
    }
    context.strokeStyle = borderColor;
    context.lineWidth = 1;
    const halfIconSize = iconSize / 2;

    // Doomsday structures in icon mode: no polygon background, pixel art tinted
    if (
      renderIcon &&
      (structureType === UnitType.DoomsdayBunker ||
        structureType === UnitType.DoomsdayBomb)
    ) {
      const structureInfo = this.structuresInfos.get(structureType);
      // Prefer the PNG level image (pixel art); fall back to SVG icon
      const img = structureInfo?.levelImage ?? structureInfo?.image;
      if (img) {
        const tintColor = isConstruction ? undefined : fillColor;
        const bgRemoved = this.removeBackground(img, tintColor);
        const pad = Math.round(iconSize * 0.1);
        context.drawImage(
          bgRemoved,
          pad,
          pad,
          iconSize - pad * 2,
          iconSize - pad * 2,
        );
      }
      return PIXI.Texture.from(structureCanvas);
    }

    switch (shape) {
      case "triangle":
        context.beginPath();
        context.moveTo(halfIconSize, 1); // Top
        context.lineTo(iconSize - 1, iconSize - 1); // Bottom right
        context.lineTo(0, iconSize - 1); // Bottom left
        context.closePath();
        context.fill();
        context.stroke();
        break;

      case "square":
        context.fillRect(1, 1, iconSize - 2, iconSize - 2);
        context.strokeRect(1, 1, iconSize - 3, iconSize - 3);
        break;

      case "octagon":
        {
          const cx = halfIconSize;
          const cy = halfIconSize;
          const r = halfIconSize - 1;
          const step = (Math.PI * 2) / 8;

          context.beginPath();
          for (let i = 0; i < 8; i++) {
            const angle = step * i - Math.PI / 8; // slight rotation for flat top
            const x = cx + r * Math.cos(angle);
            const y = cy + r * Math.sin(angle);
            if (i === 0) {
              context.moveTo(x, y);
            } else {
              context.lineTo(x, y);
            }
          }
          context.closePath();
          context.fill();
          context.stroke();
        }
        break;
      case "pentagon":
        {
          const cx = halfIconSize;
          const cy = halfIconSize;
          const r = halfIconSize - 1;
          const step = (Math.PI * 2) / 5;

          context.beginPath();
          for (let i = 0; i < 5; i++) {
            const angle = step * i - Math.PI / 2; // rotate to have flat base or point up
            const x = cx + r * Math.cos(angle);
            const y = cy + r * Math.sin(angle);
            if (i === 0) {
              context.moveTo(x, y);
            } else {
              context.lineTo(x, y);
            }
          }
          context.closePath();
          context.fill();
          context.stroke();
        }
        break;
      case "cross": {
        context.strokeStyle = "rgba(0, 0, 0, 1)";
        context.fillStyle = "rgba(0, 0, 0, 1)";

        const gap = iconSize * 0.18; // gap at center
        const lineLen = iconSize / 2;
        context.save();
        context.translate(halfIconSize, halfIconSize);
        // Up
        context.beginPath();
        context.moveTo(0, -gap);
        context.lineTo(0, -lineLen);
        context.stroke();
        // Down
        context.beginPath();
        context.moveTo(0, gap);
        context.lineTo(0, lineLen);
        context.stroke();
        // Left
        context.beginPath();
        context.moveTo(-gap, 0);
        context.lineTo(-lineLen, 0);
        context.stroke();
        // Right
        context.beginPath();
        context.moveTo(gap, 0);
        context.lineTo(lineLen, 0);
        context.stroke();
        context.restore();
        break;
      }

      case "circle":
        context.beginPath();
        context.arc(
          halfIconSize,
          halfIconSize,
          halfIconSize - 1,
          0,
          Math.PI * 2,
        );
        context.fill();
        context.stroke();
        break;

      default:
        throw new Error(`Unknown shape: ${shape}`);
    }

    const structureInfo = this.structuresInfos.get(structureType);
    if (!structureInfo?.image) {
      return PIXI.Texture.from(structureCanvas);
    }

    if (renderIcon) {
      const SHAPE_OFFSETS = {
        triangle: [6, 11],
        square: [5, 5],
        octagon: [6, 6],
        pentagon: [7, 7],
        circle: [6, 6],
        cross: [0, 0],
      };
      const [offsetX, offsetY] = SHAPE_OFFSETS[shape] || [0, 0];
      const coloredImg = this.getImageColored(structureInfo.image, borderColor);
      const drawWidth = Math.max(1, iconSize - offsetX * 2);
      const drawHeight = Math.max(1, iconSize - offsetY * 2);
      context.drawImage(coloredImg, offsetX, offsetY, drawWidth, drawHeight);
    }
    return PIXI.Texture.from(structureCanvas);
  }

  public createRange(
    type: UnitType,
    stage: PIXI.Container,
    pos: { x: number; y: number },
  ): PIXI.Container | null {
    if (stage === undefined) throw new Error("Not initialized");
    const parentContainer = new PIXI.Container();
    const circle = new PIXI.Graphics();
    let radius = 0;
    switch (type) {
      case UnitType.SAMLauncher:
        radius = this.game.config().defaultSamRange();
        break;
      case UnitType.BombDefense:
        radius = 60;
        break;
      case UnitType.AircraftCarrier:
        radius = 35;
        break;
      case UnitType.Factory:
        radius = this.game.config().trainStationMaxRange();
        break;
      case UnitType.DefensePost:
        radius = this.game.config().defensePostRange();
        break;
      case UnitType.AtomBomb:
        radius = this.game.config().nukeMagnitudes(UnitType.AtomBomb).outer;
        break;
      case UnitType.HydrogenBomb:
        radius = this.game.config().nukeMagnitudes(UnitType.HydrogenBomb).outer;
        break;
      case UnitType.DoomsdayBunker:
        radius = 3;
        break;
      default:
        return null;
    }
    circle
      .circle(0, 0, radius)
      .stroke({ width: 1, color: 0xffffff, alpha: 0.2 });
    parentContainer.addChild(circle);
    parentContainer.position.set(pos.x, pos.y);
    parentContainer.scale.set(this.transformHandler.scale);
    stage.addChild(parentContainer);
    return parentContainer;
  }

  private getImageColored(
    image: HTMLImageElement,
    color: string,
  ): HTMLCanvasElement {
    const imageCanvas = document.createElement("canvas");
    imageCanvas.width = image.width;
    imageCanvas.height = image.height;
    const ctx = imageCanvas.getContext("2d")!;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, imageCanvas.width, imageCanvas.height);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(image, 0, 0);
    return imageCanvas;
  }

  // Removes the white background from a PNG (flood-fill from edges) and
  // optionally tints grey pixels to the given territory color.
  // Works even on images with no alpha channel (RGB-only PNGs).
  private removeBackground(
    image: HTMLImageElement,
    territoryColor?: string,
  ): HTMLCanvasElement {
    const canvas = document.createElement("canvas");
    const w = image.width;
    const h = image.height;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const imageData = ctx.getImageData(0, 0, w, h);
    const { data } = imageData;

    // Sample background color from the top-left corner
    const bgR = data[0];
    const bgG = data[1];
    const bgB = data[2];
    const THRESH = 35; // per-channel tolerance

    const isBackground = (pixIdx: number): boolean => {
      return (
        data[pixIdx + 3] > 10 && // not already transparent
        Math.abs(data[pixIdx] - bgR) <= THRESH &&
        Math.abs(data[pixIdx + 1] - bgG) <= THRESH &&
        Math.abs(data[pixIdx + 2] - bgB) <= THRESH
      );
    };

    const visited = new Uint8Array(w * h);
    const stack: number[] = [];

    // Seed every border pixel that matches the background color
    for (let x = 0; x < w; x++) {
      [x, (h - 1) * w + x].forEach((idx) => {
        if (!visited[idx] && isBackground(idx * 4)) {
          visited[idx] = 1;
          stack.push(idx);
        }
      });
    }
    for (let y = 1; y < h - 1; y++) {
      [y * w, y * w + w - 1].forEach((idx) => {
        if (!visited[idx] && isBackground(idx * 4)) {
          visited[idx] = 1;
          stack.push(idx);
        }
      });
    }

    // 4-connected flood fill — make background pixels transparent
    while (stack.length > 0) {
      const idx = stack.pop()!;
      data[idx * 4 + 3] = 0;
      const x = idx % w;
      const y = Math.floor(idx / w);
      const neighbors: number[] = [];
      if (x > 0) neighbors.push(idx - 1);
      if (x < w - 1) neighbors.push(idx + 1);
      if (y > 0) neighbors.push(idx - w);
      if (y < h - 1) neighbors.push(idx + w);
      for (const n of neighbors) {
        if (!visited[n] && isBackground(n * 4)) {
          visited[n] = 1;
          stack.push(n);
        }
      }
    }

    // Tint grey pixels with the territory color, preserving luminance
    if (territoryColor) {
      // Parse territory color into RGB using a tiny off-screen canvas
      const tmp = document.createElement("canvas");
      tmp.width = tmp.height = 1;
      const tCtx = tmp.getContext("2d")!;
      tCtx.fillStyle = territoryColor;
      tCtx.fillRect(0, 0, 1, 1);
      const tPx = tCtx.getImageData(0, 0, 1, 1).data;
      const tR = tPx[0];
      const tG = tPx[1];
      const tB = tPx[2];

      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue; // skip transparent
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        // Detect grey: all channels close to each other (low saturation)
        const cMax = Math.max(r, g, b);
        const cMin = Math.min(r, g, b);
        const saturation = cMax === 0 ? 0 : (cMax - cMin) / cMax;
        if (saturation < 0.22) {
          // Scale territory color by relative luminance of the grey pixel
          const lum = (r + g + b) / (3 * 255);
          data[i] = Math.round(tR * lum);
          data[i + 1] = Math.round(tG * lum);
          data[i + 2] = Math.round(tB * lum);
        }
      }
    }

    ctx.putImageData(imageData, 0, 0);
    return canvas;
  }
}
