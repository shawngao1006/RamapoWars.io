import { EventBus, GameEvent } from "../core/EventBus";
import { UnitType } from "../core/game/Game";
import { UnitView } from "../core/game/GameView";
import { UserSettings } from "../core/game/UserSettings";
import { UIState } from "./graphics/UIState";
import { ReplaySpeedMultiplier } from "./utilities/ReplaySpeedMultiplier";

export class MouseUpEvent implements GameEvent {
  constructor(
    public readonly x: number,
    public readonly y: number,
    public readonly shiftKey = false,
  ) {}
}

export class MouseOverEvent implements GameEvent {
  constructor(
    public readonly x: number,
    public readonly y: number,
  ) {}
}

/**
 * Event emitted when a unit is selected or deselected
 */
export class UnitSelectionEvent implements GameEvent {
  constructor(
    public readonly unit: UnitView | null,
    public readonly isSelected: boolean,
  ) {}
}

export class MouseDownEvent implements GameEvent {
  constructor(
    public readonly x: number,
    public readonly y: number,
  ) {}
}

export class MouseMoveEvent implements GameEvent {
  constructor(
    public readonly x: number,
    public readonly y: number,
  ) {}
}

export class ContextMenuEvent implements GameEvent {
  constructor(
    public readonly x: number,
    public readonly y: number,
  ) {}
}

export class ZoomEvent implements GameEvent {
  constructor(
    public readonly x: number,
    public readonly y: number,
    public readonly delta: number,
  ) {}
}

export class DragEvent implements GameEvent {
  constructor(
    public readonly deltaX: number,
    public readonly deltaY: number,
  ) {}
}

export class AlternateViewEvent implements GameEvent {
  constructor(public readonly alternateView: boolean) {}
}

export class CloseViewEvent implements GameEvent {}

export class RefreshGraphicsEvent implements GameEvent {}

export class TogglePerformanceOverlayEvent implements GameEvent {}

export class ToggleStructureEvent implements GameEvent {
  constructor(public readonly structureTypes: UnitType[] | null) {}
}

export class ShowBuildMenuEvent implements GameEvent {
  constructor(
    public readonly x: number,
    public readonly y: number,
  ) {}
}
export class ShowEmojiMenuEvent implements GameEvent {
  constructor(
    public readonly x: number,
    public readonly y: number,
  ) {}
}

export class DoBoatAttackEvent implements GameEvent {}

export class DoGroundAttackEvent implements GameEvent {}

export class AirportSelectEvent implements GameEvent {
  constructor(
    public readonly unitId: number | null,
  ) {}
}

export class VehicleFactorySelectEvent implements GameEvent {
  constructor(
    public readonly unitId: number | null,
  ) {}
}

export class AircraftCarrierSelectEvent implements GameEvent {
  constructor(
    public readonly unitId: number | null,
  ) {}
}

export class AttackRatioEvent implements GameEvent {
  constructor(public readonly attackRatio: number) {}
}

export class ReplaySpeedChangeEvent implements GameEvent {
  constructor(public readonly replaySpeedMultiplier: ReplaySpeedMultiplier) {}
}

export class CenterCameraEvent implements GameEvent {
  constructor() {}
}

export class BoxSelectEvent implements GameEvent {
  constructor(
    public readonly startX: number,
    public readonly startY: number,
    public readonly endX: number,
    public readonly endY: number,
  ) {}
}

export class FocusCameraEvent implements GameEvent {
  constructor() {}
}

export class AutoUpgradeEvent implements GameEvent {
  constructor(
    public readonly x: number,
    public readonly y: number,
  ) {}
}

export class CheatCodeActivatedEvent implements GameEvent {
  constructor(public readonly code: string) {}
}

export class BotAllianceDebugEvent implements GameEvent {}

export class InputHandler {
  private lastPointerX = 0;
  private lastPointerY = 0;

  private lastPointerDownX = 0;
  private lastPointerDownY = 0;

  private readonly pointers: Map<number, PointerEvent> = new Map();

  private lastPinchDistance = 0;

  private pointerDown = false;

  private alternateView = false;

