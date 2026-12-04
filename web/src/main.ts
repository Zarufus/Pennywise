import { PublicClientApplication, InteractionRequiredAuthError, type AccountInfo } from "@azure/msal-browser";
import { renderMarkdown, escapeHtml } from "./markdown";
import { draftPreviewHtml, type DraftPreview } from "./drafts";

interface PublicConfig { clientId: string; tenantId: string; scope: string }
interface PendingAction { id: string; summary: string }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const messages = $("messages");
let sessionId = crypto.randomUUID();
let msal: PublicClientApplication;
let account: AccountInfo | null = null;
let scope = "";

async function init() {
  const cfg: PublicConfig = await fetch("/api/public-config").then((r) => r.json());
  scope = cfg.scope;
  msal = new PublicClientApplication({
    auth: { clientId: cfg.clientId, authority: `https://login.microsoftonline.com/${cfg.tenantId}`, redirectUri: window.location.origin },
    cache: { cacheLocation: "sessionStorage" },
  });
  await msal.initialize();
  const result = await msal.handleRedirectPromise();
  account = result?.account ?? msal.getAllAccounts()[0] ?? null;
  render();
}

async function token(): Promise<string> {
  if (!account) throw new Error("Nicht angemeldet");
  try {
    return (await msal.acquireTokenSilent({ scopes: [scope], account })).accessToken;
  } catch (e) {
    if (e instanceof InteractionRequiredAuthError) {
      await msal.acquireTokenRedirect({ scopes: [scope], account });
    }
    throw e;
  }
}

async function api<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`/api/web${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await token()}` },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `Fehler ${res.status}`);
  return json as T;
}

function render() {
  const loggedIn = !!account;
  $("login").hidden = loggedIn;
  $("chat").hidden = !loggedIn;
  $("btn-logout").hidden = !loggedIn;
  $("btn-new").hidden = !loggedIn;
  $("user-name").textContent = account?.name ?? "";
  if (loggedIn && !messages.childElementCount) {
    addMessage("assistant", "Guten Tag! Wie kann ich helfen? Zum Beispiel: **«Was steht heute an?»**");
  }
}

function addMessage(role: "user" | "assistant" | "system", text: string) {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.innerHTML = role === "assistant" ? renderMarkdown(text) : escapeHtml(text).replace(/\n/g, "<br>");
  messages.appendChild(div);
  messages.scrollTop = messages.scrollHeight;
  return div;
}

function addAction(a: PendingAction) {
  const div = document.createElement("div");
  div.className = "action";
  div.innerHTML = `<div class="title">Bestätigung erforderlich</div><div>${escapeHtml(a.summary)}</div>
    <div class="buttons"><button class="ok">Bestätigen</button><button class="no">Verwerfen</button></div>`;
  const [ok, no] = Array.from(div.querySelectorAll("button"));
  const decide = async (kind: "confirm" | "reject") => {
    ok!.disabled = no!.disabled = true;
    try {
      const r = await api<{ text: string }>(`/actions/${kind}`, { actionId: a.id });
      div.querySelector(".buttons")!.innerHTML = escapeHtml(r.text);
    } catch (e) {
      div.querySelector(".buttons")!.innerHTML = escapeHtml(String((e as Error).message));
    }
  };
  ok!.onclick = () => decide("confirm");
  no!.onclick = () => decide("reject");
  messages.appendChild(div);
  messages.scrollTop = messages.scrollHeight;
}

function addDraft(d: DraftPreview) {
  const div = document.createElement("div");
  div.className = "draft";
  div.innerHTML = draftPreviewHtml(d);
  const buttons = Array.from(div.querySelectorAll<HTMLButtonElement>("button[data-act]"));
  for (const b of buttons) {
    b.onclick = async () => {
      buttons.forEach((x) => (x.disabled = true));
      const box = div.querySelector(".buttons")!;
      try {
        const r = await api<{ text: string }>(`/actions/${b.dataset.act}`, { actionId: d.sendActionId });
        box.innerHTML = escapeHtml(r.text);
      } catch (e) {
        box.innerHTML = escapeHtml(String((e as Error).message));
      }
    };
  }
  messages.appendChild(div);
  messages.scrollTop = messages.scrollHeight;
}

async function send(text: string) {
  if (!text.trim()) return;
  addMessage("user", text);
  const btn = $<HTMLButtonElement>("btn-send");
  btn.disabled = true;
  const typing = addMessage("system", "Pennywise arbeitet …");
  typing.classList.add("typing");
  try {
    const r = await api<{ text: string; pendingActions: PendingAction[]; drafts: DraftPreview[] }>("/chat", { sessionId, text });
    typing.remove();
    addMessage("assistant", r.text);
    (r.drafts ?? []).forEach(addDraft);
    r.pendingActions.forEach(addAction);
  } catch (e) {
    typing.remove();
    addMessage("system", `Fehler: ${(e as Error).message}`);
  } finally {
    btn.disabled = false;
  }
}

$("btn-login").onclick = () => msal.loginRedirect({ scopes: [scope] });
$("btn-logout").onclick = () => msal.logoutRedirect({ account });
$("btn-new").onclick = async () => {
  await api("/reset", { sessionId }).catch(() => undefined);
  sessionId = crypto.randomUUID();
  messages.innerHTML = "";
  render();
};
$("composer").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $<HTMLTextAreaElement>("input");
  const text = input.value;
  input.value = "";
  void send(text);
});
$<HTMLTextAreaElement>("input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    $("composer").dispatchEvent(new Event("submit", { cancelable: true }));
  }
});
document.querySelectorAll<HTMLButtonElement>("#quick button").forEach((b) => (b.onclick = () => void send(b.dataset.q!)));

void init();
