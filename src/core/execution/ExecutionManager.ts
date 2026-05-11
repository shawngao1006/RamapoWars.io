import { ClientID, GameID, Intent, Turn } from "../Schemas";
import { Execution, Game, UnitType } from "../game/Game";
import { AllianceExtensionExecution } from "./alliance/AllianceExtensionExecution";
import { AllianceRequestExecution } from "./alliance/AllianceRequestExecution";
import { AllianceRequestReplyExecution } from "./alliance/AllianceRequestReplyExecution";
import { AttackExecution } from "./AttackExecution";
import { BoatRetreatExecution } from "./BoatRetreatExecution";
import { BotSpawner } from "./BotSpawner";
import { BreakAllianceExecution } from "./alliance/BreakAllianceExecution";
import { ConstructionExecution } from "./ConstructionExecution";
import { DeleteUnitExecution } from "./DeleteUnitExecution";
import { DonateGoldExecution } from "./DonateGoldExecution";
import { DonateTroopsExecution } from "./DonateTroopExecution";
import { EmbargoExecution } from "./EmbargoExecution";
import { EmojiExecution } from "./EmojiExecution";
import { CHUNGExecution, CHUNG_NAME } from "./CHUNGExecution";
import { RaidBossExecution, RAID_BOSS_NAME } from "./RaidBossExecution";
import { FakeHumanExecution } from "./FakeHumanExecution";
import { KyleBroddihExecution, KYLE_NAME } from "./KyleBroddihExecution";
import { KoleGriffinExecution, KOLE_GRIFFIN_NAME } from "./KoleGriffinExecution";
import { MasonExecution, MASON_NAME } from "./MasonExecution";
import { MsChungExecution, MS_CHUNG_NAME } from "./MsChungExecution";
import { JesusExecution, JESUS_NAME } from "./JesusExecution";
import { MarkDisconnectedExecution } from "./MarkDisconnectedExecution";
import { MoveWarshipExecution } from "./MoveWarshipExecution";
import { MoveAirWarshipExecution } from "./MoveAirWarshipExecution";
import { MovePlaneExecution } from "./MovePlaneExecution";
import { BuildPlaneExecution } from "./BuildPlaneExecution";
import { LandPlaneExecution } from "./LandPlaneExecution";
import { BuildTankExecution } from "./BuildTankExecution";
import { MoveTankExecution } from "./MoveTankExecution";
import { MoveAircraftCarrierExecution } from "./MoveAircraftCarrierExecution";
import { StoreCarrierExecution } from "./StoreCarrierExecution";
import { ReleasePlanesExecution } from "./ReleasePlanesExecution";
import { CheatCodeExecution } from "./CheatCodeExecution";
import { PossessExecution } from "./PossessExecution";
import { NoOpExecution } from "./NoOpExecution";
import { PseudoRandom } from "../PseudoRandom";
import { QuickChatExecution } from "./QuickChatExecution";
import { RetreatExecution } from "./RetreatExecution";
import { SpawnExecution } from "./SpawnExecution";
import { TargetPlayerExecution } from "./TargetPlayerExecution";
import { TransportShipExecution } from "./TransportShipExecution";
import { UpgradeStructureExecution } from "./UpgradeStructureExecution";
import { simpleHash } from "../Util";

export class Executor {
  // private random = new PseudoRandom(999)
  private readonly random: PseudoRandom;

  constructor(
    private readonly mg: Game,
    private readonly gameID_internal: GameID,
    private readonly clientID: ClientID,
  ) {
    // Add one to avoid id collisions with bots.
    this.random = new PseudoRandom(simpleHash(gameID_internal) + 1);
  }

  createExecs(turn: Turn): Execution[] {
    return turn.intents.map((i) => this.createExec(i));
  }

