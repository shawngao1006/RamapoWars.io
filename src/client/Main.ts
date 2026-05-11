import { UserMeResponse } from "../core/ApiSchemas";
import { EventBus } from "../core/EventBus";
import { GameType } from "../core/game/Game";
import { GameRecord, GameStartInfo, ID, Turn } from "../core/schemas";
import { ServerConfig } from "../core/configuration/Config";
import { getServerConfigFromClient } from "../core/configuration/ConfigLoader";
import { UserSettings } from "../core/game/UserSettings";
import { joinLobby } from "./ClientGameRunner";
import { fetchCosmetics } from "./Cosmetics";
import { CrazySDK } from "./CrazyGamesSDK";
import { AdProvider } from "./AdProvider";
import "./DarkModeButton";
import { DarkModeButton } from "./DarkModeButton";
import "./FlagInput";
import { FlagInput } from "./FlagInput";
import { FlagInputModal } from "./FlagInputModal";
import { GameStartingModal } from "./GameStartingModal";
import "./GoogleAdElement";
import { HelpModal } from "./HelpModal";
import { HostLobbyModal } from "./HostLobbyModal";
import { JoinPrivateLobbyModal } from "./JoinPrivateLobbyModal";
import "./LangSelector";
import { LangSelector } from "./LangSelector";
import { LanguageModal } from "./LanguageModal";
import { NewsModal } from "./NewsModal";
import "./PublicLobby";
import { PublicLobby } from "./PublicLobby";
import { SinglePlayerModal } from "./SinglePlayerModal";
import { TerritoryPatternsModal } from "./TerritoryPatternsModal";
import { TokenLoginModal } from "./TokenLoginModal";
import { SendKickPlayerIntentEvent } from "./Transport";
import { UserSettingModal } from "./UserSettingModal";
import "./UsernameInput";
import { UsernameInput } from "./UsernameInput";
import {
  generateCryptoRandomUUID,
  incrementGamesPlayed,
  translateText,
} from "./Utils";
import "./components/NewsButton";
import { NewsButton } from "./components/NewsButton";
import "./components/baseComponents/Button";
import "./components/baseComponents/Modal";
import { discordLogin, getUserMe, isLoggedIn } from "./jwt";
import { scale } from "./Scale";

// Dynamically import mobile CSS if running in Expo/mobile environment
if (AdProvider.isMobile) {
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore - CSS imports are handled by webpack
  void import("./mobile/styles.css");
  console.log("Mobile CSS imported");
} else {
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore - CSS imports are handled by webpack
  void import("./desktop/styles.css");
  console.log("Desktop CSS imported");
}

declare global {
  interface Window {
    ramp: {
      que: Array<() => void>;
      passiveMode: boolean;
      spaAddAds: (ads: Array<{ type: string; selectorId: string }>) => void;
      destroyUnits: (adType: string) => void;
      settings?: {
        slots?: any;
      };
      spaNewPage: (url: string) => void;
    };
  }

  // Extend the global interfaces to include your custom events
  interface DocumentEventMap {
    "join-lobby": CustomEvent<JoinLobbyEvent>;
    "kick-player": CustomEvent;
  }
}

export type JoinLobbyEvent = {
  clientID: string;
  // Multiplayer games only have gameID, gameConfig is not known until game starts.
  gameID: string;
  // GameConfig only exists when playing a singleplayer game.
  gameStartInfo?: GameStartInfo;
  // GameRecord exists when replaying an archived game.
  gameRecord?: GameRecord;
  // Saved solo turns to fast-forward through on reconnect / spectate.
  soloSaveTurns?: Turn[];
  // If true, game continues live after soloSaveTurns replay ends.
  resumeAfterReplay?: boolean;
};

class Client {
  private gameStop: (() => void) | null = null;
  private readonly eventBus: EventBus = new EventBus();

  private usernameInput: UsernameInput | null = null;
  private flagInput: FlagInput | null = null;
  private darkModeButton: DarkModeButton | null = null;

  private joinModal: JoinPrivateLobbyModal;
  private publicLobby: PublicLobby;
  private readonly userSettings: UserSettings = new UserSettings();
  private patternsModal: TerritoryPatternsModal;
  private tokenLoginModal: TokenLoginModal;

  constructor() {}

