/**
 * Background (service worker on Chromium, event page on Firefox): keeps a WebSocket to the
 * Momentum app, enforces the site policy on tabs, and restores blocked tabs when it ends.
 *
 * MV3 workers can be suspended (PLAN R9): an open WebSocket keeps Chromium's worker alive, an
 * alarm wakes it every 30 s to reconnect, and the last policy is cached in session storage so
 * blocking survives a restart of the worker.
 */
import {
  APP_PORT,
  type ClientMessage,
  type Connection,
  type PageRequest,
  type PageState,
  type ServerMessage,
  type StoredPolicy,
} from "./protocol";
import { blockedPageUrl, effectivePolicy, originalUrl, shouldBlock } from "./policy";

const BLOCKED_PAGE = chrome.runtime.getURL("blocked.html");
const TOKEN_KEY = "pairingToken";
const POLICY_KEY = "policy";
const ALARM = "momentum-keepalive";

let socket: WebSocket | null = null;
let connection: Connection = "offline";
let stored: StoredPolicy | null = null;
let retryDelay = 1_000;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let pendingPair: ((result: { ok: boolean; error?: string }) => void) | null = null;
let pendingEmergency: ((result: { ok: boolean; error?: string }) => void) | null = null;

function browserName(): string {
  const ua = navigator.userAgent;
  if (/Firefox\//.test(ua)) return "Firefox";
  if (/Edg\//.test(ua)) return "Edge";
  if (/OPR\//.test(ua)) return "Opera";
  if (/Vivaldi\//.test(ua)) return "Vivaldi";
  if (/Brave/i.test(ua) || "brave" in navigator) return "Brave";
  return "Chrome";
}

const version = chrome.runtime.getManifest().version;

async function getToken(): Promise<string | null> {
  const r = await chrome.storage.local.get(TOKEN_KEY);
  return typeof r[TOKEN_KEY] === "string" ? (r[TOKEN_KEY] as string) : null;
}

function send(msg: ClientMessage): boolean {
  if (socket?.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify(msg));
  return true;
}

// ---------------------------------------------------------------------------------------------
// Connection
// ---------------------------------------------------------------------------------------------

/** Opens the socket; `pairCode` pairs instead of saying hello. */
async function connect(pairCode?: string): Promise<void> {
  if (socket && socket.readyState <= WebSocket.OPEN) {
    if (pairCode && socket.readyState === WebSocket.OPEN) {
      // Re-open so the first message is the pairing request.
      socket.close();
    } else {
      return;
    }
  }
  const token = await getToken();
  if (!token && !pairCode) {
    connection = "unpaired";
    return;
  }
  clearTimeout(retryTimer);
  connection = "connecting";
  let ws: WebSocket;
  try {
    ws = new WebSocket(`ws://127.0.0.1:${APP_PORT}`);
  } catch {
    scheduleRetry();
    return;
  }
  socket = ws;
  ws.onopen = () => {
    retryDelay = 1_000;
    const hello: ClientMessage = pairCode
      ? { type: "pair", code: pairCode, browser: browserName(), version }
      : { type: "hello", token: token!, browser: browserName(), version };
    ws.send(JSON.stringify(hello));
  };
  ws.onmessage = (e) => {
    try {
      void onMessage(JSON.parse(String(e.data)) as ServerMessage);
    } catch {
      /* ignore malformed frames */
    }
  };
  ws.onclose = () => {
    if (socket !== ws) return;
    socket = null;
    if (connection !== "unpaired") connection = "offline";
    pendingPair?.({ ok: false, error: "offline" });
    pendingPair = null;
    void enforceAll();
    scheduleRetry();
  };
  ws.onerror = () => ws.close();
}

function scheduleRetry() {
  if (connection === "unpaired") return;
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => void connect(), retryDelay);
  retryDelay = Math.min(retryDelay * 2, 30_000);
}

async function onMessage(msg: ServerMessage) {
  switch (msg.type) {
    case "paired":
      await chrome.storage.local.set({ [TOKEN_KEY]: msg.token });
      connection = "connected";
      pendingPair?.({ ok: true });
      pendingPair = null;
      break;
    case "welcome":
      connection = "connected";
      break;
    case "unpaired":
      await chrome.storage.local.remove(TOKEN_KEY);
      connection = "unpaired";
      await setPolicy(null);
      socket?.close();
      break;
    case "pairFailed":
      pendingPair?.({ ok: false, error: msg.reason });
      pendingPair = null;
      socket?.close();
      connection = (await getToken()) ? "offline" : "unpaired";
      break;
    case "state":
      await setPolicy({ policy: msg.policy, receivedAt: Date.now() });
      break;
    case "emergency":
      pendingEmergency?.({ ok: msg.ok, error: msg.error });
      pendingEmergency = null;
      break;
    case "pong":
      break;
  }
}

// ---------------------------------------------------------------------------------------------
// Enforcement
// ---------------------------------------------------------------------------------------------

async function setPolicy(next: StoredPolicy | null) {
  stored = next;
  await chrome.storage.session.set({ [POLICY_KEY]: next });
  await enforceAll();
}

function currentPolicy() {
  return effectivePolicy(stored, connection === "connected", Date.now());
}

/** Blocks matching tabs and restores tabs that no longer need to be blocked. */
async function enforceAll() {
  const policy = currentPolicy();
  const tabs = await chrome.tabs.query({});
  await Promise.all(
    tabs.map(async (tab) => {
      if (tab.id === undefined) return;
      const original = originalUrl(BLOCKED_PAGE, tab.url ?? tab.pendingUrl);
      if (original) {
        if (!shouldBlock(policy, original)) {
          await chrome.tabs.update(tab.id, { url: original }).catch(() => {});
        }
      } else if (shouldBlock(policy, tab.url ?? tab.pendingUrl)) {
        await block(tab.id, (tab.url ?? tab.pendingUrl)!);
      }
    }),
  );
  await updateBadge();
}

async function block(tabId: number, url: string) {
  await chrome.tabs.update(tabId, { url: blockedPageUrl(BLOCKED_PAGE, url) }).catch(() => {});
}

async function updateBadge() {
  const policy = currentPolicy();
  const text =
    connection === "unpaired" ? "!" : connection === "connected" ? (policy ? "●" : "") : "";
  await chrome.action.setBadgeText({ text }).catch(() => {});
  await chrome.action
    .setBadgeBackgroundColor({ color: policy?.categoryColor ?? "#6B6B73" })
    .catch(() => {});
}

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (!change.url) return;
  void ensureLoaded().then(() => {
    if (shouldBlock(currentPolicy(), change.url)) void block(tabId, change.url!);
  });
});

// ---------------------------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------------------------

let loaded: Promise<void> | null = null;

/** Restores the cached policy after the worker was suspended. */
function ensureLoaded(): Promise<void> {
  loaded ??= chrome.storage.session.get(POLICY_KEY).then((r) => {
    stored ??= (r[POLICY_KEY] as StoredPolicy | null | undefined) ?? null;
  });
  return loaded;
}

async function wake() {
  await ensureLoaded();
  await connect();
  await enforceAll();
}

chrome.runtime.onStartup.addListener(() => void wake());
chrome.runtime.onInstalled.addListener(() => void wake());
chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name !== ALARM) return;
  if (!send({ type: "ping" })) void connect();
  void enforceAll();
});

chrome.runtime.onMessage.addListener((req: PageRequest, sender, reply) => {
  // Only our own pages (popup, blocked page) talk to the background.
  if (sender.id !== chrome.runtime.id) return false;
  switch (req.type) {
    case "getState":
      void ensureLoaded()
        .then(getToken)
        .then((token) => {
          const state: PageState = { connection, paired: !!token, stored };
          reply(state);
        });
      return true;
    case "pair":
      pendingPair?.({ ok: false, error: "superseded" });
      pendingPair = reply;
      void connect(req.code.trim());
      return true;
    case "emergency":
      pendingEmergency = reply;
      if (!send({ type: "emergency" })) {
        pendingEmergency = null;
        reply({ ok: false, error: "offline" });
      }
      return true;
  }
  return false;
});

void wake();
