/**
 * Klickbare Demo der Web-Oberfläche: echte Darstellungsbausteine (Stil, Markdown, Entwurfsvorschau),
 * aber simulierte Antworten und erfundene Daten – keine Anmeldung, kein Microsoft 365, kein Sprachmodell.
 */
import { renderMarkdown, escapeHtml } from "../web/src/markdown";
import { draftPreviewHtml, type DraftPreview } from "../web/src/drafts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const messages = $("messages");
let loggedIn = false;
let draftCounter = 0;
let lastDraftEl: HTMLElement | null = null;

// ---------- Fiktive Beispieldaten ----------
const ME = "Maria Beispiel";
const peterMail = {
  from: "Peter Muster <peter.muster@beispiel.ch>",
  subject: "Freigabe Q1-Budget",
  received: new Date(Date.now() - 18 * 3600_000).toISOString(),
  body:
    "Guten Tag Frau Beispiel\n\nFür die Planung des ersten Quartals benötigen wir Ihre Freigabe des Budgets in der Höhe von CHF 480'000 (Details im Anhang). Die Abteilungsleitenden möchten bis Ende Woche mit der Umsetzung beginnen.\n\nKönnen Sie die Freigabe bis Freitag erteilen, oder sollen wir das Thema an der VR-Sitzung traktandieren?\n\nFreundliche Grüsse\nPeter Muster\nLeiter Finanzen",
};
const annaMail = {
  from: "Anna Beispiel <anna.beispiel@beispiel.ch>",
  subject: "Traktandenliste GL 18.12.",
  received: new Date(Date.now() - 5 * 3600_000).toISOString(),
  body: "Hallo Maria\n\nAnbei der Entwurf der Traktandenliste für die GL-Sitzung vom 18.12. Hast du Ergänzungen? Ich würde sie gerne morgen Mittag versenden.\n\nLiebe Grüsse\nAnna",
};

const LONG_REPLY =
  "Guten Tag Herr Muster\n\nBesten Dank für die Unterlagen. Ich erteile die Freigabe für das Q1-Budget unter dem Vorbehalt der Bestätigung durch den VR-Ausschuss Finanzen von heute Nachmittag. Sie erhalten bis morgen Mittag eine definitive Rückmeldung.\n\nDie Abteilungen können mit den vorbereitenden Arbeiten bereits beginnen.\n\nFreundliche Grüsse";
const SHORT_REPLY =
  "Guten Tag Herr Muster\n\nDanke – Freigabe erteilt, vorbehältlich VR-Ausschuss von heute. Definitive Rückmeldung bis morgen Mittag.\n\nFreundliche Grüsse";
const ANNA_REPLY =
  "Hallo Anna\n\nDanke für den Entwurf. Bitte ergänze unter «Varia» das Thema Nachfolgeplanung (15 Min.). Sonst passt es für mich – du kannst die Liste morgen versenden.\n\nLiebe Grüsse\nMaria";

// ---------- Simulierte Assistentin ----------
interface Turn { text: string; draft?: DraftPreview; confirm?: string; replaces?: boolean }

function draft(original: typeof peterMail, to: string, body: string): DraftPreview {
  draftCounter++;
  return {
    draftId: `demo-${draftCounter}`,
    sendActionId: `demo-send-${draftCounter}`,
    original,
    reply: { to: [to], subject: `AW: ${original.subject}`, body, link: "https://outlook.office.com/mail/drafts" },
  };
}

