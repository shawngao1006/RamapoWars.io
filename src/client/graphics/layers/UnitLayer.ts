import { colord, Colord } from "colord";
import { EventBus } from "../../../core/EventBus";
import { Theme } from "../../../core/configuration/Config";
import { UnitType } from "../../../core/game/Game";
import { TileRef } from "../../../core/game/GameMap";
import { GameView, UnitView } from "../../../core/game/GameView";
import { BezenhamLine } from "../../../core/utilities/Line";
import {
  AirportSelectEvent,
  AlternateViewEvent,
  BoxSelectEvent,
  ContextMenuEvent,
  MouseUpEvent,
  UnitSelectionEvent,
  VehicleFactorySelectEvent,
} from "../../InputHandler";
import {
  MoveAircraftCarrierIntentEvent,
  MoveAirWarshipIntentEvent,
  MovePlaneIntentEvent,
  MoveWarshipIntentEvent,
  MoveTankIntentEvent,
} from "../../Transport";
import { TransformHandler } from "../TransformHandler";
import { UIState } from "../UIState";
import { Layer } from "./Layer";

import { GameUpdateType } from "../../../core/game/GameUpdates";
import {
  getColoredSprite,
  isSpriteReady,
  loadAllSprites,
} from "../SpriteLoader";

enum Relationship {
  Self,
  Ally,
  Enemy,
}

export class UnitLayer implements Layer {
  private canvas: HTMLCanvasElement;
  private context: CanvasRenderingContext2D;
  private transportShipTrailCanvas: HTMLCanvasElement;
  private unitTrailContext: CanvasRenderingContext2D;

  private readonly unitToTrail = new Map<UnitView, TileRef[]>();

  private readonly theme: Theme;

  private alternateView = false;

  private readonly oldShellTile = new Map<UnitView, TileRef>();

  private readonly planeAngles = new Map<number, number>();
  private readonly tankAngles = new Map<number, number>();
  private readonly tankTargetAngles = new Map<number, number>();

  private airCanvas: HTMLCanvasElement;
  private airContext: CanvasRenderingContext2D;

  private readonly transformHandler: TransformHandler;

  // Selected unit property as suggested in the review comment
  private selectedUnit: UnitView | null = null;

  // Multi-select: tanks selected via drag box
  private selectedUnits: UnitView[] = [];

  // Configuration for unit selection
  private readonly WARSHIP_SELECTION_RADIUS = 10; // Radius in game cells for warship selection hit zone
  private readonly TANK_SELECTION_RADIUS = 3; // Smaller hit zone for tanks to avoid blocking clicks
  private readonly PLANE_SELECTION_RADIUS = 3; // Smaller hit zone for planes to avoid blocking clicks

  constructor(
    private readonly game: GameView,
    private readonly eventBus: EventBus,
    transformHandler: TransformHandler,
    private readonly uiState?: UIState,
  ) {
    this.theme = game.config().theme();
    this.transformHandler = transformHandler;
  }

  shouldTransform(): boolean {
    return true;
  }

  tick() {
    // Always include ALL active units so no unit can be permanently erased by
    // another unit's clearRect (e.g. warship passing over carrier's position).
    const activeIds = this.game.units().map((unit) => unit.id());
    // Also include units that changed this tick (includes just-deactivated units
    // such as trains stopping, missiles landing, nukes finishing) so their
    // sprites are cleared from the canvas when they disappear.
    const changedIds =
      this.game
        .updatesSinceLastTick()
        ?.[GameUpdateType.Unit]?.map((u) => u.id) ?? [];
    const allIds = [...new Set([...activeIds, ...changedIds])];
    this.updateUnitsSprites(allIds);
    this.redrawAllAirUnits();
  }

  init() {
    this.eventBus.on(AlternateViewEvent, (e) => this.onAlternativeViewEvent(e));
    this.eventBus.on(MouseUpEvent, (e) => this.onMouseUp(e));
    this.eventBus.on(ContextMenuEvent, (e) => this.onContextMenu(e));
    this.eventBus.on(UnitSelectionEvent, (e) => this.onUnitSelectionChange(e));
    this.eventBus.on(BoxSelectEvent, (e) => this.onBoxSelect(e));
    this.redraw();

    loadAllSprites();
  }

  /**
   * Find player-owned warships near the given cell within a configurable radius
   * @param cell The cell to check
   * @returns Array of player's warships in range, sorted by distance (closest first)
   */
  private findWarshipsNearCell(cell: { x: number; y: number }): UnitView[] {
    if (!this.game.isValidCoord(cell.x, cell.y)) {
      // The cell coordinate were invalid (user probably clicked outside the map), therefore no warships can be found
      return [];
    }
    const clickRef = this.game.ref(cell.x, cell.y);

    // Only select warships owned by the player
    return this.game
      .units(UnitType.Warship)
      .filter(
        (unit) =>
          unit.isActive() &&
          unit.owner() === this.game.myPlayer() && // Only allow selecting own warships
          this.game.manhattanDist(unit.tile(), clickRef) <=
            this.WARSHIP_SELECTION_RADIUS,
      )
      .sort((a, b) => {
        // Sort by distance (closest first)
        const distA = this.game.manhattanDist(a.tile(), clickRef);
        const distB = this.game.manhattanDist(b.tile(), clickRef);
        return distA - distB;
      });
  }