  initialize(): void {
    const newsModal = document.querySelector("news-modal") as NewsModal;
    if (!newsModal) {
      console.warn("News modal element not found");
    }
    newsModal instanceof NewsModal;
    const newsButton = document.querySelector("news-button") as NewsButton;
    if (!newsButton) {
      console.warn("News button element not found");
    } else {
      console.log("News button element found");
    }

    // Comment out to show news button.
    // newsButton.hidden = true;

    const langSelector = document.querySelector(
      "lang-selector",
    ) as LangSelector;
    const languageModal = document.querySelector(
      "language-modal",
    ) as LanguageModal;
    if (!langSelector) {
      console.warn("Lang selector element not found");
    }
    if (!languageModal) {
      console.warn("Language modal element not found");
    }

    this.flagInput = document.querySelector("flag-input") as FlagInput;
    if (!this.flagInput) {
      console.warn("Flag input element not found");
    }

    this.darkModeButton = document.querySelector(
      "dark-mode-button",
    ) as DarkModeButton;
    if (!this.darkModeButton) {
      console.warn("Dark mode button element not found");
    }

    this.usernameInput = document.querySelector(
      "username-input",
    ) as UsernameInput;
    if (!this.usernameInput) {
      console.warn("Username input element not found");
    }

    this.publicLobby = document.querySelector("public-lobby") as PublicLobby;

    window.addEventListener("beforeunload", () => {
      console.log("Browser is closing");
      if (this.gameStop !== null) {
        this.gameStop();
      }
    });

    document.addEventListener("join-lobby", this.handleJoinLobby.bind(this));
    document.addEventListener("leave-lobby", this.handleLeaveLobby.bind(this));
    document.addEventListener("kick-player", this.handleKickPlayer.bind(this));

    const spModal = document.querySelector(
      "single-player-modal",
    ) as SinglePlayerModal;
    spModal instanceof SinglePlayerModal;

    const singlePlayer = document.getElementById("single-player");
    if (singlePlayer === null) throw new Error("Missing single-player");
    singlePlayer.addEventListener("click", () => {
      if (this.usernameInput?.isValid()) {
        spModal.open();
      }
    });

    // const ctModal = document.querySelector("chat-modal") as ChatModal;
    // ctModal instanceof ChatModal;
    // document.getElementById("chat-button").addEventListener("click", () => {
    //   ctModal.open();
    // });

    const hlpModal = document.querySelector("help-modal") as HelpModal;
    hlpModal instanceof HelpModal;
    const helpButton = document.getElementById("help-button");
    if (helpButton === null) throw new Error("Missing help-button");
    helpButton.addEventListener("click", () => {
      hlpModal.open();
    });

    const flagInputModal = document.querySelector(
      "flag-input-modal",
    ) as FlagInputModal;
    flagInputModal instanceof FlagInputModal;
    const flgInput = document.getElementById("flag-input_");
    if (flgInput === null) throw new Error("Missing flag-input_");
    flgInput.addEventListener("click", () => {
      flagInputModal.open();
    });

    this.patternsModal = document.querySelector(
      "territory-patterns-modal",
    ) as TerritoryPatternsModal;
    const patternButton = document.getElementById(
      "territory-patterns-input-preview-button",
    );

    this.patternsModal instanceof TerritoryPatternsModal;
    if (patternButton === null)
      throw new Error("territory-patterns-input-preview-button");
    this.patternsModal.previewButton = patternButton;
    this.patternsModal.refresh();
    patternButton.addEventListener("click", () => {
      this.patternsModal.open();
    });

    this.tokenLoginModal = document.querySelector(
      "token-login",
    ) as TokenLoginModal;
    this.tokenLoginModal instanceof TokenLoginModal;

    const onUserMe = async (userMeResponse: UserMeResponse | false) => {
      document.dispatchEvent(
        new CustomEvent("userMeResponse", {
          detail: userMeResponse,
          bubbles: true,
          cancelable: true,
        }),
      );

      const config = await getServerConfigFromClient();
      if (!hasAllowedFlare(userMeResponse, config)) {
        if (userMeResponse === false) {
          // Login is required
          document.body.innerHTML = `
            <div style="
              display: flex;
              justify-content: center;
              align-items: center;
              height: 100vh;
              margin: 0;
              font-family: sans-serif;
              background-size: cover;
              background-position: center;
            ">
              <div style="
                background-color: rgba(0, 0, 0, 0.7);
                color: white;
                padding: 2em;
                margin: 5em;
                border-radius: 12px;
                text-align: center;
                box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
              ">
                <p style="margin-bottom: 1em;">${translateText("auth.login_required")}</p>
                <p style="margin-bottom: 1.5em;">${translateText("auth.redirecting")}</p>
                <div style="width: 100%; height: 8px; background-color: #444; border-radius: 4px; overflow: hidden;">
                  <div style="
                    height: 100%;
                    width: 0%;
                    background-color: #4caf50;
                    animation: fillBar 5s linear forwards;
                  "></div>
                </div>
              </div>
            </div>
            <div class="bg-image"></div>
            <style>
              @keyframes fillBar {
                from { width: 0%; }
                to { width: 100%; }
              }
            </style>
          `;
          setTimeout(discordLogin, 5000);
        } else {
          // Unauthorized
          document.body.innerHTML = `
            <div style="
              display: flex;
              justify-content: center;
              align-items: center;
              height: 100vh;
              margin: 0;
              font-family: sans-serif;
              background-size: cover;
              background-position: center;
            ">
              <div style="
                background-color: rgba(0, 0, 0, 0.7);
                color: white;
                padding: 2em;
                margin: 5em;
                border-radius: 12px;
                text-align: center;
                box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
              ">
                <p style="margin-bottom: 1em;">${translateText("auth.not_authorized")}</p>
                <p>${translateText("auth.contact_admin")}</p>
              </div>
            </div>
            <div class="bg-image"></div>
          `;
        }
        return;
      } else if (userMeResponse === false) {
        // Not logged in
        this.patternsModal.onUserMe(null);
      } else {
        // Authorized
        console.log(
          `Your player ID is ${userMeResponse.player.publicId}\n` +
            "Sharing this ID will allow others to view your game history and stats.",
        );
        this.patternsModal.onUserMe(userMeResponse);
      }
    };

    if (isLoggedIn() === false) {
      // Not logged in
      onUserMe(false);
    } else {
      // JWT appears to be valid
      // TODO: Add caching
      getUserMe().then(onUserMe);
    }

    const settingsModal = document.querySelector(
      "user-setting",
    ) as UserSettingModal;
    settingsModal instanceof UserSettingModal;
    document
      .getElementById("settings-button")
      ?.addEventListener("click", () => {
        settingsModal.open();
      });

    const hostModal = document.querySelector(
      "host-lobby-modal",
    ) as HostLobbyModal;
    hostModal instanceof HostLobbyModal;
    const hostLobbyButton = document.getElementById("host-lobby-button");
    if (hostLobbyButton === null) throw new Error("Missing host-lobby-button");
    hostLobbyButton.addEventListener("click", () => {
      if (this.usernameInput?.isValid()) {
        hostModal.open();
        this.publicLobby.leaveLobby();
      }
    });

    this.joinModal = document.querySelector(
      "join-private-lobby-modal",
    ) as JoinPrivateLobbyModal;
    this.joinModal instanceof JoinPrivateLobbyModal;
    const joinPrivateLobbyButton = document.getElementById(
      "join-private-lobby-button",
    );
    if (joinPrivateLobbyButton === null)
      throw new Error("Missing join-private-lobby-button");
    joinPrivateLobbyButton.addEventListener("click", () => {
      if (this.usernameInput?.isValid()) {
        this.joinModal.open();
      }
    });

    if (this.userSettings.darkMode()) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }

    // Attempt to join lobby
    void this.handleHash();

    // Check for CrazyGames invite parameters on page load
    this.handleInviteParams();

    // Check for CrazyGames instant multiplayer and auto-open host modal
    this.handleInstantMultiplayer();

    const onHashUpdate = () => {
      // Reset the UI to its initial state
      this.joinModal.close();
      if (this.gameStop !== null) {
        this.handleLeaveLobby();
      }

      // Attempt to join lobby
      void this.handleHash();
    };

    scale.init();

    // Handle browser navigation & manual hash edits
    window.addEventListener("popstate", onHashUpdate);
    window.addEventListener("hashchange", onHashUpdate);

    function updateSliderProgress(slider: HTMLInputElement) {
      const percent =
        ((Number(slider.value) - Number(slider.min)) /
          (Number(slider.max) - Number(slider.min))) *
        100;
      slider.style.setProperty("--progress", `${percent}%`);
    }

    document
      .querySelectorAll<HTMLInputElement>(
        "#bots-count, #private-lobby-bots-count",
      )
      .forEach((slider) => {
        updateSliderProgress(slider);
        slider.addEventListener("input", () => updateSliderProgress(slider));
      });
  }

  private buildUrlWithSearchParams(hash: string): string {
    // Preserve existing search params
    const searchParams = new URLSearchParams(window.location.search);

    // If CrazyGames, ensure crazygames=true is set
    if (CrazySDK.isCrazyGames) {
      searchParams.set("crazygames", "true");
    }

    // Build the URL with pathname + search + hash
    const searchString = searchParams.toString();
    return window.location.pathname + (searchString ? `?${searchString}` : "") + hash;
  }

  private async handleHash() {
    const strip = () =>
      history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search,
      );

    const alertAndStrip = (message: string) => {
      alert(message);
      strip();
    };

    const { hash } = window.location;

    // Decode the hash first to handle encoded characters
    const decodedHash = decodeURIComponent(hash);
    const params = new URLSearchParams(decodedHash.split("?")[1] || "");

    // Handle different hash sections
    if (decodedHash.startsWith("#purchase-completed")) {
      // Parse params after the ?
      const status = params.get("status");

      if (status !== "true") {
        alertAndStrip("purchase failed");
        return;
      }

      const patternName = params.get("pattern");
      if (!patternName) {
        alert("Something went wrong. Please contact support.");
        console.error("purchase-completed but no pattern name");
        return;
      }

      this.userSettings.setSelectedPattern(patternName);
      const token = params.get("login-token");

      if (token) {
        strip();
        window.addEventListener("beforeunload", () => {
          // The page reloads after token login, so we need to save the pattern name
          // in case it is unset during reload.
          this.userSettings.setSelectedPattern(patternName);
        });
        this.tokenLoginModal.open(token);
      } else {
        alertAndStrip(`purchase succeeded: ${patternName}`);
        this.patternsModal.refresh();
      }
      return;
    }

    if (decodedHash.startsWith("#token-login")) {
      const token = params.get("token-login");

      if (!token) {
        alertAndStrip(
          "login failed! Please try again later or contact support.",
        );
        return;
      }

      strip();
      this.tokenLoginModal.open(token);
      return;
    }

    if (decodedHash.startsWith("#joinSolo=")) {
      const lobbyId = decodedHash.substring(10); // Remove "#joinSolo="
      if (lobbyId && ID.safeParse(lobbyId).success) {
        console.log(`watching solo game ${lobbyId}`);
        const soloSave = await fetch(`/api/solo_load/${lobbyId}`)
          .then((r) => (r.ok ? (r.json() as Promise<{ gameStartInfo: GameStartInfo; turns: Turn[] }>) : null))
          .catch(() => null);
        if (soloSave?.gameStartInfo) {
          strip();
          document.dispatchEvent(
            new CustomEvent<JoinLobbyEvent>("join-lobby", {
              detail: {
                clientID: getPersistentID(),
                gameID: lobbyId,
                gameStartInfo: soloSave.gameStartInfo,
                soloSaveTurns: soloSave.turns,
                resumeAfterReplay: true,
              },
              bubbles: true,
              composed: true,
            }),
          );
        } else {
          strip();
          alert("Solo game save not ready yet — wait a few seconds and try again.");
        }
      }
      return;
    }

    if (decodedHash.startsWith("#join=")) {
      const lobbyId = decodedHash.substring(6); // Remove "#join="
      if (lobbyId && ID.safeParse(lobbyId).success) {
        console.log(`joining lobby ${lobbyId}`);
        // Check if this is a saved solo game first
        const soloSave = await fetch(`/api/solo_load/${lobbyId}`)
          .then((r) => (r.ok ? (r.json() as Promise<{ gameStartInfo: GameStartInfo; turns: Turn[] }>) : null))
          .catch(() => null);
        if (soloSave?.gameStartInfo) {
          strip();
          console.log(`Found solo save for ${lobbyId}, launching local replay`);
          document.dispatchEvent(
            new CustomEvent<JoinLobbyEvent>("join-lobby", {
              detail: {
                clientID: getPersistentID(),
                gameID: lobbyId,
                gameStartInfo: soloSave.gameStartInfo,
                soloSaveTurns: soloSave.turns,
                resumeAfterReplay: true,
              },
              bubbles: true,
              composed: true,
            }),
          );
        } else {
          this.joinModal.open(lobbyId);
        }
      }
    }
    if (decodedHash.startsWith("#affiliate=")) {
      const affiliateCode = decodedHash.replace("#affiliate=", "");
      strip();
      if (affiliateCode) {
        this.patternsModal.open(affiliateCode);
      }
    }
    if (decodedHash.startsWith("#refresh")) {
      AdProvider.redirectTo("/");
    }
  }

  private handleInviteParams() {
    // Check for CrazyGames invite parameters in URL search params
    const urlParams = new URLSearchParams(window.location.search);
    const roomId = urlParams.get("roomId");

    if (roomId && ID.safeParse(roomId).success) {
      console.log(`Joining via invite link: ${roomId}`);
      // Wait for the UI to be ready before opening the join modal
      setTimeout(() => {
        this.joinModal?.open(roomId);
      }, 100);
    }
  }

  private async handleInstantMultiplayer() {
    if (!CrazySDK.isCrazyGames) return;

    const isInstantMultiplayer = await CrazySDK.isInstantMultiplayer();
    if (isInstantMultiplayer) {
      console.log(
        "CrazyGames instant multiplayer detected, opening host modal",
      );
      // Wait for the UI to be ready and ensure username is valid
      if (this.usernameInput?.isValid()) {
        const hostModal = document.querySelector(
          "host-lobby-modal",
        ) as HostLobbyModal;
        if (hostModal) {
          hostModal.open();
          this.publicLobby?.leaveLobby();
        }
      }
    }
  }

  private async handleJoinLobby(event: CustomEvent<JoinLobbyEvent>) {
    const lobby = event.detail;
    console.log(`joining lobby ${lobby.gameID}`);
    if (this.gameStop !== null) {
      console.log("joining lobby, stopping existing game");
      this.gameStop();
    }

    // Mark as in-game immediately so the fish panel reflects correctly
    // even for singleplayer (local) games where no server gameId is tracked.
    setFishInGame(true);
    sendHeartbeat();

    const config = await getServerConfigFromClient();

    const pattern = this.userSettings.getSelectedPattern(
      await fetchCosmetics(),
    );

    this.gameStop = joinLobby(
      this.eventBus,
      {
        gameID: lobby.gameID,
        serverConfig: config,
        cosmetics: {
          color: this.userSettings.getSelectedColor() ?? undefined,
          patternName: pattern?.name ?? undefined,
          patternColorPaletteName: pattern?.colorPalette?.name ?? undefined,
          patternData: pattern?.patternData ?? undefined,
          flag:
            this.flagInput === null || this.flagInput.getCurrentFlag() === "xx"
              ? ""
              : this.flagInput.getCurrentFlag(),
        },
        playerName: this.usernameInput?.getCurrentUsername() ?? "",
        token: getPlayToken(),
        clientID: lobby.clientID,
        gameStartInfo: lobby.gameStartInfo ?? lobby.gameRecord?.info,
        gameRecord: lobby.gameRecord,
        soloSaveTurns: lobby.soloSaveTurns,
        resumeAfterReplay: lobby.resumeAfterReplay,
      },
      () => {
        console.log("Closing modals");
        document.getElementById("settings-button")?.classList.add("hidden");
        document
          .getElementById("username-validation-error")
          ?.classList.add("hidden");
        [
          "single-player-modal",
          "host-lobby-modal",
          "join-private-lobby-modal",
          "game-starting-modal",
          "game-top-bar",
          "help-modal",
          "user-setting",
          "territory-patterns-modal",
          "language-modal",
          "news-modal",
          "flag-input-modal",
        ].forEach((tag) => {
          const modal = document.querySelector(tag) as HTMLElement & {
            close?: () => void;
            isModalOpen?: boolean;
          };
          if (modal?.close) {
            modal.close();
          } else if ("isModalOpen" in modal) {
            modal.isModalOpen = false;
          }
        });
        this.publicLobby.stop();
        document.querySelectorAll(".ad").forEach((ad) => {
          (ad as HTMLElement).style.display = "none";
        });

        // show when the game loads
        const startingModal = document.querySelector(
          "game-starting-modal",
        ) as GameStartingModal;
        startingModal instanceof GameStartingModal;
        startingModal.show();
      },
      () => {
        this.joinModal.close();
        this.publicLobby.stop();
        incrementGamesPlayed();

        document.querySelectorAll(".ad").forEach((ad) => {
          (ad as HTMLElement).style.display = "none";
        });

        // Ensure there's a homepage entry in history before adding the lobby entry
        if (window.location.hash === "" || window.location.hash === "#") {
          const refreshUrl = this.buildUrlWithSearchParams("#refresh");
          history.pushState(null, "", refreshUrl);
        }
        const joinUrl = this.buildUrlWithSearchParams(`#join=${lobby.gameID}`);
        history.pushState(null, "", joinUrl);

        // Only expose gameId for real server-side games — singleplayer games
        // run locally and can't be joined by others, so don't advertise their ID.
        const isLocalGame =
          lobby.gameStartInfo?.config?.gameType === GameType.Singleplayer;
        if (!isLocalGame) {
          sessionStorage.setItem("currentGameId", lobby.gameID);
          sendHeartbeat(); // re-send now that we know the real gameId
        } else {
          sessionStorage.removeItem("currentGameId");
          // Track solo gameId separately so fishit panel can show a Watch button
          setFishSoloGameId(lobby.gameID);
          sendHeartbeat();
        }

        CrazySDK.gameplayStart();
      },
    );
  }

  private async handleLeaveLobby(/* event: CustomEvent */) {
    if (this.gameStop === null) {
      return;
    }
    console.log("leaving lobby, cancelling game");
    this.gameStop();
    this.gameStop = null;
    sessionStorage.removeItem("currentGameId");
    setFishSoloGameId(null);
    setFishInGame(false);
    sendHeartbeat();
    this.publicLobby.leaveLobby();

    const startingModal = document.querySelector(
      "game-starting-modal",
    ) as GameStartingModal;
    startingModal?.hide();

    // Gameplay stopped
    CrazySDK.gameplayStop();
  }

  private handleKickPlayer(event: CustomEvent) {
    const { target } = event.detail;

    // Forward to eventBus if available
    if (this.eventBus) {
      this.eventBus.emit(new SendKickPlayerIntentEvent(target));
    }
  }
}