function respond(input: string): Turn {
  const t = input.toLowerCase();
  if (/heute|briefing|steht.*an/.test(t))
    return {
      text: `**Ihr Tag auf einen Blick**

**Top-Prioritäten**
- 14:00 VR-Ausschuss Finanzen: Unterlagen zum Budget 2027 noch nicht durchgesehen
- Antwort an Peter Muster zur Freigabe Q1-Budget – wartet seit gestern
- Aufgabe «Strategiepapier kommentieren» heute fällig

**Termine**
- 08:30–09:00 Jour fixe GL (Teams)
- 10:00–11:30 Projektreview «Digitalisierung»
- 14:00–16:00 VR-Ausschuss Finanzen, Sitzungszimmer 3

**Mails mit Handlungsbedarf (2 von 14 ungelesenen)**
- Peter Muster – «Freigabe Q1-Budget»: Entscheid erbeten
- Anna Beispiel – «Traktandenliste GL 18.12.»: Ergänzungen bis morgen

Soll ich eine Antwort an Peter Muster entwerfen?`,
    };
  if (/finde|vereinbar|plane|zeit mit|besprechung/.test(t))
    return {
      text: "Freie Zeitfenster mit **Peter Muster** nächste Woche (60 Min.):\n- Di 09:00–10:00 (alle verfügbar)\n- Mi 15:00–16:00 (alle verfügbar)\n\nIch habe den ersten Vorschlag zur Bestätigung vorbereitet.",
      confirm: "Termin «Budget Q1 – Nachbesprechung» am Di 09:00–10:00 mit Einladung an peter.muster@beispiel.ch, mit Teams-Link",
    };
  if (/kürzer|knapper|kurz/.test(t))
    return {
      text: "Ich habe eine **kürzere Fassung** erstellt und den vorherigen Entwurf gelöscht.",
      draft: draft(peterMail, "Peter Muster <peter.muster@beispiel.ch>", SHORT_REPLY),
      replaces: true,
    };
  if (/anna|traktand/.test(t))
    return {
      text: "Hier mein Vorschlag für Anna: Ergänzung **Nachfolgeplanung** unter Varia, ansonsten Zustimmung.",
      draft: draft(annaMail, "Anna Beispiel <anna.beispiel@beispiel.ch>", ANNA_REPLY),
    };
  if (/antwort|entw(u|ü)rf|entwirf|peter|ja\b|budget/.test(t))
    return {
      text: "Ich habe einen Antwortentwurf vorbereitet: **Freigabe unter Vorbehalt** der VR-Bestätigung, definitive Rückmeldung bis morgen Mittag. Bitte prüfen Sie ihn unten.",
      draft: draft(peterMail, "Peter Muster <peter.muster@beispiel.ch>", LONG_REPLY),
    };
  if (/mail|priori/.test(t))
    return {
      text: `**Mails, die Ihre Antwort brauchen**

1. **Peter Muster – «Freigabe Q1-Budget»** (gestern 16:12): Entscheid bis Freitag. *Vorschlag: Freigabe unter Vorbehalt VR.*
2. **Anna Beispiel – «Traktandenliste GL 18.12.»** (heute 07:40): Ergänzungen bis morgen Mittag.
3. **HR – «Nachfolgeplanung»** (Mo): Terminvorschlag erbeten.

Nur zur Kenntnis: 2 Newsletter, 1 Systembenachrichtigung.
Schreiben Sie z.B. «Entwirf eine Antwort an Peter» oder «Antwort an Anna».`,
    };
  if (/nächst|vorbereit|meeting|termin vor/.test(t) && !/finde|vereinbar|plane/.test(t))
    return {
      text: `**Vorbereitung: VR-Ausschuss Finanzen, heute 14:00–16:00**

**Ziel:** Budget 2027 zur Genehmigung an den Gesamt-VR empfehlen.

**Kontext**
- Budget-Unterlagen v3 von Peter Muster (gestern) – Personalkosten +4,2 % gegenüber Vorjahr
- Offene Frage aus der letzten Sitzung: Investitionsplan IT
- Dokument: *Budget_2027_v3.xlsx* (SharePoint Finanzen)

**Gesprächsleitfaden**
- Abweichungen > 5 % pro Bereich begründen lassen
- Entscheid zu Q1-Freigabe festhalten
- Nächste Schritte bis Gesamt-VR am 20.1.`,
    };
  if (/aufgabe|erinner|to.?do/.test(t))
    return /erinner/.test(t)
      ? { text: "Erledigt – Aufgabe **«Strategiepapier an GL verteilen»** in Microsoft To Do angelegt, fällig Freitag." }
      : {
          text: "**Offene Aufgaben diese Woche**\n- Strategiepapier kommentieren – *heute fällig*\n- Feedback Personalreglement an HR – Do\n- Reisekosten Q4 freigeben – Fr\n\nSoll ich Sie an etwas erinnern? Z.B. «Erinnere mich Freitag ans Strategiepapier».",
        };
  return {
    text: "In dieser Demo verstehe ich einige Beispielanfragen. Probieren Sie z.B.:\n- «Was steht heute an?»\n- «Welche Mails brauchen meine Antwort?»\n- «Entwirf eine Antwort an Peter» und danach «kürzer bitte»\n- «Finde nächste Woche eine Stunde mit Peter»\n- «Erinnere mich Freitag ans Strategiepapier»",
  };
}

// ---------- Oberfläche (gleiche Bausteine wie die echte Web-App) ----------
function toast(text: string) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function scroll() {
  messages.scrollTop = messages.scrollHeight;
}