  private sendPlaneMovement(unit: UnitView, clickRef: TileRef) {
    console.log(`[Plane] sendPlaneMovement: unitId=${unit.id()} type=${unit.type()} tile=${clickRef}`);
    if (this.uiState) {
      this.uiState.suppressNextClick = true;
    }
    if (unit.type() === UnitType.AirWarship) {
      this.eventBus.emit(new MoveAirWarshipIntentEvent(unit.id(), clickRef));
    } else {
      this.eventBus.emit(new MovePlaneIntentEvent(unit.id(), clickRef));
    }
    this.eventBus.emit(new UnitSelectionEvent(unit, false));
  }

  private isAirUnit(type: UnitType): boolean {
    return (
      type === UnitType.FighterPlane ||
      type === UnitType.BomberPlane ||
      type === UnitType.AirWarship
    );
  }

  private isGroundUnit(type: UnitType): boolean {
    return type === UnitType.LightTank || type === UnitType.HeavyTank;
  }

  private isCarrier(type: UnitType): boolean {
    return type === UnitType.AircraftCarrier;
  }

  private findCarriersNearCell(cell: { x: number; y: number }): UnitView[] {
    if (!this.game.myPlayer()) return [];
    if (!this.game.isValidCoord(cell.x, cell.y)) return [];
    const clickRef = this.game.ref(cell.x, cell.y);
    return this.game
      .units(UnitType.AircraftCarrier)
      .filter(
        (unit) =>
          unit.isActive() &&
          unit.owner() === this.game.myPlayer() &&
          this.game.manhattanDist(unit.tile(), clickRef) <=
            this.WARSHIP_SELECTION_RADIUS,
      )
      .sort((a, b) => {
        const distA = this.game.manhattanDist(a.tile(), clickRef);
        const distB = this.game.manhattanDist(b.tile(), clickRef);
        return distA - distB;
      });
  }

  private findNearestAirportToUnit(unit: UnitView): UnitView | undefined {
    const myPlayer = this.game.myPlayer();
    if (!myPlayer) return undefined;
    const airports = this.game
      .units(UnitType.Airport)
      .filter((a) => a.isActive() && a.owner() === myPlayer);
    if (airports.length === 0) return undefined;
    return airports.sort(
      (a, b) =>
        this.game.manhattanDist(a.tile(), unit.tile()) -
        this.game.manhattanDist(b.tile(), unit.tile()),
    )[0];
  }

  private onContextMenu(event: ContextMenuEvent) {
    const cell = this.transformHandler.screenToWorldCoordinates(
      event.x,
      event.y,
    );

    // If a carrier is selected, deselect it and open the carrier plane-buy UI
    if (this.selectedUnit && this.isCarrier(this.selectedUnit.type())) {
      const carrier = this.selectedUnit;
      this.eventBus.emit(new UnitSelectionEvent(this.selectedUnit, false));
      if (this.uiState) this.uiState.suppressNextClick = true;
      if (this.uiState) this.uiState.suppressNextContextMenu = true;
      this.eventBus.emit(new AirportSelectEvent(carrier.id()));
      return;
    }

    if (!this.selectedUnit) {
      // Right-click carrier → open carrier plane-buy UI (planes spawn on carrier)
      const nearbyCarriers = this.findCarriersNearCell(cell);
      if (nearbyCarriers.length > 0) {
        if (this.uiState) this.uiState.suppressNextClick = true;
        if (this.uiState) this.uiState.suppressNextContextMenu = true;
        this.eventBus.emit(new AirportSelectEvent(nearbyCarriers[0].id()));
        return;
      }

      const nearbyPlanes = this.findPlanesNearCell(cell);
      if (nearbyPlanes.length > 0) {
        const plane = nearbyPlanes[0];
        this.eventBus.emit(new UnitSelectionEvent(plane, true));
        this.sendPlaneMovement(plane, plane.tile());
      }
      return;
    }

    const unitType = this.selectedUnit.type();
    console.log(`[Plane] onContextMenu: selectedUnit=${unitType} id=${this.selectedUnit.id()} validCoord=${this.game.isValidCoord(cell.x, cell.y)}`);
    if (!this.isAirUnit(unitType)) return;
    if (!this.game.isValidCoord(cell.x, cell.y)) {
      this.eventBus.emit(new UnitSelectionEvent(this.selectedUnit, false));
      return;
    }
    const clickRef = this.game.ref(cell.x, cell.y);
    this.sendPlaneMovement(this.selectedUnit, clickRef);
  }

