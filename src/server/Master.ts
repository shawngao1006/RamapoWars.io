
import { ApiEnvResponse, ApiPublicLobbiesResponse } from "../core/ExpressSchemas";
import { GameEnv } from "../core/configuration/Config";
import { LimiterType, gatekeeper } from "./Gatekeeper";
import { GameInfo } from "../core/Schemas";
import { ID } from "../core/BaseSchemas";
import { MapPlaylist } from "./MapPlaylist";
import cluster from "cluster";
import express from "express";
import { fileURLToPath } from "url";
import { generateID } from "../core/Util";
import { getServerConfigFromServer } from "../core/configuration/ConfigLoader";
import http from "http";
import httpProxy from "http-proxy";
import { logger } from "./Logger";
import path from "path";
import rateLimit from "express-rate-limit";

const config = getServerConfigFromServer();
const playlist = new MapPlaylist();
const readyWorkers = new Set();

const app = express();
const server = http.createServer(app);

const log = logger.child({ comp: "m" });

const proxy = httpProxy.createProxyServer({ ws: true });
proxy.on("error", (err, req, res) => {
  log.error("Proxy error:", err);
  if (res && "writeHead" in res && typeof res.writeHead === "function") {
    res.writeHead(502);
    res.end("Bad gateway");
  }
});

const workerPathPattern = /^\/w(\d+)(\/.*)?$/;