  private moveInterval: NodeJS.Timeout | null = null;
  private readonly activeKeys = new Set<string>();
  private keybinds: Record<string, string> = {};

  private middleMouseDown = false;
  private middleMouseHoldTimeout: NodeJS.Timeout | null = null;
  private middleMouseRepeatInterval: NodeJS.Timeout | null = null;
  private lastMiddleMousePosition: { x: number; y: number } | null = null;

  private isDragSelecting = false;
  private selectionDiv: HTMLDivElement | null = null;
  private cheatBuffer = "";
  private static readonly CHEAT_CODES = ["whatthesigma"];

  private readonly PAN_SPEED = 8;
  private readonly ZOOM_SPEED = 16;
  private readonly MIDDLE_MOUSE_MACRO_DELAY_MS = 300;
  private middleMouseMacroFrequencyMs = 0; // sets later in setMacroCooldown from ClientGameRunner

  private readonly userSettings: UserSettings = new UserSettings();

  constructor(
    public uiState: UIState,
    private readonly canvas: HTMLCanvasElement,
    private readonly eventBus: EventBus,
  ) {}

  initialize() {
    let saved: Record<string, string> = {};
    try {
      const parsed = JSON.parse(
        localStorage.getItem("settings.keybinds") ?? "{}",
      );
      // flatten { key: {key, value} } → { key: value } and accept legacy string values
      saved = Object.fromEntries(
        (Object.entries(parsed as Record<string, unknown>)
          .map(([k, v]): [string, string | undefined] => {
            if (v && typeof v === "object" && "value" in v) {
              return [k, (v as { value: string }).value];
            }
            if (typeof v === "string") return [k, v];
            return [k, undefined];
          })
          .filter((entry): entry is [string, string] => typeof entry[1] === "string")),
      );
    } catch (e) {
      console.warn("Invalid keybinds JSON:", e);
    }

    this.keybinds = {
      toggleView: "Space",
      centerCamera: "KeyC",
      moveUp: "KeyW",
      moveDown: "KeyS",
      moveLeft: "KeyA",
      moveRight: "KeyD",
      zoomOut: "KeyQ",
      zoomIn: "KeyE",
      attackRatioDown: "KeyT",
      attackRatioUp: "KeyY",
      boatAttack: "KeyB",
      groundAttack: "KeyG",
      modifierKey: "ControlLeft",
      altKey: "AltLeft",
      buildCity: "Digit1",
      buildFactory: "Digit2",
      buildPort: "Digit3",
      buildDefensePost: "Digit4",
      buildMissileSilo: "Digit5",
      buildSamLauncher: "Digit6",
      buildWarship: "Digit7",
      buildAtomBomb: "Digit8",
      buildHydrogenBomb: "Digit9",
      buildMIRV: "Digit0",
      buildAirport: "KeyF",
      buildBombDefense: "KeyN",
      buildVehicleFactory: "KeyV",
      buildAircraftCarrier: "KeyK",
      buildDoomsdayBunker: "KeyL",
      buildDoomsdayBomb: "KeyM",
      buildTemple: "KeyH",
      ...saved,
    };

    // Mac users might have different keybinds
    const isMac = navigator.userAgent.includes("Mac");
    if (isMac) {
      this.keybinds.modifierKey = "MetaLeft"; // Use Command key on Mac
    }

    this.canvas.addEventListener("pointerdown", (e) => this.onPointerDown(e));
    window.addEventListener("pointerup", (e) => this.onPointerUp(e));
    this.canvas.addEventListener(
      "wheel",
      (e) => {
        this.onScroll(e);
        this.onShiftScroll(e);
        e.preventDefault();
      },
      { passive: false },
    );
    window.addEventListener("pointermove", this.onPointerMove.bind(this));
    this.canvas.addEventListener("contextmenu", (e) => this.onContextMenu(e));
    window.addEventListener("mousemove", (e) => {
      if (e.movementX || e.movementY) {
        this.eventBus.emit(new MouseMoveEvent(e.clientX, e.clientY));
      }
      // Track mouse position during middle mouse hold for macro
      if (this.middleMouseDown) {
        this.lastMiddleMousePosition = { x: e.clientX, y: e.clientY };
      }
    });
    this.pointers.clear();

    this.moveInterval = setInterval(() => {
      let deltaX = 0;
      let deltaY = 0;

      // Skip if shift is held down
      if (
        this.activeKeys.has("ShiftLeft") ||
        this.activeKeys.has("ShiftRight")
      ) {
        return;
      }

      if (
        this.activeKeys.has(this.keybinds.moveUp) ||
        this.activeKeys.has("ArrowUp")
      )
        deltaY += this.PAN_SPEED;
      if (
        this.activeKeys.has(this.keybinds.moveDown) ||
        this.activeKeys.has("ArrowDown")
      )
        deltaY -= this.PAN_SPEED;
      if (
        this.activeKeys.has(this.keybinds.moveLeft) ||
        this.activeKeys.has("ArrowLeft")
      )
        deltaX += this.PAN_SPEED;
      if (
        this.activeKeys.has(this.keybinds.moveRight) ||
        this.activeKeys.has("ArrowRight")
      )
        deltaX -= this.PAN_SPEED;

      if (deltaX || deltaY) {
        this.eventBus.emit(new DragEvent(deltaX, deltaY));
      }

      const cx = window.innerWidth / 2;
      const cy = window.innerHeight / 2;

      if (
        this.activeKeys.has(this.keybinds.zoomOut) ||
        this.activeKeys.has("Minus")
      ) {
        this.eventBus.emit(new ZoomEvent(cx, cy, this.ZOOM_SPEED));
      }
      if (
        this.activeKeys.has(this.keybinds.zoomIn) ||
        this.activeKeys.has("Equal")
      ) {
        this.eventBus.emit(new ZoomEvent(cx, cy, -this.ZOOM_SPEED));
      }
    }, 16);

    window.addEventListener("keydown", (e) => {
      if (e.code === this.keybinds.toggleView) {
        e.preventDefault();
        if (!this.alternateView) {
          this.alternateView = true;
          this.eventBus.emit(new AlternateViewEvent(true));
        }
      }

      if (e.code === "Escape") {
        e.preventDefault();
        this.eventBus.emit(new CloseViewEvent());
        this.uiState.ghostStructure = null;
      }

      if (
        [
          this.keybinds.moveUp,
          this.keybinds.moveDown,
          this.keybinds.moveLeft,
          this.keybinds.moveRight,
          this.keybinds.zoomOut,
          this.keybinds.zoomIn,
          "ArrowUp",
          "ArrowLeft",
          "ArrowDown",
          "ArrowRight",
          "Minus",
          "Equal",
          this.keybinds.attackRatioDown,
          this.keybinds.attackRatioUp,
          this.keybinds.centerCamera,
          "ControlLeft",
          "ControlRight",
          "ShiftLeft",
          "ShiftRight",
        ].includes(e.code)
      ) {
        this.activeKeys.add(e.code);
      }
    });
    window.addEventListener("keyup", (e) => {
      if (e.code === this.keybinds.toggleView) {
        e.preventDefault();
        this.alternateView = false;
        this.eventBus.emit(new AlternateViewEvent(false));
      }

      if (e.key.toLowerCase() === "r" && e.altKey && !e.ctrlKey) {
        e.preventDefault();
        this.eventBus.emit(new RefreshGraphicsEvent());
      }

      if (e.code === this.keybinds.boatAttack) {
        e.preventDefault();
        this.eventBus.emit(new DoBoatAttackEvent());
      }

      if (e.code === this.keybinds.groundAttack) {
        e.preventDefault();
        this.eventBus.emit(new DoGroundAttackEvent());
      }

      if (e.code === this.keybinds.attackRatioDown) {
        e.preventDefault();
        this.eventBus.emit(new AttackRatioEvent(-10));
      }

      if (e.code === this.keybinds.attackRatioUp) {
        e.preventDefault();
        this.eventBus.emit(new AttackRatioEvent(10));
      }

      if (e.code === this.keybinds.centerCamera) {
        e.preventDefault();
        this.eventBus.emit(new CenterCameraEvent());
      }

      if (e.code === this.keybinds.buildCity) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.City;
      }

      if (e.code === this.keybinds.buildFactory) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.Factory;
      }

      if (e.code === this.keybinds.buildPort) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.Port;
      }