  private onMouseUp(event: MouseUpEvent) {
    // If an HTML overlay button set suppressNextClick, skip game processing entirely.
    // ClientGameRunner will clear the flag after also skipping its handler.
    if (this.uiState?.suppressNextClick) {
      return;
    }

    // Convert screen coordinates to world coordinates
    const cell = this.transformHandler.screenToWorldCoordinates(
      event.x,
      event.y,
    );

    const shiftHeld = event.shiftKey;

    // Shift+click: add nearby planes or tanks to the multi-select group (don't move yet)
    if (shiftHeld && !this.selectedUnit) {
      const nearbyPlanes = this.findPlanesNearCell(cell);
      const nearbyTanks = this.findTanksNearCell(cell);
      const toAdd = nearbyPlanes.length > 0 ? nearbyPlanes[0] : (nearbyTanks.length > 0 ? nearbyTanks[0] : null);
      if (toAdd) {
        if (!this.selectedUnits.includes(toAdd)) {
          this.selectedUnits.push(toAdd);
        }
        if (this.uiState) this.uiState.suppressNextClick = true;
        return;
      }
    }

    // Multi-select: send all box/shift-selected units to clicked tile
    if (this.selectedUnits.length > 0 && !shiftHeld) {
      if (this.game.isValidCoord(cell.x, cell.y)) {
        const clickRef = this.game.ref(cell.x, cell.y);
        if (this.uiState) this.uiState.suppressNextClick = true;
        for (const unit of this.selectedUnits) {
          if (!unit.isActive() || unit.owner() !== this.game.myPlayer()) continue;
          if (this.isAirUnit(unit.type())) {
            if (unit.type() === UnitType.AirWarship) {
              this.eventBus.emit(new MoveAirWarshipIntentEvent(unit.id(), clickRef));
            } else {
              this.eventBus.emit(new MovePlaneIntentEvent(unit.id(), clickRef));
            }
          } else if (this.isGroundUnit(unit.type())) {
            if (!this.game.isOcean(clickRef)) {
              this.eventBus.emit(new MoveTankIntentEvent(unit.id(), clickRef));
            }
          }
        }
      }
      const prevSelected = this.selectedUnits.slice();
      this.selectedUnits = [];
      this.updateUnitsSprites(prevSelected.map((t) => t.id()));
      return;
    }

    // Find warships near this cell, sorted by distance
    const nearbyWarships = this.findWarshipsNearCell(cell);
    const nearbyPlanes = this.findPlanesNearCell(cell);
    const nearbyAirports = this.findAirportsNearCell(cell);
    const nearbyTanks = this.findTanksNearCell(cell);
    const nearbyFactories = this.findVehicleFactoriesNearCell(cell);
    const nearbyCarriers = this.findCarriersNearCell(cell);

    if (this.selectedUnit) {
      // Only send move command if the click is within map bounds
      if (this.game.isValidCoord(cell.x, cell.y)) {
        const clickRef = this.game.ref(cell.x, cell.y);
        const unitType = this.selectedUnit.type();
        if (this.isAirUnit(unitType)) {
          // Air units can move anywhere — suppress troop attack on this click
          this.sendPlaneMovement(this.selectedUnit, clickRef);
          return;
        } else if (this.isGroundUnit(unitType)) {
          // Ground tanks can move to land tiles — suppress troop attack when actually moving
          if (!this.game.isOcean(clickRef)) {
            if (this.uiState) this.uiState.suppressNextClick = true;
            this.eventBus.emit(
              new MoveTankIntentEvent(this.selectedUnit.id(), clickRef),
            );
          }
        } else if (this.isCarrier(unitType)) {
          // Carrier can only move on ocean — suppress troop attack when actually moving
          if (this.game.isOcean(clickRef)) {
            if (this.uiState) this.uiState.suppressNextClick = true;
            this.eventBus.emit(
              new MoveAircraftCarrierIntentEvent(this.selectedUnit.id(), clickRef),
            );
          }
        } else if (this.game.isOcean(clickRef)) {
          // Warship moves to ocean — suppress troop attack
          if (this.uiState) this.uiState.suppressNextClick = true;
          this.eventBus.emit(
            new MoveWarshipIntentEvent(this.selectedUnit.id(), clickRef),
          );
        }
        // If no movement was sent (e.g. warship clicked on land), fall through so
        // ClientGameRunner can process the click normally (attack, open menus, etc.)
      }
      // Always deselect, even if click was outside the map
      this.eventBus.emit(new UnitSelectionEvent(this.selectedUnit, false));
    } else if (nearbyPlanes.length > 0) {
      // Select the closest plane and stop it at its current position (same as warship)
      const plane = nearbyPlanes[0];
      if (this.uiState) {
        this.uiState.suppressNextClick = true;
      }
      this.eventBus.emit(new UnitSelectionEvent(plane, true));
      this.eventBus.emit(new MovePlaneIntentEvent(plane.id(), plane.tile()));
    } else if (nearbyTanks.length > 0) {
      // Select the closest tank (tanks take priority over factory to avoid interception)
      const tank = nearbyTanks[0];
      if (this.uiState) this.uiState.suppressNextClick = true;
      this.eventBus.emit(new UnitSelectionEvent(tank, true));
    } else if (nearbyAirports.length > 0) {
      // Show the airport UI
      this.eventBus.emit(new AirportSelectEvent(nearbyAirports[0].id()));
    } else if (nearbyFactories.length > 0) {
      // Show the vehicle factory UI
      this.eventBus.emit(new VehicleFactorySelectEvent(nearbyFactories[0].id()));
    } else if (nearbyCarriers.length > 0) {
      // Left-click carrier → select for movement + show side panel
      const carrier = nearbyCarriers[0];
      this.eventBus.emit(new UnitSelectionEvent(carrier, true));
      this.eventBus.emit(
        new MoveAircraftCarrierIntentEvent(carrier.id(), carrier.tile()),
      );
    } else if (nearbyWarships.length > 0) {
      const clickedUnit = nearbyWarships[0];
      if (this.uiState) this.uiState.suppressNextClick = true;
      this.eventBus.emit(new UnitSelectionEvent(clickedUnit, true));
    }
  }