// Generate a per-session ID for online visitor tracking
function getFishSessionId(): string {
  const key = "fishSessionId";
  // localStorage so the same browser always gets the same clientId across
  // tabs and refreshes — prevents duplicate entries when users rename themselves.
  let id = localStorage.getItem(key);
  if (!id) {
    id = `f${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    localStorage.setItem(key, id);
  }
  return id;
}

function getFishUsername(): string {
  return localStorage.getItem("username") ?? "Anonymous";
}

function getCurrentGameId(): string | null {
  // Only read from sessionStorage — gameId is only written there for real
  // server-side games (not local singleplayer), so this won't leak solo gameIds.
  return sessionStorage.getItem("currentGameId");
}

// Module-level flag — more reliable than sessionStorage for same-tab state.
let _fishInGame = false;
let _fishSoloGameId: string | null = null;

function setFishInGame(active: boolean): void {
  _fishInGame = active;
}

function setFishSoloGameId(id: string | null): void {
  _fishSoloGameId = id;
}

function sendHeartbeat(): void {
  const clientId = getFishSessionId();
  const username = getFishUsername();
  const gameId = getCurrentGameId() ?? undefined;
  const soloGameId = _fishSoloGameId ?? undefined;
  fetch("/api/heartbeat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId, username, gameId, soloGameId, inGame: _fishInGame }),
    keepalive: true,
  }).catch(() => {});
}

function showFishToast(message: string): void {
  const toast = document.createElement("div");
  toast.textContent = message;
  Object.assign(toast.style, {
    position: "fixed",
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    background: "rgba(0,30,60,0.92)",
    color: "#7af",
    border: "2px solid #4af",
    borderRadius: "12px",
    padding: "18px 32px",
    fontSize: "22px",
    fontWeight: "bold",
    zIndex: "99999",
    pointerEvents: "none",
    textAlign: "center",
    boxShadow: "0 0 30px #0af8",
  });
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

function showBossAnnouncement(message: string): void {
  const existing = document.getElementById("rw-boss-announcement");
  if (existing) existing.remove();

  const style = document.createElement("style");
  style.id = "rw-boss-announcement-style";
  style.textContent = `
    @keyframes rwGlowPulse {
      0%   { box-shadow: inset 0 0 180px rgba(220,0,0,0.65); }
      50%  { box-shadow: inset 0 0 240px rgba(255,0,0,0.9); }
      100% { box-shadow: inset 0 0 180px rgba(220,0,0,0.65); }
    }
    @keyframes rwTextPulse {
      from { text-shadow: 0 0 20px rgba(255,100,100,1), 0 0 40px rgba(255,0,0,0.8), 2px 2px 4px rgba(0,0,0,0.9); }
      to   { text-shadow: 0 0 35px rgba(255,180,180,1), 0 0 65px rgba(255,50,50,1), 2px 2px 4px rgba(0,0,0,0.9); }
    }
  `;
  if (!document.getElementById("rw-boss-announcement-style")) {
    document.head.appendChild(style);
  }

  const wrap = document.createElement("div");
  wrap.id = "rw-boss-announcement";
  Object.assign(wrap.style, { position: "fixed", inset: "0", zIndex: "99998", pointerEvents: "none" });

  const glow = document.createElement("div");
  Object.assign(glow.style, {
    position: "absolute",
    inset: "0",
    animation: "rwGlowPulse 1.2s ease-in-out infinite",
  });

  const banner = document.createElement("div");
  Object.assign(banner.style, {
    position: "absolute",
    top: "0",
    left: "0",
    width: "100%",
    background: "linear-gradient(135deg,rgba(180,0,0,0.97),rgba(100,0,0,0.97))",
    borderBottom: "3px solid rgba(255,80,80,0.8)",
    boxShadow: "0 4px 30px rgba(200,0,0,0.7)",
    padding: "16px 24px",
    textAlign: "center",
  });

  const text = document.createElement("span");
  Object.assign(text.style, {
    color: "#fff",
    fontSize: "clamp(18px,3vw,28px)",
    fontWeight: "900",
    letterSpacing: "1px",
    animation: "rwTextPulse 0.8s ease-in-out infinite alternate",
    display: "inline-block",
  });
  text.textContent = `📢 ${message}`;

  banner.appendChild(text);
  wrap.appendChild(glow);
  wrap.appendChild(banner);
  document.body.appendChild(wrap);

  setTimeout(() => {
    wrap.remove();
  }, 10_000);
}

function showFishLogOverlay(initialEntries: { username: string; firstSeen: number; lastSeen: number; isOnline: boolean; inGame?: boolean; gameId?: string; soloGameId?: string }[], initialDate: string): void {
  const existing = document.getElementById("rw-fishlog-overlay");
  if (existing) { existing.remove(); return; }

  type FishEntry = { username: string; firstSeen: number; lastSeen: number; isOnline: boolean; inGame?: boolean; gameId?: string; soloGameId?: string };

  function fmt(ts: number): string {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }
  function dur(ms: number): string {
    const s = Math.floor(ms / 1000);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ${s % 60}s`;
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  }

  const overlay = document.createElement("div");
  overlay.id = "rw-fishlog-overlay";
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    background: "rgba(0,0,0,0.85)",
    zIndex: "99999",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    backdropFilter: "blur(4px)",
  });

  const box = document.createElement("div");
  Object.assign(box.style, {
    background: "rgba(0,15,35,0.97)",
    border: "2px solid #4af",
    borderRadius: "14px",
    padding: "24px 28px",
    maxWidth: "820px",
    width: "95%",
    maxHeight: "80vh",
    overflowY: "auto",
    boxShadow: "0 0 40px #0af6",
    fontFamily: "monospace",
  });

  const titleRow = document.createElement("div");
  Object.assign(titleRow.style, { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "6px" });

  const title = document.createElement("div");
  Object.assign(title.style, { color: "#7af", fontSize: "22px", fontWeight: "bold" });
  title.textContent = `🐟 Fish It — ${initialDate}`;
  titleRow.appendChild(title);

  const refreshBtn = document.createElement("button");
  refreshBtn.textContent = "↻ Refresh";
  Object.assign(refreshBtn.style, {
    padding: "4px 14px",
    borderRadius: "6px",
    border: "1px solid #4af",
    background: "rgba(0,100,200,0.25)",
    color: "#7df",
    cursor: "pointer",
    fontSize: "13px",
    fontWeight: "bold",
  });
  titleRow.appendChild(refreshBtn);
  box.appendChild(titleRow);

  const sub = document.createElement("div");
  Object.assign(sub.style, { color: "#5a8", fontSize: "13px", marginBottom: "16px" });
  box.appendChild(sub);

  const contentArea = document.createElement("div");
  box.appendChild(contentArea);

  function renderEntries(entries: FishEntry[], date: string): void {
    title.textContent = `🐟 Fish It — ${date}`;
    sub.textContent = `${entries.length} unique visitor${entries.length === 1 ? "" : "s"} today  •  Auto-refreshes every 30s  •  Esc to close`;

    contentArea.innerHTML = "";

    if (entries.length === 0) {
      const empty = document.createElement("div");
      Object.assign(empty.style, { color: "#556", textAlign: "center", padding: "24px" });
      empty.textContent = "No fishes logged today yet.";
      contentArea.appendChild(empty);
      return;
    }

    const table = document.createElement("table");
    Object.assign(table.style, { width: "100%", borderCollapse: "collapse", fontSize: "14px" });

    const head = document.createElement("thead");
    head.innerHTML = `<tr style="color:#7af;border-bottom:1px solid #235">
      <th style="text-align:left;padding:6px 8px">Username</th>
      <th style="text-align:left;padding:6px 8px">Joined at</th>
      <th style="text-align:left;padding:6px 8px">Time online</th>
      <th style="text-align:left;padding:6px 8px">Status</th>
      <th style="text-align:left;padding:6px 8px">Actions</th>
    </tr>`;
    table.appendChild(head);

    const tbody = document.createElement("tbody");
    entries.forEach((e, i) => {
      const tr = document.createElement("tr");
      Object.assign(tr.style, {
        borderBottom: "1px solid rgba(100,150,255,0.1)",
        background: i % 2 === 0 ? "rgba(0,30,60,0.4)" : "transparent",
      });

      const nameCell = document.createElement("td");
      Object.assign(nameCell.style, { padding: "8px", fontWeight: "bold" });
      if (e.isOnline) {
        Object.assign(nameCell.style, { color: "#0f0", textShadow: "0 0 8px #0f08, 0 0 16px #0f04" });
        nameCell.textContent = `● ${e.username}`;
      } else {
        nameCell.style.color = "#789";
        nameCell.textContent = e.username;
      }

      const joinCell = document.createElement("td");
      joinCell.style.padding = "8px"; joinCell.style.color = "#9ab";
      joinCell.textContent = fmt(e.firstSeen);

      const durCell = document.createElement("td");
      durCell.style.padding = "8px"; durCell.style.color = "#9ab";
      durCell.textContent = dur(e.lastSeen - e.firstSeen);

      const statusCell = document.createElement("td");
      statusCell.style.padding = "8px";
      statusCell.style.color = e.isOnline ? "#0f0" : "#567";
      statusCell.textContent = e.isOnline ? "Online" : "Offline";

      const actionsCell = document.createElement("td");
      actionsCell.style.padding = "8px";
      if (e.isOnline && e.gameId) {
        const btn = document.createElement("button");
        btn.textContent = "👁 Spectate";
        Object.assign(btn.style, {
          padding: "4px 12px",
          borderRadius: "6px",
          border: "1px solid #4af",
          background: "rgba(0,100,200,0.3)",
          color: "#7df",
          cursor: "pointer",
          fontSize: "12px",
          fontWeight: "bold",
        });
        btn.onclick = () => {
          overlay.remove();
          window.location.hash = `#join=${e.gameId}`;
          window.location.reload();
        };
        actionsCell.appendChild(btn);
      } else if (e.isOnline && e.soloGameId) {
        const btn = document.createElement("button");
        btn.textContent = "👁 Watch";
        Object.assign(btn.style, {
          padding: "4px 12px",
          borderRadius: "6px",
          border: "1px solid #6d4",
          background: "rgba(0,120,0,0.3)",
          color: "#afa",
          cursor: "pointer",
          fontSize: "12px",
          fontWeight: "bold",
        });
        btn.onclick = () => {
          overlay.remove();
          window.location.hash = `#joinSolo=${e.soloGameId}`;
          window.location.reload();
        };
        actionsCell.appendChild(btn);
      } else if (e.isOnline && e.inGame) {
        actionsCell.style.color = "#fa8";
        actionsCell.textContent = "In game (solo)";
      } else {
        actionsCell.style.color = "#445";
        actionsCell.textContent = e.isOnline ? "In lobby" : "—";
      }

      tr.appendChild(nameCell); tr.appendChild(joinCell);
      tr.appendChild(durCell); tr.appendChild(statusCell);
      tr.appendChild(actionsCell);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    contentArea.appendChild(table);
  }

  function doRefresh(): void {
    refreshBtn.textContent = "↻ …";
    fetch("/api/fishlog")
      .then((r) => r.json())
      .then((data: { entries?: FishEntry[]; date?: string }) => {
        renderEntries(data.entries ?? [], data.date ?? "");
        refreshBtn.textContent = "↻ Refresh";
      })
      .catch(() => { refreshBtn.textContent = "↻ Refresh"; });
  }

  refreshBtn.onclick = () => doRefresh();

  renderEntries(initialEntries, initialDate);

  overlay.appendChild(box);
  document.body.appendChild(overlay);

  const intervalId = setInterval(doRefresh, 30_000);

  const close = () => { clearInterval(intervalId); overlay.remove(); };
  overlay.addEventListener("click", (ev) => { if (ev.target === overlay) close(); });
  document.addEventListener("keydown", function onKey(ev) {
    if (ev.key === "Escape") { close(); document.removeEventListener("keydown", onKey); }
  });
}

function showPossessConsole(): void {
  const existing = document.getElementById("rw-possess-prompt");
  if (existing) { existing.remove(); return; }

  const overlay = document.createElement("div");
  overlay.id = "rw-possess-prompt";
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    background: "rgba(0,0,0,0.82)",
    zIndex: "99999",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    backdropFilter: "blur(4px)",
  });

  const box = document.createElement("div");
  Object.assign(box.style, {
    background: "rgba(0,10,25,0.97)",
    border: "2px solid #4af",
    borderRadius: "14px",
    padding: "28px 32px",
    maxWidth: "520px",
    width: "90%",
    boxShadow: "0 0 40px #0af6",
    fontFamily: "monospace",
  });

  const title = document.createElement("div");
  Object.assign(title.style, { color: "#7af", fontSize: "20px", fontWeight: "bold", marginBottom: "8px" });
  title.textContent = "👁 Possess Console";
  box.appendChild(title);

  const hint = document.createElement("div");
  Object.assign(hint.style, { color: "#5a8", fontSize: "13px", marginBottom: "18px", lineHeight: "1.5" });
  hint.textContent = "Type  p{nationname}  (no space) and press Enter to become that nation.\nExample: pbrazil   or   punitedstatesofamerica";
  hint.style.whiteSpace = "pre-line";
  box.appendChild(hint);

  const inputRow = document.createElement("div");
  Object.assign(inputRow.style, { display: "flex", gap: "10px", alignItems: "center" });

  const prompt = document.createElement("span");
  Object.assign(prompt.style, { color: "#4af", fontSize: "18px", fontWeight: "bold", userSelect: "none" });
  prompt.textContent = ">";
  inputRow.appendChild(prompt);

  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = "pUsername";
  Object.assign(input.style, {
    flex: "1",
    background: "transparent",
    border: "none",
    borderBottom: "1px solid #4af",
    color: "#fff",
    fontSize: "16px",
    outline: "none",
    padding: "4px 0",
    fontFamily: "monospace",
  });
  inputRow.appendChild(input);
  box.appendChild(inputRow);

  const status = document.createElement("div");
  Object.assign(status.style, { color: "#f77", fontSize: "13px", marginTop: "10px", minHeight: "18px" });
  box.appendChild(status);

  const submit = () => {
    const raw = input.value.trim();
    const m = /^p(.+)$/i.exec(raw);
    if (!m) { status.textContent = "Format: pNationName (no space after p)"; return; }
    const nation = m[1].trim();
    window.dispatchEvent(new CustomEvent("rw-possess", { detail: { name: nation } }));
    status.style.color = "#5f5";
    status.textContent = `Possessing "${nation}"…`;
    setTimeout(() => overlay.remove(), 600);
  };

  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") { submit(); }
    if (ev.key === "Escape") { overlay.remove(); }
  });

  const btns = document.createElement("div");
  Object.assign(btns.style, { display: "flex", gap: "10px", marginTop: "18px", justifyContent: "flex-end" });
  const cancelBtn = document.createElement("button");
  Object.assign(cancelBtn.style, {
    padding: "8px 20px",
    borderRadius: "8px",
    border: "1px solid #4af",
    background: "transparent",
    color: "#7af",
    cursor: "pointer",
    fontSize: "14px",
  });
  cancelBtn.textContent = "Cancel";
  cancelBtn.onclick = () => overlay.remove();
  const joinBtn = document.createElement("button");
  Object.assign(joinBtn.style, {
    padding: "8px 22px",
    borderRadius: "8px",
    border: "none",
    background: "linear-gradient(135deg,#0af,#06a)",
    color: "#fff",
    cursor: "pointer",
    fontSize: "14px",
    fontWeight: "bold",
  });
  joinBtn.textContent = "🚀 Possess";
  joinBtn.onclick = () => { submit(); };
  btns.appendChild(cancelBtn);
  btns.appendChild(joinBtn);
  box.appendChild(btns);

  overlay.appendChild(box);
  document.body.appendChild(overlay);
  overlay.addEventListener("click", (ev) => { if (ev.target === overlay) overlay.remove(); });
  setTimeout(() => input.focus(), 50);
}