      if (e.code === this.keybinds.buildDefensePost) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.DefensePost;
      }

      if (e.code === this.keybinds.buildMissileSilo) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.MissileSilo;
      }

      if (e.code === this.keybinds.buildSamLauncher) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.SAMLauncher;
      }

      if (e.code === this.keybinds.buildAtomBomb) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.AtomBomb;
      }

      if (e.code === this.keybinds.buildHydrogenBomb) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.HydrogenBomb;
      }

      if (e.code === this.keybinds.buildWarship) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.Warship;
      }

      if (e.code === this.keybinds.buildMIRV) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.MIRV;
      }

      if (e.code === this.keybinds.buildAirport) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.Airport;
      }

      if (e.code === this.keybinds.buildBombDefense) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.BombDefense;
      }

      if (e.code === this.keybinds.buildVehicleFactory) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.VehicleFactory;
      }

      if (e.code === this.keybinds.buildAircraftCarrier) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.AircraftCarrier;
      }

      if (e.code === this.keybinds.buildDoomsdayBunker) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.DoomsdayBunker;
      }

      if (e.code === this.keybinds.buildDoomsdayBomb) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.DoomsdayBomb;
      }

      if (e.code === this.keybinds.buildTemple) {
        e.preventDefault();
        this.uiState.ghostStructure = UnitType.Temple;
      }

      // Shift-D to toggle performance overlay
      if (e.code === "KeyD" && e.shiftKey) {
        e.preventDefault();
        console.log("TogglePerformanceOverlayEvent");
        this.eventBus.emit(new TogglePerformanceOverlayEvent());
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        this.cheatBuffer = (this.cheatBuffer + e.key).slice(-20);
        if (this.cheatBuffer.endsWith("whatthehell")) {
          this.cheatBuffer = "";
          this.eventBus.emit(new BotAllianceDebugEvent());
        } else {
          for (const code of InputHandler.CHEAT_CODES) {
            if (this.cheatBuffer.endsWith(code)) {
              this.cheatBuffer = "";
              this.eventBus.emit(new CheatCodeActivatedEvent(code));
              break;
            }
          }
        }
      }

      this.activeKeys.delete(e.code);
    });
  }

  private onPointerDown(event: PointerEvent) {
    if (event.button === 1) {
      event.preventDefault();
      this.eventBus.emit(new AutoUpgradeEvent(event.clientX, event.clientY));

      this.middleMouseDown = true;
      this.lastMiddleMousePosition = { x: event.clientX, y: event.clientY };

      // Start timer: after delay, begin sending AutoUpgradeEvent at frequency
      this.middleMouseHoldTimeout = setTimeout(() => {
        if (this.middleMouseDown && this.lastMiddleMousePosition) {
          // Emit first event immediately when hold threshold is reached
          this.eventBus.emit(
            new AutoUpgradeEvent(
              this.lastMiddleMousePosition.x,
              this.lastMiddleMousePosition.y,
            ),
          );

          // Then start repeating at specified frequency
          this.middleMouseRepeatInterval = setInterval(() => {
            if (this.middleMouseDown && this.lastMiddleMousePosition) {
              this.eventBus.emit(
                new AutoUpgradeEvent(
                  this.lastMiddleMousePosition.x,
                  this.lastMiddleMousePosition.y,
                ),
              );
            } else {
              this.cleanupMiddleMouseMacro();
            }
          }, this.middleMouseMacroFrequencyMs);
        }
      }, this.MIDDLE_MOUSE_MACRO_DELAY_MS);
      return;
    }

    if (event.button > 0) {
      return;
    }

    this.pointerDown = true;
    this.pointers.set(event.pointerId, event);

    if (this.pointers.size === 1) {
      this.lastPointerX = event.clientX;
      this.lastPointerY = event.clientY;

      this.lastPointerDownX = event.clientX;
      this.lastPointerDownY = event.clientY;

      this.eventBus.emit(new MouseDownEvent(event.clientX, event.clientY));
    } else if (this.pointers.size === 2) {
      this.lastPinchDistance = this.getPinchDistance();
    }
  }

  onPointerUp(event: PointerEvent) {
    if (event.button === 1) {
      event.preventDefault();
      this.cleanupMiddleMouseMacro();
      return;
    }

    if (event.button > 0) {
      return;
    }
    this.pointerDown = false;
    this.pointers.clear();

    // End drag-select mode
    if (this.isDragSelecting) {
      this.eventBus.emit(
        new BoxSelectEvent(
          this.lastPointerDownX,
          this.lastPointerDownY,
          event.clientX,
          event.clientY,
        ),
      );
      this.destroySelectionBox();
      return;
    }

    if (this.isModifierKeyPressed(event)) {
      this.eventBus.emit(new ShowBuildMenuEvent(event.clientX, event.clientY));
      return;
    }
    if (this.isAltKeyPressed(event)) {
      this.eventBus.emit(new ShowEmojiMenuEvent(event.clientX, event.clientY));
      return;
    }

    const dist =
      Math.abs(event.x - this.lastPointerDownX) +
      Math.abs(event.y - this.lastPointerDownY);
    if (dist < 10) {
      if (event.pointerType === "touch") {
        this.eventBus.emit(new ContextMenuEvent(event.clientX, event.clientY));
        event.preventDefault();
        return;
      }

      if (!this.userSettings.leftClickOpensMenu() || event.shiftKey || this.uiState.ghostStructure !== null) {
        this.eventBus.emit(new MouseUpEvent(event.x, event.y, event.shiftKey));
      } else {
        this.eventBus.emit(new ContextMenuEvent(event.clientX, event.clientY));
      }
    }
  }

  private onScroll(event: WheelEvent) {
    if (!event.shiftKey) {
      const realCtrl =
        this.activeKeys.has("ControlLeft") ||
        this.activeKeys.has("ControlRight");
      const ratio = event.ctrlKey && !realCtrl ? 10 : 1; // Compensate pinch-zoom low sensitivity
      this.eventBus.emit(new ZoomEvent(event.x, event.y, event.deltaY * ratio));
    }
  }

  private onShiftScroll(event: WheelEvent) {
    if (event.shiftKey) {
      const scrollValue = event.deltaY === 0 ? event.deltaX : event.deltaY;
      const ratio = scrollValue > 0 ? -10 : 10;
      this.eventBus.emit(new AttackRatioEvent(ratio));
    }
  }

  private createSelectionBox() {
    if (this.selectionDiv) return;
    const div = document.createElement("div");
    div.style.cssText = [
      "position:fixed",
      "pointer-events:none",
      "z-index:9999",
      "border:2px solid rgba(80,255,80,0.9)",
      "background:rgba(80,255,80,0.08)",
      "box-sizing:border-box",
    ].join(";");
    document.body.appendChild(div);
    this.selectionDiv = div;
  }

  private updateSelectionBox(x1: number, y1: number, x2: number, y2: number) {
    if (!this.selectionDiv) return;
    const left = Math.min(x1, x2);
    const top = Math.min(y1, y2);
    const width = Math.abs(x2 - x1);
    const height = Math.abs(y2 - y1);
    this.selectionDiv.style.left = `${left}px`;
    this.selectionDiv.style.top = `${top}px`;
    this.selectionDiv.style.width = `${width}px`;
    this.selectionDiv.style.height = `${height}px`;
  }

  private destroySelectionBox() {
    if (this.selectionDiv) {
      this.selectionDiv.remove();
      this.selectionDiv = null;
    }
    this.isDragSelecting = false;
  }

  private onPointerMove(event: PointerEvent) {
    if (event.button === 1 || this.middleMouseDown) {
      if (this.middleMouseDown) {
        this.lastMiddleMousePosition = { x: event.clientX, y: event.clientY };
      }
      event.preventDefault();
      return;
    }

    if (event.button > 0) {
      return;
    }

    this.pointers.set(event.pointerId, event);

    if (!this.pointerDown) {
      this.eventBus.emit(new MouseOverEvent(event.clientX, event.clientY));
      return;
    }

    if (this.pointers.size === 1) {
      // Check for Shift+drag to enter drag-select mode
      const shiftHeld =
        event.shiftKey ||
        this.activeKeys.has("ShiftLeft") ||
        this.activeKeys.has("ShiftRight");

      if (!this.isDragSelecting && shiftHeld) {
        const dist =
          Math.abs(event.clientX - this.lastPointerDownX) +
          Math.abs(event.clientY - this.lastPointerDownY);
        if (dist > 5) {
          this.isDragSelecting = true;
          this.createSelectionBox();
        }
      }

      if (this.isDragSelecting) {
        this.updateSelectionBox(
          this.lastPointerDownX,
          this.lastPointerDownY,
          event.clientX,
          event.clientY,
        );
        this.lastPointerX = event.clientX;
        this.lastPointerY = event.clientY;
        return; // Don't pan while drag-selecting
      }

      const deltaX = event.clientX - this.lastPointerX;
      const deltaY = event.clientY - this.lastPointerY;

      this.eventBus.emit(new DragEvent(deltaX, deltaY));

      this.lastPointerX = event.clientX;
      this.lastPointerY = event.clientY;
    } else if (this.pointers.size === 2) {
      const currentPinchDistance = this.getPinchDistance();
      const pinchDelta = currentPinchDistance - this.lastPinchDistance;

      if (Math.abs(pinchDelta) > 1) {
        const zoomCenter = this.getPinchCenter();
        this.eventBus.emit(
          new ZoomEvent(zoomCenter.x, zoomCenter.y, -pinchDelta * 2),
        );
        this.lastPinchDistance = currentPinchDistance;
      }
    }
  }

  private onContextMenu(event: MouseEvent) {
    event.preventDefault();
    if (this.uiState.ghostStructure !== null) {
      this.uiState.ghostStructure = null;
      return;
    }
    this.eventBus.emit(new ContextMenuEvent(event.clientX, event.clientY));
  }

  private getPinchDistance(): number {
    const pointerEvents = Array.from(this.pointers.values());
    const dx = pointerEvents[0].clientX - pointerEvents[1].clientX;
    const dy = pointerEvents[0].clientY - pointerEvents[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  }

  private getPinchCenter(): { x: number; y: number } {
    const pointerEvents = Array.from(this.pointers.values());
    return {
      x: (pointerEvents[0].clientX + pointerEvents[1].clientX) / 2,
      y: (pointerEvents[0].clientY + pointerEvents[1].clientY) / 2,
    };
  }

  public setMacroCooldown(cooldownMs: number): void {
    this.middleMouseMacroFrequencyMs = cooldownMs;
  }

  private cleanupMiddleMouseMacro() {
    this.middleMouseDown = false;
    if (this.middleMouseHoldTimeout !== null) {
      clearTimeout(this.middleMouseHoldTimeout);
      this.middleMouseHoldTimeout = null;
    }
    if (this.middleMouseRepeatInterval !== null) {
      clearInterval(this.middleMouseRepeatInterval);
      this.middleMouseRepeatInterval = null;
    }
    this.lastMiddleMousePosition = null;
  }

  destroy() {
    if (this.moveInterval !== null) {
      clearInterval(this.moveInterval);
    }
    this.cleanupMiddleMouseMacro();
    this.destroySelectionBox();
    this.activeKeys.clear();
  }

  isModifierKeyPressed(event: PointerEvent): boolean {
    return (
      (this.keybinds.modifierKey === "AltLeft" && event.altKey) ||
      (this.keybinds.modifierKey === "ControlLeft" && event.ctrlKey) ||
      (this.keybinds.modifierKey === "ShiftLeft" && event.shiftKey) ||
      (this.keybinds.modifierKey === "MetaLeft" && event.metaKey)
    );
  }

  isAltKeyPressed(event: PointerEvent): boolean {
    return (
      (this.keybinds.altKey === "AltLeft" && event.altKey) ||
      (this.keybinds.altKey === "ControlLeft" && event.ctrlKey) ||
      (this.keybinds.altKey === "ShiftLeft" && event.shiftKey) ||
      (this.keybinds.altKey === "MetaLeft" && event.metaKey)
    );
  }
}