  private findAirportsNearCell(cell: { x: number; y: number }): UnitView[] {
    if (!this.game.myPlayer()) return [];
    if (!this.game.isValidCoord(cell.x, cell.y)) return [];
    const clickRef = this.game.ref(cell.x, cell.y);
    return this.game
      .units(UnitType.Airport)
      .filter(
        (unit) =>
          unit.isActive() &&
          unit.owner() === this.game.myPlayer() &&
          this.game.manhattanDist(unit.tile(), clickRef) <=
            this.WARSHIP_SELECTION_RADIUS,
      )
      .sort((a, b) => {
        const distA = this.game.manhattanDist(a.tile(), clickRef);
        const distB = this.game.manhattanDist(b.tile(), clickRef);
        return distA - distB;
      });
  }

  private findVehicleFactoriesNearCell(cell: { x: number; y: number }): UnitView[] {
    if (!this.game.myPlayer()) return [];
    if (!this.game.isValidCoord(cell.x, cell.y)) return [];
    const clickRef = this.game.ref(cell.x, cell.y);
    return this.game
      .units(UnitType.VehicleFactory)
      .filter(
        (unit) =>
          unit.isActive() &&
          unit.owner() === this.game.myPlayer() &&
          this.game.manhattanDist(unit.tile(), clickRef) <=
            this.WARSHIP_SELECTION_RADIUS,
      )
      .sort((a, b) => {
        const distA = this.game.manhattanDist(a.tile(), clickRef);
        const distB = this.game.manhattanDist(b.tile(), clickRef);
        return distA - distB;
      });
  }

  private findTanksNearCell(cell: { x: number; y: number }): UnitView[] {
    if (!this.game.myPlayer()) return [];
    if (!this.game.isValidCoord(cell.x, cell.y)) return [];
    const clickRef = this.game.ref(cell.x, cell.y);
    const tanks = [
      ...this.game.units(UnitType.LightTank),
      ...this.game.units(UnitType.HeavyTank),
    ];
    return tanks
      .filter(
        (unit) =>
          unit.isActive() &&
          unit.owner() === this.game.myPlayer() &&
          this.game.manhattanDist(unit.tile(), clickRef) <=
            this.TANK_SELECTION_RADIUS,
      )
      .sort((a, b) => {
        const distA = this.game.manhattanDist(a.tile(), clickRef);
        const distB = this.game.manhattanDist(b.tile(), clickRef);
        return distA - distB;
      });
  }

  private findPlanesNearCell(cell: { x: number; y: number }): UnitView[] {
    if (!this.game.myPlayer()) return [];
    if (!this.game.isValidCoord(cell.x, cell.y)) return [];
    const clickRef = this.game.ref(cell.x, cell.y);
    return this.game
      .units()
      .filter(
        (unit) =>
          this.isAirUnit(unit.type()) &&
          unit.isActive() &&
          unit.owner() === this.game.myPlayer() &&
          this.game.manhattanDist(unit.tile(), clickRef) <=
            this.PLANE_SELECTION_RADIUS,
      )
      .sort((a, b) => {
        const distA = this.game.manhattanDist(a.tile(), clickRef);
        const distB = this.game.manhattanDist(b.tile(), clickRef);
        return distA - distB;
      });
  }

  /**
   * Handle unit selection changes
   */
  private onUnitSelectionChange(event: UnitSelectionEvent) {
    if (event.isSelected) {
      this.selectedUnit = event.unit;
    } else if (this.selectedUnit === event.unit) {
      this.selectedUnit = null;
    }
  }

  /**
   * Handle drag-box selection: find all own tanks within the screen rect
   */
  private onBoxSelect(event: BoxSelectEvent) {
    const topLeft = this.transformHandler.screenToWorldCoordinates(
      event.startX,
      event.startY,
    );
    const bottomRight = this.transformHandler.screenToWorldCoordinates(
      event.endX,
      event.endY,
    );

    const minX = Math.min(topLeft.x, bottomRight.x);
    const maxX = Math.max(topLeft.x, bottomRight.x);
    const minY = Math.min(topLeft.y, bottomRight.y);
    const maxY = Math.max(topLeft.y, bottomRight.y);

    const myPlayer = this.game.myPlayer();
    if (!myPlayer) return;

    const tanks = [
      ...this.game.units(UnitType.LightTank),
      ...this.game.units(UnitType.HeavyTank),
      ...this.game.units(UnitType.FighterPlane),
      ...this.game.units(UnitType.BomberPlane),
      ...this.game.units(UnitType.AirWarship),
    ].filter((unit) => {
      if (!unit.isActive() || unit.owner() !== myPlayer) return false;
      const tx = this.game.x(unit.tile());
      const ty = this.game.y(unit.tile());
      return tx >= minX && tx <= maxX && ty >= minY && ty <= maxY;
    });

    this.selectedUnits = tanks;
    this.updateUnitsSprites(tanks.map((t) => t.id()));
  }