function showAnnouncementPrompt(): void {
  const existing = document.getElementById("rw-announce-prompt");
  if (existing) { existing.remove(); return; }

  const overlay = document.createElement("div");
  overlay.id = "rw-announce-prompt";
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    background: "rgba(0,0,0,0.8)",
    zIndex: "99999",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    backdropFilter: "blur(4px)",
  });

  const box = document.createElement("div");
  Object.assign(box.style, {
    background: "rgba(20,0,0,0.97)",
    border: "2px solid #f44",
    borderRadius: "14px",
    padding: "28px 32px",
    maxWidth: "520px",
    width: "90%",
    boxShadow: "0 0 40px rgba(255,0,0,0.5)",
    fontFamily: "sans-serif",
  });

  const title = document.createElement("div");
  Object.assign(title.style, { color: "#f77", fontSize: "20px", fontWeight: "bold", marginBottom: "16px" });
  title.textContent = "📢 Public Announcement";
  box.appendChild(title);

  const textarea = document.createElement("textarea");
  Object.assign(textarea.style, {
    width: "100%",
    boxSizing: "border-box",
    height: "90px",
    borderRadius: "8px",
    background: "rgba(0,0,0,0.6)",
    color: "#fff",
    border: "1px solid #f446",
    padding: "10px",
    fontSize: "15px",
    resize: "vertical",
    outline: "none",
  });
  textarea.placeholder = "Type your message here… (max 200 chars)";
  textarea.maxLength = 200;
  box.appendChild(textarea);

  const counter = document.createElement("div");
  Object.assign(counter.style, { color: "#f776", fontSize: "12px", textAlign: "right", marginTop: "4px" });
  counter.textContent = "0 / 200";
  textarea.addEventListener("input", () => { counter.textContent = `${textarea.value.length} / 200`; });
  box.appendChild(counter);

  const btns = document.createElement("div");
  Object.assign(btns.style, { display: "flex", gap: "12px", marginTop: "16px", justifyContent: "flex-end" });

  const cancelBtn = document.createElement("button");
  Object.assign(cancelBtn.style, {
    padding: "10px 24px",
    borderRadius: "8px",
    border: "1px solid #f44",
    background: "transparent",
    color: "#f77",
    cursor: "pointer",
    fontSize: "15px",
  });
  cancelBtn.textContent = "Cancel";
  cancelBtn.onclick = () => overlay.remove();

  const sendBtn = document.createElement("button");
  Object.assign(sendBtn.style, {
    padding: "10px 28px",
    borderRadius: "8px",
    border: "none",
    background: "linear-gradient(135deg,#c00,#800)",
    color: "#fff",
    cursor: "pointer",
    fontSize: "15px",
    fontWeight: "bold",
  });
  sendBtn.textContent = "🚨 Send to Everyone";

  sendBtn.onclick = () => {
    const msg = textarea.value.trim();
    if (!msg) return;
    overlay.remove();
    fetch("/api/announcement", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: "rw_announce_2026", message: msg }),
    })
      .then((r) => {
        if (r.ok) {
          showBossAnnouncement(msg);
        } else {
          showFishToast("❌ Announcement failed to send.");
        }
      })
      .catch(() => showFishToast("❌ Could not reach server."));
  };

  textarea.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendBtn.click(); }
    if (e.key === "Escape") overlay.remove();
  });

  btns.appendChild(cancelBtn);
  btns.appendChild(sendBtn);
  box.appendChild(btns);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  setTimeout(() => textarea.focus(), 50);
}