app.use((req, res, next) => {
  const match = workerPathPattern.exec(req.url);
  if (match) {
    const workerIndex = parseInt(match[1], 10);
    const port = config.workerPortByIndex(workerIndex);
    req.url = match[2] || "/";
    proxy.web(req, res, { target: `http://localhost:${port}` });
    return;
  }
  next();
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
app.use(express.json());
app.use(
  express.static(path.join(__dirname, "../../static"), {
    maxAge: "1y", // Set max-age to 1 year for all static assets
    setHeaders: (res, path) => {
      // You can conditionally set different cache times based on file types
      if (path.endsWith(".html")) {
        // Set HTML files to no-cache to ensure Express doesn't send 304s
        res.setHeader(
          "Cache-Control",
          "no-store, no-cache, must-revalidate, proxy-revalidate",
        );
        res.setHeader("Pragma", "no-cache");
        res.setHeader("Expires", "0");
        // Prevent conditional requests
        res.setHeader("ETag", "");
      } else if (path.match(/\.(js|css|svg)$/)) {
        // JS, CSS, SVG get long cache with immutable
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      } else if (path.match(/\.(bin|dat|exe|dll|so|dylib)$/)) {
        // Binary files also get long cache with immutable
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      }
      // Other file types use the default maxAge setting
    },
  }),
);
app.use(express.json());

app.set("trust proxy", 3);
app.use(
  rateLimit({
    max: 20, // 20 requests per IP per second
    windowMs: 1000, // 1 second
  }),
);

let publicLobbiesJsonStr = JSON.stringify({
  lobbies: [],
} satisfies ApiPublicLobbiesResponse);

const publicLobbyIDs: Set<string> = new Set();
const pendingLobbyIDs: Set<string> = new Set();
let isScheduling = false;

// Start the master process
export async function startMaster() {
  if (!cluster.isPrimary) {
    throw new Error(
      "startMaster() should only be called in the primary process",
    );
  }

  log.info(`Primary ${process.pid} is running`);
  log.info(`Setting up ${config.numWorkers()} workers...`);

  // Fork workers
  for (let i = 0; i < config.numWorkers(); i++) {
    const worker = cluster.fork({
      WORKER_ID: i,
    });

    log.info(`Started worker ${i} (PID: ${worker.process.pid})`);
  }

  cluster.on("message", (worker, message) => {
    if (message.type === "WORKER_READY") {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const { workerId } = message;
      readyWorkers.add(workerId);
      log.info(
        `Worker ${workerId} is ready. (${readyWorkers.size}/${config.numWorkers()} ready)`,
      );
      // Start scheduling when all workers are ready
      if (readyWorkers.size === config.numWorkers()) {
        log.info("All workers ready, starting game scheduling");

        const scheduleLobbies = () => {
          if (isScheduling) return;
          isScheduling = true;
          schedulePublicGame(playlist)
            .catch((error) => {
              log.error("Error scheduling public game:", error);
            })
            .finally(() => {
              isScheduling = false;
            });
        };

        setInterval(
          () =>
            fetchLobbies().then((lobbies) => {
              if (lobbies === 0) {
                scheduleLobbies();
              }
            }),
          100,
        );
      }
    }
  });

  // Handle worker crashes
  cluster.on("exit", (worker, code, signal) => {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const workerId = (worker as any).process?.env?.WORKER_ID;
    if (!workerId) {
      log.error("worker crashed could not find id");
      return;
    }

    log.warn(
      `Worker ${workerId} (PID: ${worker.process.pid}) died with code: ${code} and signal: ${signal}`,
    );
    log.info(`Restarting worker ${workerId}...`);

    // Restart the worker with the same ID
    const newWorker = cluster.fork({
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      WORKER_ID: workerId,
    });

    log.info(
      `Restarted worker ${workerId} (New PID: ${newWorker.process.pid})`,
    );
  });

  server.on("upgrade", (req, socket, head) => {
    const match = workerPathPattern.exec(req.url ?? "");
    if (match) {
      const workerIndex = parseInt(match[1], 10);
      const port = config.workerPortByIndex(workerIndex);
      req.url = match[2] || "/";
      proxy.ws(req, socket, head, { target: `http://localhost:${port}` });
    } else {
      socket.destroy();
    }
  });

  const PORT = parseInt(process.env.PORT ?? "3000", 10);
  server.listen(PORT, () => {
    log.info(`Master HTTP server listening on port ${PORT}`);
  });

  if (config.env() === GameEnv.Dev) {
    const devDomain = process.env.REPLIT_DEV_DOMAIN;
    if (devDomain) {
      const pingUrl = `https://${devDomain}/ping`;
      log.info(`Self-ping enabled: ${pingUrl} every 4 minutes`);
      setInterval(
        () => {
          fetch(pingUrl).catch(() => {});
        },
        4 * 60 * 1000,
      );
    }
  }
}

app.get("/ping", (_req, res) => {
  res.status(200).send("ok");
});

app.get(
  "/api/env",
  gatekeeper.httpHandler(LimiterType.Get, async (req, res) => {
    const envConfig: ApiEnvResponse = {
      game_env: process.env.GAME_ENV ?? "",
      num_workers: config.numWorkers(),
    };
    if (!envConfig.game_env) return res.sendStatus(500);
    res.json(envConfig);
  }),
);

// Add lobbies endpoint to list public games for this worker
app.get(
  "/api/public_lobbies",
  gatekeeper.httpHandler(LimiterType.Get, async (req, res) => {
    res.send(publicLobbiesJsonStr);
  }),
);

// Online visitor tracking
type FishEntry = {
  username: string;
  firstSeen: number;
  lastSeen: number;
  date: string; // YYYY-MM-DD, for daily reset
  gameId?: string; // current game the session is in (multiplayer only)
  soloGameId?: string; // current solo game (singleplayer — no server-side state)
  inGame?: boolean; // true while actively inside any game (including singleplayer)
};
const onlineVisitors = new Map<string, FishEntry>();
const ONLINE_TTL_MS = 90_000; // 90 seconds

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

app.post(
  "/api/heartbeat",
  gatekeeper.httpHandler(LimiterType.Post, async (req, res) => {
    const body = req.body as { clientId?: unknown; username?: unknown };
    const clientId = body?.clientId;
    if (
      typeof clientId !== "string" ||
      clientId.length < 4 ||
      clientId.length > 64
    ) {
      res.sendStatus(400);
      return;
    }
    const username =
      typeof body?.username === "string" && body.username.length > 0
        ? body.username.slice(0, 32)
        : "Anonymous";
    const bodyAny = body as Record<string, unknown>;
    const gameId =
      typeof bodyAny?.gameId === "string" && bodyAny.gameId.length > 0
        ? bodyAny.gameId.slice(0, 32)
        : undefined;
    const inGame = bodyAny?.inGame === true;
    const soloGameId =
      typeof bodyAny?.soloGameId === "string" && bodyAny.soloGameId.length > 0
        ? bodyAny.soloGameId.slice(0, 32)
        : undefined;
    const now = Date.now();
    const today = todayStr();
    const existing = onlineVisitors.get(clientId);
    if (existing && existing.date === today) {
      existing.lastSeen = now;
      existing.username = username;
      existing.gameId = gameId; // always overwrite (clears stale gameId on leave)
      existing.soloGameId = soloGameId;
      existing.inGame = inGame;
    } else {
      onlineVisitors.set(clientId, {
        username,
        firstSeen: now,
        lastSeen: now,
        date: today,
        gameId,
        soloGameId,
        inGame,
      });
    }
    res.sendStatus(204);
  }),
);

app.get(
  "/api/online",
  gatekeeper.httpHandler(LimiterType.Get, async (_req, res) => {
    const cutoff = Date.now() - ONLINE_TTL_MS;
    const today = todayStr();
    let count = 0;
    for (const [id, entry] of onlineVisitors.entries()) {
      if (entry.date === today && entry.lastSeen > cutoff) {
        count++;
      } else if (Math.random() < 0.05) {
        onlineVisitors.delete(id);
      }
    }
    res.json({ online: count });
  }),
);

app.get(
  "/api/fishlog",
  gatekeeper.httpHandler(LimiterType.Get, async (_req, res) => {
    const cutoff = Date.now() - ONLINE_TTL_MS;
    const today = todayStr();
    const entries: {
      username: string;
      firstSeen: number;
      lastSeen: number;
      isOnline: boolean;
      inGame?: boolean;
      gameId?: string;
      soloGameId?: string;
    }[] = [];
    for (const entry of onlineVisitors.values()) {
      if (entry.date !== today) continue;
      const isOnline = entry.lastSeen > cutoff;
      entries.push({
        username: entry.username,
        firstSeen: entry.firstSeen,
        lastSeen: entry.lastSeen,
        isOnline,
        inGame: isOnline ? entry.inGame : false,
        gameId: isOnline ? entry.gameId : undefined,
        soloGameId: isOnline ? entry.soloGameId : undefined,
      });
    }
    entries.sort((a, b) => a.firstSeen - b.firstSeen);
    res.json({ entries, date: today });
  }),
);

// Solo game save/load for reconnect + spectating
type SoloSave = {
  gameStartInfo: unknown;
  turns: unknown[];
  savedAt: number;
};
const soloSaves = new Map<string, SoloSave>();
const SOLO_SAVE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

app.post(
  "/api/solo_save",
  gatekeeper.httpHandler(LimiterType.Post, async (req, res) => {
    const body = req.body as { gameId?: unknown; gameStartInfo?: unknown; turns?: unknown };
    if (typeof body?.gameId !== "string" || !body.gameId || body.gameId.length > 32) {
      res.sendStatus(400);
      return;
    }
    // Purge expired saves before inserting
    const cutoff = Date.now() - SOLO_SAVE_TTL_MS;
    for (const [id, save] of soloSaves) {
      if (save.savedAt < cutoff) soloSaves.delete(id);
    }
    soloSaves.set(body.gameId, {
      gameStartInfo: body.gameStartInfo,
      turns: Array.isArray(body.turns) ? body.turns : [],
      savedAt: Date.now(),
    });
    res.sendStatus(204);
  }),
);

app.get(
  "/api/solo_load/:gameId",
  gatekeeper.httpHandler(LimiterType.Get, async (req, res) => {
    const { gameId } = req.params;
    const save = soloSaves.get(gameId);
    if (!save) {
      res.status(404).json({ error: "not found" });
      return;
    }
    res.json({ gameStartInfo: save.gameStartInfo, turns: save.turns });
  }),
);

app.get(
  "/api/findgame",
  gatekeeper.httpHandler(LimiterType.Get, async (req, res) => {
    const nation =
      typeof req.query.nation === "string" ? req.query.nation.trim() : "";
    if (!nation) return res.sendStatus(400);
    const numWorkers = config.numWorkers();
    for (let i = 0; i < numWorkers; i++) {
      const port = config.workerPortByIndex(i);
      try {
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 2000);
        const resp = await fetch(`http://localhost:${port}/api/active_games`, {
          signal: controller.signal,
        });
        const data = (await resp.json()) as {
          games: { gameId: string; players: string[] }[];
        };
        const needle = nation.toLowerCase().replace(/\s+/g, "");
        for (const game of data.games) {
          if (
            game.players.some(
              (p) => p.toLowerCase().replace(/\s+/g, "") === needle,
            )
          ) {
            return res.json({ gameId: game.gameId, workerIndex: i });
          }
        }
      } catch {
        // worker unreachable or timeout — skip
      }
    }
    res.status(404).json({ error: "Nation not found in any active game" });
  }),
);

// Announcement broadcast
const ANNOUNCEMENT_KEY =
  process.env.ANNOUNCEMENT_KEY ?? "rw_announce_2026";
let latestAnnouncement: { message: string; timestamp: number } | null = null;

app.post(
  "/api/announcement",
  gatekeeper.httpHandler(LimiterType.Post, async (req, res) => {
    const body = req.body as { key?: unknown; message?: unknown };
    if (body?.key !== ANNOUNCEMENT_KEY) {
      res.sendStatus(403);
      return;
    }
    const message =
      typeof body?.message === "string" ? body.message.slice(0, 200) : "";
    if (!message.trim()) {
      res.sendStatus(400);
      return;
    }
    latestAnnouncement = { message: message.trim(), timestamp: Date.now() };
    // Broadcast to all workers
    for (const id of Object.keys(cluster.workers ?? {})) {
      const w = cluster.workers?.[id];
      if (w) w.send({ type: "ANNOUNCEMENT", message: message.trim() });
    }
    res.sendStatus(204);
  }),
);

app.get(
  "/api/latest_announcement",
  gatekeeper.httpHandler(LimiterType.Get, async (_req, res) => {
    res.json(latestAnnouncement ?? { message: null, timestamp: 0 });
  }),
);

app.post(
  "/api/kick_player/:gameID/:clientID",
  gatekeeper.httpHandler(LimiterType.Post, async (req, res) => {
    if (req.headers[config.adminHeader()] !== config.adminToken()) {
      res.status(401).send("Unauthorized");
      return;
    }

    const { gameID, clientID } = req.params;

    if (!ID.safeParse(gameID).success || !ID.safeParse(clientID).success) {
      res.sendStatus(400);
      return;
    }

    try {
      const response = await fetch(
        `http://localhost:${config.workerPort(gameID)}/api/kick_player/${gameID}/${clientID}`,
        {
          headers: {
            [config.adminHeader()]: config.adminToken(),
          },
          method: "POST",
        },
      );

      if (!response.ok) {
        throw new Error(`Failed to kick player: ${response.statusText}`);
      }

      res.status(200).send("Player kicked successfully");
    } catch (error) {
      log.error(`Error kicking player from game ${gameID}:`, error);
      res.status(500).send("Failed to kick player");
    }
  }),
);

async function fetchLobbies(): Promise<number> {
  const fetchPromises: Promise<GameInfo | null>[] = [];

  for (const gameID of new Set(publicLobbyIDs)) {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 5000); // 5 second timeout
    const port = config.workerPort(gameID);
    const promise = fetch(`http://localhost:${port}/api/game/${gameID}`, {
      headers: { [config.adminHeader()]: config.adminToken() },
      signal: controller.signal,
    })
      .then((resp) => resp.json())
      .then((json) => {
        return json as GameInfo;
      })
      .catch((error) => {
        log.error(`Error fetching game ${gameID}:`, error);
        // Only remove if not pending creation
        if (!pendingLobbyIDs.has(gameID)) {
          publicLobbyIDs.delete(gameID);
        }
        return null;
      });

    fetchPromises.push(promise);
  }

  // Wait for all promises to resolve
  const results = await Promise.all(fetchPromises);

  // Filter out any null results from failed fetches
  const lobbyInfos: GameInfo[] = results
    .filter((result) => result !== null)
    .map((gi: GameInfo) => {
      return {
        gameConfig: gi.gameConfig,
        gameID: gi.gameID,
        msUntilStart: (gi.msUntilStart ?? Date.now()) - Date.now(),
        numClients: gi?.clients?.length ?? 0,
      } as GameInfo;
    });

  lobbyInfos.forEach((l) => {
    if (
      "msUntilStart" in l &&
      l.msUntilStart !== undefined &&
      l.msUntilStart <= 250
    ) {
      publicLobbyIDs.delete(l.gameID);
      return;
    }

    if (
      "gameConfig" in l &&
      l.gameConfig !== undefined &&
      "maxPlayers" in l.gameConfig &&
      l.gameConfig.maxPlayers !== undefined &&
      "numClients" in l &&
      l.numClients !== undefined &&
      l.gameConfig.maxPlayers <= l.numClients
    ) {
      publicLobbyIDs.delete(l.gameID);
      return;
    }
  });

  // Update the JSON string
  publicLobbiesJsonStr = JSON.stringify({
    lobbies: lobbyInfos,
  } satisfies ApiPublicLobbiesResponse);

  return publicLobbyIDs.size;
}

// Function to schedule a new public game
async function schedulePublicGame(playlist: MapPlaylist) {
  const gameID = generateID();
  publicLobbyIDs.add(gameID);
  pendingLobbyIDs.add(gameID);

  const workerPath = config.workerPath(gameID);

  // Send request to the worker to start the game
  try {
    const response = await fetch(
      `http://localhost:${config.workerPort(gameID)}/api/create_game/${gameID}`,
      {
        body: JSON.stringify(playlist.gameConfig()),
        headers: {
          "Content-Type": "application/json",
          [config.adminHeader()]: config.adminToken(),
        },
        method: "POST",
      },
    );

    if (!response.ok) {
      throw new Error(`Failed to schedule public game: ${response.statusText}`);
    }

    const data = await response.json();
    pendingLobbyIDs.delete(gameID);
  } catch (error) {
    log.error(`Failed to schedule public game on worker ${workerPath}:`, error);
    pendingLobbyIDs.delete(gameID);
    publicLobbyIDs.delete(gameID);
    throw error;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// SPA fallback route
app.get("*", function (req, res) {
  res.sendFile(path.join(__dirname, "../../static/index.html"));
});