  /**
   * Handle unit deactivation or destruction
   * If the selected unit is removed from the game, deselect it
   */
  private handleUnitDeactivation(unit: UnitView) {
    if (this.selectedUnit === unit && !unit.isActive()) {
      this.eventBus.emit(new UnitSelectionEvent(unit, false));
    }
  }

  renderLayer(context: CanvasRenderingContext2D) {
    context.drawImage(
      this.transportShipTrailCanvas,
      -this.game.width() / 2,
      -this.game.height() / 2,
      this.game.width(),
      this.game.height(),
    );
    context.drawImage(
      this.canvas,
      -this.game.width() / 2,
      -this.game.height() / 2,
      this.game.width(),
      this.game.height(),
    );
    context.drawImage(
      this.airCanvas,
      -this.game.width() / 2,
      -this.game.height() / 2,
      this.game.width(),
      this.game.height(),
    );
  }

  onAlternativeViewEvent(event: AlternateViewEvent) {
    this.alternateView = event.alternateView;
    this.redraw();
  }

  redraw() {
    this.canvas = document.createElement("canvas");
    const context = this.canvas.getContext("2d");
    if (context === null) throw new Error("2d context not supported");
    this.context = context;
    this.transportShipTrailCanvas = document.createElement("canvas");
    const trailContext = this.transportShipTrailCanvas.getContext("2d");
    if (trailContext === null) throw new Error("2d context not supported");
    this.unitTrailContext = trailContext;
    this.airCanvas = document.createElement("canvas");
    const airCtx = this.airCanvas.getContext("2d");
    if (airCtx === null) throw new Error("2d context not supported");
    this.airContext = airCtx;

    this.canvas.width = this.game.width();
    this.canvas.height = this.game.height();
    this.transportShipTrailCanvas.width = this.game.width();
    this.transportShipTrailCanvas.height = this.game.height();
    this.airCanvas.width = this.game.width();
    this.airCanvas.height = this.game.height();

    this.updateUnitsSprites(this.game.units().map((unit) => unit.id()));

    this.unitToTrail.forEach((trail, unit) => {
      for (const t of trail) {
        this.paintCell(
          this.game.x(t),
          this.game.y(t),
          this.relationship(unit),
          unit.owner().territoryColor(),
          150,
          this.unitTrailContext,
        );
      }
    });
  }

  private updateUnitsSprites(unitIds: number[]) {
    const unitsToUpdate = unitIds
      ?.map((id) => this.game.unit(id))
      .filter((unit) => unit !== undefined);

    if (unitsToUpdate) {
      // the clearing and drawing of unit sprites need to be done in 2 passes
      // otherwise the sprite of a unit can be drawn on top of another unit
      this.clearUnitsCells(unitsToUpdate);
      this.drawUnitsCells(unitsToUpdate);
    }
  }

  private getUnitDrawSize(unitView: UnitView): number {
    if (this.isAirUnit(unitView.type())) {
      return 15; // PLANE_SIZE=14 + 1px buffer; was 21 which over-cleared adjacent units
    }
    if (unitView.type() === UnitType.LightTank) return 16;
    if (unitView.type() === UnitType.HeavyTank) return 20;
    const sprite = getColoredSprite(unitView, this.theme);
    return sprite.width;
  }

  private clearUnitsCells(unitViews: UnitView[]) {
    unitViews
      .filter(
        (unitView) =>
          isSpriteReady(unitView) &&
          !this.isAirUnit(unitView.type()) &&
          !this.isCarrier(unitView.type()),
      )
      .forEach((unitView) => {
        const drawSize = this.getUnitDrawSize(unitView);
        const clearsize = drawSize + 1;
        const lastX = this.game.x(unitView.lastTile());
        const lastY = this.game.y(unitView.lastTile());
        this.context.clearRect(
          lastX - clearsize / 2,
          lastY - clearsize / 2,
          clearsize,
          clearsize,
        );
      });
  }

  private drawUnitsCells(unitViews: UnitView[]) {
    unitViews.forEach((unitView) => {
      if (this.isAirUnit(unitView.type()) || this.isCarrier(unitView.type())) {
        if (!unitView.isActive()) {
          this.handleUnitDeactivation(unitView);
        }
        return;
      }
      this.onUnitEvent(unitView);
    });
  }

  private redrawAllAirUnits() {
    this.airContext.clearRect(0, 0, this.airCanvas.width, this.airCanvas.height);
    const airTypes = [
      UnitType.FighterPlane,
      UnitType.BomberPlane,
      UnitType.AirWarship,
    ];
    for (const type of airTypes) {
      for (const unit of this.game.units(type)) {
        if (unit.isActive()) {
          this.handlePlaneEvent(unit);
        }
      }
    }
    for (const unit of this.game.units(UnitType.AircraftCarrier)) {
      if (unit.isActive()) {
        this.handleAircraftCarrierEvent(unit);
      }
    }
  }

