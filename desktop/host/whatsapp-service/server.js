"use strict";

const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const qrcode = require("qrcode");
const { Client, LocalAuth, MessageMedia } = require("whatsapp-web.js");
const { LoadUtils } = require("whatsapp-web.js/src/util/Injected/Utils");
const { ClientInfo } = require("whatsapp-web.js/src/structures");

const PORT = Number(process.env.WHATSAPP_SERVICE_PORT || 8765);
const DATA_DIR = process.env.WHATSAPP_DATA_DIR
  || process.env.DATA_DIR
  || path.join(os.homedir(), ".local", "share", "vay-tutor");
const AUTH_DIR = path.join(DATA_DIR, "whatsapp-auth");
const FILES_DIR = path.resolve(path.join(DATA_DIR, "files"));
const SERVICE_NAME = "vay-whatsapp";
const LOG_PATH = path.join(DATA_DIR, "logs", "whatsapp-client.log");

function readToken() {
  const fromEnv = String(process.env.WHATSAPP_SERVICE_TOKEN || "").trim();
  if (fromEnv) return fromEnv;
  const tokenFile = path.join(DATA_DIR, "whatsapp-token.txt");
  try {
    if (fs.existsSync(tokenFile)) return fs.readFileSync(tokenFile, "utf8").trim();
  } catch {
    // Ignore unreadable token file.
  }
  return "";
}

const SERVICE_TOKEN = readToken();

fs.mkdirSync(AUTH_DIR, { recursive: true });
fs.mkdirSync(FILES_DIR, { recursive: true });
fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });

let latestQr = null;
let connected = false;
let lastError = "";
let clientReady = false;
let initializing = true;
let lastEvent = "starting";
let connectedAt = null;
let client = null;
let resetInFlight = null;
let recoverTimer = null;
let readyFallbackTimer = null;

function markReady(source = "ready") {
  connected = true;
  clientReady = true;
  initializing = false;
  connectedAt = new Date().toISOString();
  latestQr = null;
  lastError = "";
  // Always report "ready" so the UI treats the link as finished.
  lastEvent = "ready";
  if (readyFallbackTimer) {
    clearTimeout(readyFallbackTimer);
    readyFallbackTimer = null;
  }
  logClient(source === "ready" ? "ready" : `ready (${source})`);
}

function clearReadyFallback() {
  if (!readyFallbackTimer) return;
  clearTimeout(readyFallbackTimer);
  readyFallbackTimer = null;
}

async function probePageReady(nextClient) {
  const page = nextClient.pupPage;
  if (!page) return { store: false, wwebjs: false, version: "" };
  try {
    return await page.evaluate(() => ({
      store: typeof window.Store !== "undefined",
      wwebjs: typeof window.WWebJS !== "undefined",
      version: window.Debug?.VERSION || "",
    }));
  } catch {
    return { store: false, wwebjs: false, version: "" };
  }
}

async function finishClientInjection(nextClient) {
  const page = nextClient.pupPage;
  if (!page) return false;
  const probe = await probePageReady(nextClient);
  if (!probe.store) return false;
  if (!probe.wwebjs) {
    logClient("loading WWebJS utils after Store inject stalled");
    await page.evaluate(LoadUtils);
  }
  if (!nextClient.info) {
    const raw = await page.evaluate(() => {
      try {
        return {
          ...window.Store.Conn.serialize(),
          wid: window.Store.User.getMaybeMePnUser() || window.Store.User.getMaybeMeLidUser(),
        };
      } catch (error) {
        return { error: error.message || String(error) };
      }
    });
    if (raw?.wid) {
      try {
        nextClient.info = new ClientInfo(nextClient, raw);
      } catch {
        nextClient.info = raw;
      }
      logClient("client.info restored");
    } else {
      logClient(`client.info missing wid: ${raw?.error || "unknown"}`);
      return false;
    }
  }
  return true;
}

