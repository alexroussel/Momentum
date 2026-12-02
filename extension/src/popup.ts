/** Toolbar popup: connection state, pairing with the code shown in Momentum, what's blocked. */
import { formatClock, remainingNow } from "./policy";
import type { PageState } from "./protocol";

const t = (key: string, subs?: string | string[]) => chrome.i18n.getMessage(key, subs) || key;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

$("codeLabel").textContent = t("popupCodeLabel");
$("pairButton").textContent = t("popupPair");
$("hint").textContent = t("popupHint");

async function render() {
  const state = (await chrome.runtime.sendMessage({ type: "getState" })) as PageState;
  const status = $("status");
  status.dataset.state = state.connection;
  status.textContent = t(`status_${state.connection}`);
  $("pair").hidden = state.paired && state.connection !== "unpaired";

  const policy = state.stored?.policy;
  const summary = $("summary");
  if (!state.paired) {
    summary.textContent = t("popupUnpaired");
  } else if (state.connection !== "connected") {
    summary.textContent = t("popupOffline");
  } else if (policy?.active && state.stored) {
    summary.textContent = t("popupBlocking", [
      policy.intent || t("blockedNoIntent"),
      formatClock(remainingNow(state.stored, Date.now())),
    ]);
  } else if (policy?.emergencyUntil) {
    summary.textContent = t("popupEmergency");
  } else {
    summary.textContent = t("popupIdle");
  }
}

$<HTMLFormElement>("pair").addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = $<HTMLInputElement>("code").value;
  const note = $("note");
  note.textContent = t("popupPairing");
  const result = (await chrome.runtime.sendMessage({ type: "pair", code })) as {
    ok: boolean;
    error?: string;
  };
  note.textContent = result.ok
    ? t("popupPaired")
    : result.error === "offline"
      ? t("popupAppNotRunning")
      : t("popupWrongCode");
  void render();
});

void render();
setInterval(() => void render(), 1_000);