  private relationship(unit: UnitView): Relationship {
    const myPlayer = this.game.myPlayer();
    if (myPlayer === null) {
      return Relationship.Enemy;
    }
    if (myPlayer === unit.owner()) {
      return Relationship.Self;
    }
    if (myPlayer.isFriendly(unit.owner())) {
      return Relationship.Ally;
    }
    return Relationship.Enemy;
  }

  onUnitEvent(unit: UnitView) {
    // Check if unit was deactivated
    if (!unit.isActive()) {
      this.handleUnitDeactivation(unit);
    }

    switch (unit.type()) {
      case UnitType.TransportShip:
        this.handleBoatEvent(unit);
        break;
      case UnitType.Warship:
        this.handleWarShipEvent(unit);
        break;
      case UnitType.Shell:
        this.handleShellEvent(unit);
        break;
      case UnitType.SAMMissile:
        this.handleMissileEvent(unit);
        break;
      case UnitType.TradeShip:
        this.handleTradeShipEvent(unit);
        break;
      case UnitType.Train:
        this.handleTrainEvent(unit);
        break;
      case UnitType.MIRVWarhead:
        this.handleMIRVWarhead(unit);
        break;
      case UnitType.AtomBomb:
      case UnitType.HydrogenBomb:
      case UnitType.MIRV:
        this.handleNuke(unit);
        break;
      case UnitType.FighterPlane:
      case UnitType.BomberPlane:
      case UnitType.AirWarship:
        this.handlePlaneEvent(unit);
        break;
      case UnitType.LightTank:
      case UnitType.HeavyTank:
        this.handleTankEvent(unit);
        break;
      case UnitType.AircraftCarrier:
        this.handleAircraftCarrierEvent(unit);
        break;
    }
  }

  private handleTankEvent(unit: UnitView) {
    const TANK_SIZE = unit.type() === UnitType.HeavyTank ? 12 : 9;
    const TANK_VS_TANK_RADIUS = 8;
    if (!unit.isActive()) return;

    let sprite: HTMLCanvasElement;
    try {
      sprite = getColoredSprite(unit, this.theme);
    } catch {
      return;
    }
    if (!sprite) return;

    const x = this.game.x(unit.tile());
    const y = this.game.y(unit.tile());

    // Update facing angle when the tank moves
    const currTile = unit.tile();
    const lastTile = unit.lastTile();
    if (currTile !== lastTile) {
      const dx = this.game.x(currTile) - this.game.x(lastTile);
      const dy = this.game.y(currTile) - this.game.y(lastTile);
      if (dx !== 0 || dy !== 0) {
        this.tankAngles.set(unit.id(), Math.atan2(dy, dx));
      }
    }

    // Check for nearby enemy tanks and aim barrel toward them
    let targetAngle: number | undefined;
    const nearbyTanks = [
      ...this.game.units(UnitType.LightTank),
      ...this.game.units(UnitType.HeavyTank),
    ];
    for (const enemyTank of nearbyTanks) {
      if (!enemyTank.isActive() || enemyTank === unit) continue;
      if (enemyTank.owner() === unit.owner()) continue;
      if (unit.owner().isFriendly(enemyTank.owner())) continue;
      const dist = this.game.manhattanDist(unit.tile(), enemyTank.tile());
      if (dist <= TANK_VS_TANK_RADIUS) {
        const ex = this.game.x(enemyTank.tile());
        const ey = this.game.y(enemyTank.tile());
        targetAngle = Math.atan2(ey - y, ex - x);
        this.tankTargetAngles.set(unit.id(), targetAngle);
        break;
      }
    }

    if (targetAngle === undefined && !nearbyTanks.some(
      (t) => t !== unit && t.isActive() &&
        t.owner() !== unit.owner() &&
        !unit.owner().isFriendly(t.owner()) &&
        this.game.manhattanDist(unit.tile(), t.tile()) <= TANK_VS_TANK_RADIUS,
    )) {
      this.tankTargetAngles.delete(unit.id());
    }

    // Use target angle (enemy tank aim) if available, else movement angle
    const baseAngle = this.tankTargetAngles.get(unit.id()) ?? this.tankAngles.get(unit.id()) ?? 0;
    // Heavy tank sprite is oriented vertically (barrel up), so offset by +π/2
    const spriteOffset = unit.type() === UnitType.HeavyTank ? Math.PI / 2 : 0;
    const angle = baseAngle + spriteOffset;

    this.context.save();
    this.context.translate(Math.round(x), Math.round(y));
    this.context.rotate(angle);
    this.context.drawImage(
      sprite,
      -TANK_SIZE / 2,
      -TANK_SIZE / 2,
      TANK_SIZE,
      TANK_SIZE,
    );
    this.context.restore();

    if (this.selectedUnits.includes(unit)) {
      const r = unit.type() === UnitType.HeavyTank ? 8 : 6;
      this.context.save();
      this.context.strokeStyle = "rgba(80, 255, 80, 0.9)";
      this.context.lineWidth = 1.5;
      this.context.beginPath();
      this.context.arc(x, y, r, 0, Math.PI * 2);
      this.context.stroke();
      this.context.restore();
    }
  }