async function waitUntilSendReady(nextClient, attempts = 45) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (client !== nextClient) return false;
    if (connected && clientReady && nextClient.info) return true;
    try {
      const state = await nextClient.getState().catch(() => null);
      const page = await probePageReady(nextClient);
      logClient(
        `ready wait ${attempt + 1}/${attempts} state=${state || "none"} info=${nextClient.info ? "yes" : "no"} store=${page.store} wwebjs=${page.wwebjs} ver=${page.version || "-"}`,
      );
      if (page.store && (!page.wwebjs || !nextClient.info)) {
        const finished = await finishClientInjection(nextClient).catch((error) => {
          logClient(`finish inject failed: ${error.message || error}`);
          return false;
        });
        if (finished) return true;
      }
      if (nextClient.info && page.wwebjs) return true;
    } catch (error) {
      logClient(`ready wait failed: ${error.message || error}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return Boolean(nextClient.info);
}

function scheduleReadyFallback(nextClient) {
  clearReadyFallback();
  readyFallbackTimer = setTimeout(async () => {
    readyFallbackTimer = null;
    if (connected && clientReady) return;
    if (client !== nextClient) return;
    const usable = await waitUntilSendReady(nextClient);
    if (usable) {
      markReady("fallback");
      await patchSendSeen(nextClient);
      return;
    }
    if (!(connected && clientReady)) {
      lastError = "WhatsApp linked the phone but did not finish opening. Refreshing…";
      lastEvent = "ready_timeout";
      scheduleRecover(lastError, { wipeSession: false });
    }
  }, 15000);
}

async function patchSendSeen(nextClient) {
  try {
    if (!nextClient?.pupPage) return;
    await nextClient.pupPage.evaluate(`(() => {
      if (!window.WWebJS || !window.Store) return;
      window.WWebJS.sendSeen = async (chatId) => {
        const chat = await window.WWebJS.getChat(chatId, { getAsModel: false });
        if (!chat) return false;
        try {
          if (window.Store.WAWebStreamModel?.Stream) {
            window.Store.WAWebStreamModel.Stream.markAvailable();
          }
          if (window.Store.SendSeen?.markSeen) {
            await window.Store.SendSeen.markSeen(chat);
          } else if (window.Store.SendSeen?.sendSeen) {
            await window.Store.SendSeen.sendSeen({ chat, threadId: undefined });
          }
          if (window.Store.WAWebStreamModel?.Stream) {
            window.Store.WAWebStreamModel.Stream.markUnavailable();
          }
        } catch (_) {
          // Sending can continue without read receipts.
        }
        return true;
      };
    })()`);
    logClient("sendSeen patched");
  } catch (error) {
    logClient(`sendSeen patch skipped: ${error.message || error}`);
  }
}

function logClient(message) {
  const line = `${new Date().toISOString()} ${message}\n`;
  try {
    fs.appendFileSync(LOG_PATH, line);
  } catch {
    // Ignore log write failures.
  }
  process.stdout.write(line);
}

function clearChromeLocks() {
  const sessionDir = path.join(AUTH_DIR, "session");
  for (const name of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) {
    try {
      fs.rmSync(path.join(sessionDir, name), { force: true });
    } catch {
      // Ignore.
    }
  }
}

function clearAuthDir() {
  try {
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup of a locked session.
  }
  fs.mkdirSync(AUTH_DIR, { recursive: true });
}

function scheduleRecover(reason, { wipeSession = false } = {}) {
  if (recoverTimer || resetInFlight) return;
  lastError = reason || lastError || "WhatsApp needs a fresh QR. Use Refresh QR if needed.";
  lastEvent = "recovering";
  logClient(`scheduling recover: ${lastError}`);
  recoverTimer = setTimeout(() => {
    recoverTimer = null;
    destroyClient()
      .then(() => startClient({ wipeSession }))
      .catch((error) => {
        initializing = false;
        lastError = error.message || String(error);
        lastEvent = "initialize_failed";
        logClient(`recover failed: ${lastError}`);
        scheduleRecover(lastError, { wipeSession: true });
      });
  }, 1500);
  // Keep the timer referenced so the process cannot exit while a recover is pending.
}

function attachClientHandlers(nextClient) {
  nextClient.on("qr", async (qr) => {
    connected = false;
    clientReady = false;
    connectedAt = null;
    initializing = false;
    lastEvent = "qr";
    logClient("qr received");
    try {
      latestQr = await qrcode.toDataURL(qr);
      lastError = "";
    } catch (error) {
      latestQr = null;
      lastError = error.message || String(error);
    }
  });

  nextClient.on("loading_screen", (percent, message) => {
    lastEvent = `loading:${percent}`;
    // WhatsApp Web reloads leave Puppeteer holding a detached frame; pause sends until ready again.
    if (connected || clientReady) {
      clientReady = false;
      lastError = "WhatsApp is refreshing. Wait a moment, then try Send again.";
      scheduleReadyFallback(nextClient);
    }
    logClient(`loading_screen ${percent} ${message || ""}`.trim());
  });

  nextClient.on("authenticated", () => {
    lastEvent = "authenticated";
    lastError = "";
    latestQr = null;
    logClient("authenticated");
    scheduleReadyFallback(nextClient);
  });

  nextClient.on("ready", () => {
    markReady("ready");
    patchSendSeen(nextClient).catch(() => {});
  });

  nextClient.on("change_state", (state) => {
    lastEvent = `state:${state}`;
    logClient(`change_state ${state}`);
    // Do not mark ready from CONNECTED alone — Store may still be incomplete for send.
  });

  nextClient.on("auth_failure", (message) => {
    connected = false;
    clientReady = false;
    connectedAt = null;
    initializing = false;
    lastEvent = "auth_failure";
    lastError = message || "WhatsApp authentication failed. Use Refresh QR and scan again.";
    logClient(`auth_failure ${lastError}`);
    scheduleRecover(lastError, { wipeSession: true });
  });

  nextClient.on("disconnected", (reason) => {
    connected = false;
    clientReady = false;
    connectedAt = null;
    latestQr = null;
    lastEvent = "disconnected";
    const detail = String(reason || "");
    lastError = detail
      ? `WhatsApp disconnected (${detail}).`
      : "WhatsApp disconnected.";
    logClient(`disconnected ${detail}`.trim());
    const wipe =
      /max qrcode retries/i.test(detail) ||
      /LOGOUT/i.test(detail) ||
      /NAVIGATION/i.test(detail);
    scheduleRecover(lastError, { wipeSession: wipe });
  });
}

function resolveChromePath() {
  const envPath = (process.env.WHATSAPP_CHROME_PATH || "").trim();
  if (envPath && fs.existsSync(envPath)) return envPath;

  const browsersRoot = path.join(__dirname, ".browsers", "chrome");
  if (fs.existsSync(browsersRoot)) {
    try {
      const versions = fs.readdirSync(browsersRoot).sort().reverse();
      for (const version of versions) {
        const candidate = path.join(
          browsersRoot,
          version,
          "chrome-mac-arm64",
          "Google Chrome for Testing.app",
          "Contents",
          "MacOS",
          "Google Chrome for Testing",
        );
        if (fs.existsSync(candidate)) return candidate;
      }
    } catch {
      // Fall through to other candidates.
    }
  }

  const bundled = path.join(
    __dirname,
    "node_modules",
    "puppeteer-core",
    ".local-chromium",
    "mac-1045629",
    "chrome-mac",
    "Chromium.app",
    "Contents",
    "MacOS",
    "Chromium",
  );
  if (fs.existsSync(bundled)) return bundled;
  return undefined;
}

function createClient() {
  const puppeteer = {
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
    ],
  };
  const executablePath = resolveChromePath();
  if (executablePath) {
    puppeteer.executablePath = executablePath;
    logClient(`using chrome ${executablePath}`);
  } else {
    logClient("using puppeteer default chrome");
  }

  const next = new Client({
    authStrategy: new LocalAuth({ dataPath: AUTH_DIR }),
    puppeteer,
    authTimeoutMs: 180000,
    // Keep issuing QR codes until the phone links; recover handler restarts if this still trips.
    qrMaxRetries: 20,
    takeoverOnConflict: true,
    // Let whatsapp-web.js use the current WhatsApp Web build; a pinned old HTML often hangs after auth.
  });
  attachClientHandlers(next);
  return next;
}

async function startClient({ wipeSession = false } = {}) {
  initializing = true;
  connected = false;
  clientReady = false;
  connectedAt = null;
  latestQr = null;
  lastEvent = wipeSession ? "resetting" : "starting";
  clearChromeLocks();
  if (wipeSession) {
    clearAuthDir();
    logClient("session wiped");
  }
  client = createClient();
  try {
    await client.initialize();
    logClient("initialize resolved");
  } catch (error) {
    initializing = false;
    lastError = error.message || String(error);
    lastEvent = "initialize_failed";
    logClient(`initialize failed: ${lastError}`);
    scheduleRecover(lastError, { wipeSession: /SingletonLock|profile directory|Failed to launch/i.test(lastError) });
    throw error;
  }
}

async function destroyClient() {
  clearReadyFallback();
  if (!client) {
    clearChromeLocks();
    return;
  }
  const previous = client;
  client = null;
  try {
    const browser = previous.pupBrowser;
    await previous.destroy();
    if (browser && typeof browser.process === "function") {
      const child = browser.process();
      if (child && !child.killed) {
        try {
          child.kill("SIGKILL");
        } catch {
          // Already gone.
        }
      }
    }
  } catch {
    // Browser may already be gone.
  }
  clearChromeLocks();
}

async function resetSession() {
  if (resetInFlight) return resetInFlight;
  if (recoverTimer) {
    clearTimeout(recoverTimer);
    recoverTimer = null;
  }
  resetInFlight = (async () => {
    lastError = "";
    try {
      if (client) {
        try {
          await client.logout();
        } catch {
          // Session may already be gone.
        }
      }
    } finally {
      await destroyClient();
      await startClient({ wipeSession: true });
    }
  })();
  try {
    await resetInFlight;
  } finally {
    resetInFlight = null;
  }
}

// Keep LocalAuth on disk across host restarts so one scan covers the day.
startClient({ wipeSession: false }).catch((error) => {
  lastError = error.message || String(error);
  initializing = false;
});

function digitsOnly(value) {
  return String(value || "").replace(/\D/g, "");
}

function chatIdFor(phone) {
  let digits = digitsOnly(phone);
  if (digits.length === 10) digits = `91${digits}`;
  if (digits.startsWith("0") && digits.length === 11) digits = `91${digits.slice(1)}`;
  return `${digits}@c.us`;
}

function authorized(req) {
  if (!SERVICE_TOKEN) return false;
  const header = String(req.get("x-vay-whatsapp-token") || "");
  const bearer = String(req.get("authorization") || "");
  const bearerToken = bearer.toLowerCase().startsWith("bearer ") ? bearer.slice(7).trim() : "";
  return header === SERVICE_TOKEN || bearerToken === SERVICE_TOKEN;
}

function requireAuth(req, res, next) {
  if (!SERVICE_TOKEN) {
    res.status(503).json({ error: "WhatsApp service token is not configured." });
    return;
  }
  if (!authorized(req)) {
    res.status(401).json({ error: "Unauthorized." });
    return;
  }
  next();
}

function allowedMediaPath(filePath, { imagesOnly = false, documentsOk = false } = {}) {
  if (!filePath || typeof filePath !== "string") return null;
  let resolved;
  try {
    resolved = path.resolve(filePath);
  } catch {
    return null;
  }
  const root = FILES_DIR.endsWith(path.sep) ? FILES_DIR : `${FILES_DIR}${path.sep}`;
  if (resolved !== FILES_DIR && !resolved.startsWith(root)) return null;
  if (imagesOnly && !/\.(jpe?g|png|webp)$/i.test(resolved)) return null;
  if (documentsOk && !/\.(jpe?g|png|webp|pdf|doc|docx|xls|xlsx|txt)$/i.test(resolved)) return null;
  if (!imagesOnly && !documentsOk && !/\.(jpe?g|png|webp)$/i.test(resolved)) return null;
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return null;
  return resolved;
}

function allowedImagePath(imagePath) {
  return allowedMediaPath(imagePath, { imagesOnly: true });
}

function isDetachedPageError(detail) {
  return /detached Frame|Execution context was destroyed|Target closed|Session closed|Protocol error|most likely because of a navigation/i.test(
    String(detail || ""),
  );
}

async function waitUntilClientReady(timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (connected && clientReady && client?.info) return true;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return Boolean(connected && clientReady && client?.info);
}

async function softRestartAfterDetach(reason) {
  logClient(`soft restart: ${reason}`);
  connected = false;
  clientReady = false;
  initializing = true;
  lastEvent = "recovering";
  lastError = "WhatsApp refreshed. Reconnecting…";
  if (recoverTimer) {
    clearTimeout(recoverTimer);
    recoverTimer = null;
  }
  await destroyClient();
  await startClient({ wipeSession: false });
  const ready = await waitUntilClientReady(90000);
  if (!ready) {
    throw new Error("WhatsApp is still reconnecting. Wait a few seconds and try Send again.");
  }
  lastError = "";
}

async function sendWithRetry(chatId, content, options = {}) {
  const opts = { sendSeen: false, ...options };
  const attempt = async () => {
    if (!client) throw new Error("WhatsApp is not connected. Scan the QR code first.");
    return client.sendMessage(chatId, content, opts);
  };
  try {
    return await attempt();
  } catch (error) {
    const detail = error.message || String(error);
    if (client && /sendSeen|markedUnread|Evaluation failed/i.test(detail) && !isDetachedPageError(detail)) {
      await patchSendSeen(client).catch(() => {});
      return attempt();
    }
    if (isDetachedPageError(detail)) {
      await softRestartAfterDetach(detail);
      return attempt();
    }
    throw error;
  }
}

function publicStatus() {
  return {
    service: SERVICE_NAME,
    connected: connected && clientReady,
    hasQr: Boolean(latestQr),
    initializing: Boolean(initializing) && !latestQr && !(connected && clientReady),
    connectedAt,
    lastEvent,
    error: lastError || "",
  };
}

const app = express();
app.use(express.json({ limit: "2mb" }));

app.get("/status", requireAuth, (_req, res) => {
  res.json(publicStatus());
});

app.get("/qr", requireAuth, (_req, res) => {
  if (connected && clientReady) {
    res.json({ ...publicStatus(), qr: null });
    return;
  }
  res.json({ ...publicStatus(), qr: latestQr });
});

app.post("/logout", requireAuth, async (_req, res) => {
  try {
    await resetSession();
    res.json({ service: SERVICE_NAME, ok: true, initializing: true });
  } catch (error) {
    res.status(502).json({
      service: SERVICE_NAME,
      error: error.message || String(error),
    });
  }
});

app.post("/send", requireAuth, async (req, res) => {
  const phone = req.body?.phone;
  const style = String(req.body?.style || "image").trim() || "image";
  const caption = String(req.body?.caption || "");
  const text = String(req.body?.text || caption || "");
  const filename = String(req.body?.filename || "").trim();
  try {
    if (!connected || !clientReady || !client) {
      res.status(409).json({ error: "WhatsApp is not connected. Scan the QR code first." });
      return;
    }
    if (!phone) {
      res.status(400).json({ error: "phone is required." });
      return;
    }
    if (!client.info) {
      res.status(409).json({ error: "WhatsApp is still finishing connection. Wait a few seconds and try Send again." });
      return;
    }
    const chatId = chatIdFor(phone);
    let message = null;

    if (style === "text") {
      if (!text.trim()) {
        res.status(400).json({ error: "text is required for text style." });
        return;
      }
      message = await sendWithRetry(chatId, text);
    } else if (style === "image" || style === "image_then_text" || style === "text_then_image") {
      const safePath = allowedImagePath(req.body?.imagePath);
      if (!safePath) {
        res.status(400).json({ error: "imagePath under the host files directory is required." });
        return;
      }
      const media = MessageMedia.fromFilePath(safePath);
      if (style === "text_then_image") {
        if (text.trim()) await sendWithRetry(chatId, text);
        message = await sendWithRetry(chatId, media);
      } else if (style === "image_then_text") {
        message = await sendWithRetry(chatId, media);
        if (text.trim()) await sendWithRetry(chatId, text);
      } else {
        message = await sendWithRetry(chatId, media, { caption });
      }
    } else if (style === "document") {
      const safePath = allowedMediaPath(req.body?.documentPath || req.body?.imagePath, { documentsOk: true });
      if (!safePath) {
        res.status(400).json({ error: "documentPath under the host files directory is required." });
        return;
      }
      const media = MessageMedia.fromFilePath(safePath);
      if (filename) media.filename = filename;
      message = await sendWithRetry(chatId, media, { caption, sendMediaAsDocument: true });
    } else {
      res.status(400).json({
        error: "style must be one of: text, image, document, image_then_text, text_then_image.",
      });
      return;
    }

    res.json({ service: SERVICE_NAME, ok: true, id: message?.id?._serialized || null, style });
  } catch (error) {
    const detail = error.message || String(error);
    logClient(`send failed: ${detail}`);
    const friendly = isDetachedPageError(detail)
      ? "WhatsApp Web refreshed mid-send. It is reconnecting — wait a few seconds and try Send again."
      : detail;
    res.status(502).json({ error: friendly });
  }
});

const server = http.createServer(app);
server.listen(PORT, "127.0.0.1", () => {
  process.stdout.write(`WhatsApp service listening on 127.0.0.1:${PORT}\n`);
});

// Keep-alive so orphaned Chromium exits cannot take the HTTP process down unnoticed.
setInterval(() => {
  if (!server.listening) {
    logClient("http server stopped listening; exiting for host restart");
    process.exit(1);
  }
}, 15000);

function shutdown(signal) {
  logClient(`shutdown ${signal || ""}`.trim());
  if (recoverTimer) clearTimeout(recoverTimer);
  server.close(() => {
    destroyClient().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
// Ignore hangup so a closing parent shell cannot tear down an authenticated session.
process.on("SIGHUP", () => {
  logClient("ignored SIGHUP");
});
process.on("exit", (code) => {
  try {
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} process exit code=${code}\n`);
  } catch {
    // Ignore.
  }
});
process.on("uncaughtException", (error) => {
  logClient(`uncaughtException ${error.message || error}`);
  scheduleRecover(error.message || String(error), { wipeSession: false });
});
process.on("unhandledRejection", (reason) => {
  const message = reason instanceof Error ? reason.message : String(reason);
  logClient(`unhandledRejection ${message}`);
  scheduleRecover(message, { wipeSession: false });
});