  createExec(intent: Intent): Execution {
    // Possess intent: sender is a spectator (no player yet), handle before the player lookup
    if (intent.type === "possess") {
      return new PossessExecution(intent.clientID, intent.targetPlayerName);
    }

    const player = this.mg.playerByClientID(intent.clientID);
    if (!player) {
      console.warn(`player with clientID ${intent.clientID} not found`);
      return new NoOpExecution();
    }

    // create execution
    switch (intent.type) {
      case "attack": {
        return new AttackExecution(
          intent.troops,
          player,
          intent.targetID,
          null,
        );
      }
      case "cancel_attack":
        return new RetreatExecution(player, intent.attackID);
      case "cancel_boat":
        return new BoatRetreatExecution(player, intent.unitID);
      case "move_warship":
        return new MoveWarshipExecution(player, intent.unitId, intent.tile, intent.wander ?? false);
      case "move_air_warship":
        return new MoveAirWarshipExecution(player, intent.unitId, intent.tile, intent.wander ?? false);
      case "move_plane":
        return new MovePlaneExecution(player, intent.unitId, intent.tile, intent.wander ?? false);
      case "build_plane":
        return new BuildPlaneExecution(
          player,
          intent.airportId,
          intent.planeType === "Fighter Plane"
            ? UnitType.FighterPlane
            : intent.planeType === "Air Warship"
              ? UnitType.AirWarship
              : UnitType.BomberPlane,
        );
      case "land_plane":
        return new LandPlaneExecution(player, intent.unitId);
      case "build_tank":
        return new BuildTankExecution(
          player,
          intent.factoryId,
          intent.tankType === "Light Tank" ? UnitType.LightTank : UnitType.HeavyTank,
        );
      case "move_tank":
        return new MoveTankExecution(player, intent.unitId, intent.tile);
      case "move_aircraft_carrier":
        return new MoveAircraftCarrierExecution(player, intent.unitId, intent.tile);
      case "store_carrier":
        return new StoreCarrierExecution(player, intent.carrierId);
      case "release_planes":
        return new ReleasePlanesExecution(player, intent.carrierId);
      case "spawn":
        return new SpawnExecution(player.info(), intent.tile);
      case "boat":
        return new TransportShipExecution(
          player,
          intent.targetID,
          intent.dst,
          intent.troops,
          intent.src,
        );
      case "allianceRequest":
        return new AllianceRequestExecution(player, intent.recipient);
      case "allianceRequestReply":
        return new AllianceRequestReplyExecution(
          intent.requestor,
          player,
          intent.accept,
        );
      case "breakAlliance":
        return new BreakAllianceExecution(player, intent.recipient);
      case "targetPlayer":
        return new TargetPlayerExecution(player, intent.target);
      case "emoji":
        return new EmojiExecution(player, intent.recipient, intent.emoji);
      case "donate_troops":
        return new DonateTroopsExecution(
          player,
          intent.recipient,
          intent.troops,
        );
      case "donate_gold":
        return new DonateGoldExecution(
          player,
          intent.recipient,
          intent.gold !== null ? BigInt(Math.trunc(intent.gold)) : null,
        );
      case "embargo":
        return new EmbargoExecution(player, intent.targetID, intent.action);
      case "build_unit":
        return new ConstructionExecution(player, intent.unit, intent.tile);
      case "allianceExtension": {
        return new AllianceExtensionExecution(player, intent.recipient);
      }

      case "upgrade_structure":
        return new UpgradeStructureExecution(player, intent.unitId);
      case "delete_unit":
        return new DeleteUnitExecution(player, intent.unitId);
      case "quick_chat":
        return new QuickChatExecution(
          player,
          intent.recipient,
          intent.quickChatKey,
          intent.target,
        );
      case "mark_disconnected":
        return new MarkDisconnectedExecution(player, intent.isDisconnected);
      case "cheat_code":
        return new CheatCodeExecution(player, intent.code);
      default:
        throw new Error(`intent type ${intent} not found`);
    }
  }

  gameID(): GameID {
    return this.gameID_internal;
  }

  spawnBots(numBots: number): Execution[] {
    return new BotSpawner(this.mg, this.gameID_internal).spawnBots(numBots);
  }

  fakeHumanExecutions(): Execution[] {
    const nations = this.mg.nations();
    const hasRaidBoss = nations.some(
      (n) => n.playerInfo.name === RAID_BOSS_NAME,
    );
    const execs: Execution[] = [];
    for (const nation of nations) {
      if (nation.playerInfo.name === CHUNG_NAME) {
        if (hasRaidBoss) {
          execs.push(new FakeHumanExecution(this.gameID_internal, nation));
        } else {
          execs.push(new CHUNGExecution(this.gameID_internal, nation));
        }
      } else if (nation.playerInfo.name === KYLE_NAME) {
        execs.push(new KyleBroddihExecution(this.gameID_internal, nation));
      } else if (nation.playerInfo.name === KOLE_GRIFFIN_NAME) {
        execs.push(new KoleGriffinExecution(this.gameID_internal, nation));
      } else if (nation.playerInfo.name === MASON_NAME) {
        execs.push(new MasonExecution(this.gameID_internal, nation));
      } else if (nation.playerInfo.name === MS_CHUNG_NAME) {
        execs.push(new MsChungExecution(this.gameID_internal, nation));
      } else if (nation.playerInfo.name === RAID_BOSS_NAME) {
        execs.push(new RaidBossExecution(this.gameID_internal, nation));
      } else if (nation.playerInfo.name === JESUS_NAME) {
        execs.push(new JesusExecution(this.gameID_internal, nation));
      } else {
        execs.push(new FakeHumanExecution(this.gameID_internal, nation));
      }
    }
    return execs;
  }
}