  private handlePlaneEvent(unit: UnitView) {
    const PLANE_SIZE = 14;

    const currX = this.game.x(unit.tile());
    const currY = this.game.y(unit.tile());
    const lastX = this.game.x(unit.lastTile());
    const lastY = this.game.y(unit.lastTile());

    if (currX !== lastX || currY !== lastY) {
      this.planeAngles.set(unit.id(), Math.atan2(currY - lastY, currX - lastX));
    }

    let angle = this.planeAngles.get(unit.id()) ?? 0;
    if (unit.type() === UnitType.BomberPlane) {
      angle += Math.PI;
    }

    const customColor = unit.targetTile()
      ? colord({ r: 100, b: 200, g: 100 })
      : undefined;
    const sprite = getColoredSprite(unit, this.theme, customColor);

    if (!unit.isActive()) return;

    this.airContext.save();
    this.airContext.translate(Math.round(currX), Math.round(currY));
    this.airContext.rotate(angle);
    if (!unit.targetable()) this.airContext.globalAlpha = 0.5;
    this.airContext.drawImage(
      sprite,
      -PLANE_SIZE / 2,
      -PLANE_SIZE / 2,
      PLANE_SIZE,
      PLANE_SIZE,
    );
    this.airContext.restore();

    // Draw selection ring for multi-selected planes
    if (this.selectedUnits.includes(unit)) {
      this.airContext.save();
      this.airContext.strokeStyle = "rgba(80, 255, 80, 0.9)";
      this.airContext.lineWidth = 1.5;
      this.airContext.beginPath();
      this.airContext.arc(Math.round(currX), Math.round(currY), 9, 0, Math.PI * 2);
      this.airContext.stroke();
      this.airContext.restore();
    }
  }

  private handleWarShipEvent(unit: UnitView) {
    if (unit.targetUnitId()) {
      this.drawSprite(unit, colord({ r: 200, b: 0, g: 0 }));
    } else {
      this.drawSprite(unit);
    }
  }

  private handleAircraftCarrierEvent(unit: UnitView) {
    const CARRIER_SIZE = 18;
    if (!unit.isActive()) return;

    const angle = 0;
    const x = this.game.x(unit.tile());
    const y = this.game.y(unit.tile());

    let alternateViewColor = null;
    if (this.alternateView) {
      const rel = this.relationship(unit);
      if (rel === Relationship.Self) alternateViewColor = this.theme.selfColor();
      else if (rel === Relationship.Ally) alternateViewColor = this.theme.allyColor();
      else alternateViewColor = this.theme.enemyColor();
    }

    const sprite = getColoredSprite(unit, this.theme, alternateViewColor ?? undefined);
    if (!unit.isActive()) return;

    const targetable = unit.targetable();
    if (!targetable) {
      this.airContext.save();
      this.airContext.globalAlpha = 0.5;
    }
    this.airContext.save();
    this.airContext.translate(Math.round(x), Math.round(y));
    this.airContext.rotate(angle);
    this.airContext.drawImage(
      sprite,
      -CARRIER_SIZE / 2,
      -CARRIER_SIZE / 2,
      CARRIER_SIZE,
      CARRIER_SIZE,
    );
    this.airContext.restore();
    if (!targetable) {
      this.airContext.restore();
    }
  }

  private handleShellEvent(unit: UnitView) {
    const rel = this.relationship(unit);

    // Clear current and previous positions
    this.clearCell(this.game.x(unit.lastTile()), this.game.y(unit.lastTile()));
    const oldTile = this.oldShellTile.get(unit);
    if (oldTile !== undefined) {
      this.clearCell(this.game.x(oldTile), this.game.y(oldTile));
    }

    this.oldShellTile.set(unit, unit.lastTile());
    if (!unit.isActive()) {
      return;
    }

    // Paint current and previous positions
    this.paintCell(
      this.game.x(unit.tile()),
      this.game.y(unit.tile()),
      rel,
      unit.owner().borderColor(),
      255,
    );
    this.paintCell(
      this.game.x(unit.lastTile()),
      this.game.y(unit.lastTile()),
      rel,
      unit.owner().borderColor(),
      255,
    );
  }

  // interception missle from SAM
  private handleMissileEvent(unit: UnitView) {
    this.drawSprite(unit);
  }

  private drawTrail(trail: number[], color: Colord, rel: Relationship) {
    // Paint new trail
    for (const t of trail) {
      this.paintCell(
        this.game.x(t),
        this.game.y(t),
        rel,
        color,
        150,
        this.unitTrailContext,
      );
    }
  }

  private clearTrail(unit: UnitView) {
    const trail = this.unitToTrail.get(unit) ?? [];
    const rel = this.relationship(unit);
    for (const t of trail) {
      this.clearCell(this.game.x(t), this.game.y(t), this.unitTrailContext);
    }
    this.unitToTrail.delete(unit);

    // Repaint overlapping trails
    const trailSet = new Set(trail);
    for (const [other, trail] of this.unitToTrail) {
      for (const t of trail) {
        if (trailSet.has(t)) {
          this.paintCell(
            this.game.x(t),
            this.game.y(t),
            rel,
            other.owner().territoryColor(),
            150,
            this.unitTrailContext,
          );
        }
      }
    }
  }