// Global cheat codes — work in lobby and in-game
(function setupGlobalCheats() {
  let buf = "";
  const CODES = ["howmanyfishes", "fishit", "pban", "possess"];
  const MAX_LEN = CODES.reduce((m, c) => Math.max(m, c.length), 0);

  document.addEventListener("keydown", (e) => {
    if (e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) return;
    buf = (buf + e.key).slice(-MAX_LEN);

    if (buf.endsWith("howmanyfishes")) {
      buf = "";
      fetch("/api/online")
        .then((r) => r.json())
        .then((data: { online?: number }) => {
          const n = data.online ?? 0;
          if (n <= 1) showFishToast("🐟 No Fishes besides you!");
          else showFishToast(`🐟 ${n} player${n === 1 ? "" : "s"} currently in the water!`);
        })
        .catch(() => showFishToast("🐟 Could not count the fishes!"));
    } else if (buf.endsWith("fishit")) {
      buf = "";
      fetch("/api/fishlog")
        .then((r) => r.json())
        .then((data: { entries?: { username: string; firstSeen: number; lastSeen: number; isOnline: boolean; gameId?: string }[]; date?: string }) => {
          showFishLogOverlay(data.entries ?? [], data.date ?? "");
        })
        .catch(() => showFishToast("🐟 Could not load the fish log!"));
    } else if (buf.endsWith("pban")) {
      buf = "";
      showAnnouncementPrompt();
    } else if (buf.endsWith("possess")) {
      buf = "";
      showPossessConsole();
    }
  });
})();