function addMessage(role: "user" | "assistant" | "system", text: string) {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.innerHTML = role === "assistant" ? renderMarkdown(text) : escapeHtml(text).replace(/\n/g, "<br>");
  messages.appendChild(div);
  scroll();
  return div;
}

function addConfirm(summary: string) {
  const div = document.createElement("div");
  div.className = "action";
  div.innerHTML = `<div class="title">Bestätigung erforderlich</div><div>${escapeHtml(summary)}</div>
    <div class="buttons"><button class="ok">Bestätigen</button><button class="no">Verwerfen</button></div>`;
  const box = div.querySelector(".buttons")!;
  const [ok, no] = Array.from(div.querySelectorAll("button"));
  ok!.onclick = () => (box.textContent = `✅ Erledigt (simuliert): ${summary}`);
  no!.onclick = () => (box.textContent = `Verworfen: ${summary}`);
  messages.appendChild(div);
  scroll();
}

function addDraft(d: DraftPreview, replaces: boolean) {
  if (replaces && lastDraftEl) {
    lastDraftEl.classList.add("superseded");
    lastDraftEl.querySelector(".buttons")!.textContent = "🗑️ Durch neue Fassung ersetzt und gelöscht.";
  }
  const div = document.createElement("div");
  div.className = "draft";
  div.innerHTML = draftPreviewHtml(d);
  const box = div.querySelector(".buttons")!;
  div.querySelector<HTMLAnchorElement>("a.button")?.addEventListener("click", (e) => {
    e.preventDefault();
    toast("In der echten App öffnet sich hier der Entwurf in Outlook zum Bearbeiten.");
  });
  for (const b of Array.from(div.querySelectorAll<HTMLButtonElement>("button[data-act]"))) {
    b.onclick = () => {
      box.textContent =
        b.dataset.act === "confirm"
          ? `✅ Erledigt (simuliert): E-Mail an ${d.reply.to?.join(", ")} – «${d.reply.subject}» gesendet.`
          : "🗑️ Entwurf gelöscht.";
      if (div === lastDraftEl) lastDraftEl = null;
    };
  }
  messages.appendChild(div);
  lastDraftEl = div;
  scroll();
}

function send(text: string) {
  if (!text.trim()) return;
  addMessage("user", text);
  const btn = $<HTMLButtonElement>("btn-send");
  btn.disabled = true;
  const typing = addMessage("system", "Pennywise arbeitet …");
  typing.classList.add("typing");
  setTimeout(() => {
    typing.remove();
    const r = respond(text);
    addMessage("assistant", r.text);
    if (r.draft) addDraft(r.draft, !!r.replaces);
    if (r.confirm) addConfirm(r.confirm);
    btn.disabled = false;
    $<HTMLTextAreaElement>("input").focus();
  }, 650);
}

function welcome() {
  const div = addMessage(
    "assistant",
    "Guten Tag! Wie kann ich helfen? Klicken Sie oben auf einen Schnellzugriff oder probieren Sie eine dieser Anfragen:",
  );
  const ex = document.createElement("div");
  ex.className = "examples";
  ex.innerHTML = ["Entwirf eine Antwort an Peter", "Antwort an Anna", "Finde nächste Woche eine Stunde mit Peter", "Erinnere mich Freitag ans Strategiepapier"]
    .map((q) => `<button type="button">${escapeHtml(q)}</button>`)
    .join("");
  ex.querySelectorAll("button").forEach((b) => (b.onclick = () => send(b.textContent!)));
  div.appendChild(ex);
}

function render() {
  $("login").hidden = loggedIn;
  $("chat").hidden = !loggedIn;
  $("btn-logout").hidden = !loggedIn;
  $("btn-new").hidden = !loggedIn;
  $("user-name").textContent = loggedIn ? ME : "";
  if (loggedIn && !messages.childElementCount) welcome();
}

$("btn-login").onclick = () => {
  loggedIn = true;
  render();
};
$("btn-logout").onclick = () => {
  loggedIn = false;
  messages.innerHTML = "";
  lastDraftEl = null;
  render();
};
$("btn-new").onclick = () => {
  messages.innerHTML = "";
  lastDraftEl = null;
  render();
};
$("composer").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $<HTMLTextAreaElement>("input");
  const text = input.value;
  input.value = "";
  send(text);
});
$<HTMLTextAreaElement>("input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    $("composer").dispatchEvent(new Event("submit", { cancelable: true }));
  }
});
document.querySelectorAll<HTMLButtonElement>("#quick button").forEach((b) => (b.onclick = () => send(b.dataset.q!)));
render();