  private handleNuke(unit: UnitView) {
    const rel = this.relationship(unit);

    if (!this.unitToTrail.has(unit)) {
      this.unitToTrail.set(unit, []);
    }

    let newTrailSize = 1;
    const trail = this.unitToTrail.get(unit) ?? [];
    // It can move faster than 1 pixel, draw a line for the trail or else it will be dotted
    if (trail.length >= 1) {
      const cur = {
        x: this.game.x(unit.lastTile()),
        y: this.game.y(unit.lastTile()),
      };
      const prev = {
        x: this.game.x(trail[trail.length - 1]),
        y: this.game.y(trail[trail.length - 1]),
      };
      const line = new BezenhamLine(prev, cur);
      let point = line.increment();
      while (point !== true) {
        trail.push(this.game.ref(point.x, point.y));
        point = line.increment();
      }
      newTrailSize = line.size();
    } else {
      trail.push(unit.lastTile());
    }

    this.drawTrail(
      trail.slice(-newTrailSize),
      unit.owner().territoryColor(),
      rel,
    );
    this.drawSprite(unit);
    if (!unit.isActive()) {
      this.clearTrail(unit);
    }
  }

  private handleMIRVWarhead(unit: UnitView) {
    const rel = this.relationship(unit);

    this.clearCell(this.game.x(unit.lastTile()), this.game.y(unit.lastTile()));

    if (unit.isActive()) {
      // Paint area
      this.paintCell(
        this.game.x(unit.tile()),
        this.game.y(unit.tile()),
        rel,
        unit.owner().borderColor(),
        255,
      );
    }
  }

  private handleTradeShipEvent(unit: UnitView) {
    this.drawSprite(unit);
  }

  private handleTrainEvent(unit: UnitView) {
    this.drawSprite(unit);
  }

  private handleBoatEvent(unit: UnitView) {
    const rel = this.relationship(unit);

    if (!this.unitToTrail.has(unit)) {
      this.unitToTrail.set(unit, []);
    }
    const trail = this.unitToTrail.get(unit) ?? [];
    trail.push(unit.lastTile());

    // Paint trail
    this.drawTrail(trail.slice(-1), unit.owner().territoryColor(), rel);
    this.drawSprite(unit);

    if (!unit.isActive()) {
      this.clearTrail(unit);
    }
  }

  paintCell(
    x: number,
    y: number,
    relationship: Relationship,
    color: Colord,
    alpha: number,
    context: CanvasRenderingContext2D = this.context,
  ) {
    this.clearCell(x, y, context);
    if (this.alternateView) {
      switch (relationship) {
        case Relationship.Self:
          context.fillStyle = this.theme.selfColor().toRgbString();
          break;
        case Relationship.Ally:
          context.fillStyle = this.theme.allyColor().toRgbString();
          break;
        case Relationship.Enemy:
          context.fillStyle = this.theme.enemyColor().toRgbString();
          break;
      }
    } else {
      context.fillStyle = color.alpha(alpha / 255).toRgbString();
    }
    context.fillRect(x, y, 1, 1);
  }

  clearCell(
    x: number,
    y: number,
    context: CanvasRenderingContext2D = this.context,
  ) {
    context.clearRect(x, y, 1, 1);
  }

  drawSprite(
    unit: UnitView,
    customTerritoryColor?: Colord,
    overrideSize?: number,
    ctx?: CanvasRenderingContext2D,
  ) {
    const x = this.game.x(unit.tile());
    const y = this.game.y(unit.tile());
    const drawCtx = ctx ?? this.context;

    let alternateViewColor: Colord | null = null;

    if (this.alternateView) {
      let rel = this.relationship(unit);
      const dstPortId = unit.targetUnitId();
      if (unit.type() === UnitType.TradeShip && dstPortId !== undefined) {
        const target = this.game.unit(dstPortId)?.owner();
        const myPlayer = this.game.myPlayer();
        if (myPlayer !== null && target !== undefined) {
          if (myPlayer === target) {
            rel = Relationship.Self;
          } else if (myPlayer.isFriendly(target)) {
            rel = Relationship.Ally;
          }
        }
      }
      switch (rel) {
        case Relationship.Self:
          alternateViewColor = this.theme.selfColor();
          break;
        case Relationship.Ally:
          alternateViewColor = this.theme.allyColor();
          break;
        case Relationship.Enemy:
          alternateViewColor = this.theme.enemyColor();
          break;
      }
    }

    const sprite = getColoredSprite(
      unit,
      this.theme,
      alternateViewColor ?? customTerritoryColor,
      alternateViewColor ?? undefined,
    );

    if (unit.isActive()) {
      const targetable = unit.targetable();
      if (!targetable) {
        drawCtx.save();
        drawCtx.globalAlpha = 0.5;
      }
      const drawSize = overrideSize ?? sprite.width;
      drawCtx.drawImage(
        sprite,
        Math.round(x - drawSize / 2),
        Math.round(y - drawSize / 2),
        drawSize,
        drawSize,
      );
      if (!targetable) {
        drawCtx.restore();
      }
    }
  }
}