// Initialize the client when the DOM is loaded
document.addEventListener("DOMContentLoaded", async () => {
  // Initialize Ad Provider (configures CrazyGames and NitroPay) before booting UI
  void AdProvider.init();
  new Client().initialize();

  // Start heartbeat so this visitor is counted
  sendHeartbeat();
  setInterval(sendHeartbeat, 30_000);

  // Poll for public announcements every 4 seconds
  let lastAnnouncementTs = 0;
  setInterval(() => {
    if (document.hidden) return;
    fetch("/api/latest_announcement")
      .then((r) => r.json())
      .then((data: { message?: string | null; timestamp?: number }) => {
        const ts = data.timestamp ?? 0;
        const msg = data.message;
        if (msg && ts > lastAnnouncementTs && ts > Date.now() - 30_000) {
          lastAnnouncementTs = ts;
          showBossAnnouncement(msg);
        }
      })
      .catch(() => {});
  }, 4_000);
});

// WARNING: DO NOT EXPOSE THIS ID
function getPlayToken(): string {
  const result = isLoggedIn();
  if (result !== false) return result.token;
  return getPersistentIDFromCookie();
}

// WARNING: DO NOT EXPOSE THIS ID
export function getPersistentID(): string {
  const result = isLoggedIn();
  if (result !== false) return result.claims.sub;
  return getPersistentIDFromCookie();
}

// WARNING: DO NOT EXPOSE THIS ID
function getPersistentIDFromCookie(): string {
  const COOKIE_NAME = "player_persistent_id";

  // Try to get existing cookie
  const cookies = document.cookie.split(";");
  for (const cookie of cookies) {
    const [cookieName, cookieValue] = cookie.split("=").map((c) => c.trim());
    if (cookieName === COOKIE_NAME) {
      return cookieValue;
    }
  }

  // If no cookie exists, create new ID and set cookie
  const newID = generateCryptoRandomUUID();
  document.cookie = [
    `${COOKIE_NAME}=${newID}`,
    `max-age=${5 * 365 * 24 * 60 * 60}`, // 5 years
    "path=/",
    "SameSite=Strict",
    "Secure",
  ].join(";");

  return newID;
}

function hasAllowedFlare(
  userMeResponse: UserMeResponse | false,
  config: ServerConfig,
) {
  const allowed = config.allowedFlares();
  if (allowed === undefined) return true;
  if (userMeResponse === false) return false;
  const { flares } = userMeResponse.player;
  if (flares === undefined) return false;
  return allowed.length === 0 || allowed.some((f) => flares.includes(f));
}
