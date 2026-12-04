import type { DraftPreview, MailView, PendingAction } from "../../core/types.js";

const PREVIEW_CHARS = 700;

/** Adaptive Card zur Bestätigung einer Aktion mit Aussenwirkung. */
export function confirmationCard(a: PendingAction) {
  return {
    type: "AdaptiveCard",
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    version: "1.5",
    body: [
      { type: "TextBlock", text: "Bestätigung erforderlich", weight: "Bolder", size: "Medium" },
      { type: "TextBlock", text: a.summary, wrap: true },
      { type: "TextBlock", text: "Gültig für 15 Minuten.", isSubtle: true, size: "Small", spacing: "Small" },
    ],
    actions: [
      { type: "Action.Submit", title: "Bestätigen", style: "positive", data: { pennywiseAction: "confirm", id: a.id } },
      { type: "Action.Submit", title: "Verwerfen", style: "destructive", data: { pennywiseAction: "reject", id: a.id } },
    ],
  };
}

/** Mailtext für Adaptive Cards: Teams braucht Leerzeilen für sichtbare Zeilenumbrüche */
export function cardText(s: string): string {
  return s.replace(/\r/g, "").replace(/\n{2,}/g, "\n").replace(/\n/g, "\n\n");
}

function formatDate(iso?: string) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("de-CH", { timeZone: "Europe/Zurich", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

function mailSection(title: string, m: MailView, id: string, kind: "original" | "reply") {
  const meta =
    kind === "original"
      ? [{ title: "Von", value: m.from ?? "" }, { title: "Erhalten", value: formatDate(m.received) }, { title: "Betreff", value: m.subject ?? "" }]
      : [
          { title: "An", value: (m.to ?? []).join(", ") },
          ...(m.cc?.length ? [{ title: "Cc", value: m.cc.join(", ") }] : []),
          { title: "Betreff", value: m.subject ?? "" },
        ];
  const long = m.body.length > PREVIEW_CHARS;
  const items: any[] = [
    { type: "TextBlock", text: title, weight: "Bolder", color: kind === "reply" ? "Accent" : "Default" },
    { type: "FactSet", facts: meta.map((f) => ({ title: f.title, value: cardText(f.value) })) },
    { type: "TextBlock", id: `${id}-short`, text: cardText(long ? m.body.slice(0, PREVIEW_CHARS) + " …" : m.body), wrap: true, spacing: "Small" },
  ];
  if (long) {
    items.push({ type: "TextBlock", id: `${id}-full`, text: cardText(m.body), wrap: true, isVisible: false, spacing: "Small" });
    items.push({
      type: "ActionSet",
      actions: [{ type: "Action.ToggleVisibility", title: "Ganzer Text ein/aus", targetElements: [`${id}-short`, `${id}-full`] }],
    });
  }
  return {
    type: "Container",
    style: kind === "reply" ? "emphasis" : "default",
    bleed: false,
    spacing: "Medium",
    items,
  };
}

/** Adaptive Card mit ursprünglicher Anfrage und vorgeschlagener Antwort. */
export function draftCard(d: DraftPreview) {
  const body: any[] = [{ type: "TextBlock", text: "Antwortvorschlag zur Prüfung", weight: "Bolder", size: "Medium" }];
  if (d.original) body.push(mailSection("Anfrage", d.original, "orig", "original"));
  body.push(mailSection("Vorgeschlagene Antwort", d.reply, "reply", "reply"));
  body.push({
    type: "TextBlock",
    text: "Noch nicht gesendet. Gesendet wird genau dieser Stand; wurde der Entwurf in Outlook geändert, bitte dort senden.",
    isSubtle: true,
    size: "Small",
    wrap: true,
  });
  const actions: any[] = [
    { type: "Action.Submit", title: "Senden", style: "positive", data: { pennywiseAction: "confirm", id: d.sendActionId } },
  ];
  if (d.reply.link) actions.push({ type: "Action.OpenUrl", title: "In Outlook bearbeiten", url: d.reply.link });
  actions.push({ type: "Action.Submit", title: "Entwurf löschen", style: "destructive", data: { pennywiseAction: "discard", id: d.sendActionId } });
  return { type: "AdaptiveCard", $schema: "http://adaptivecards.io/schemas/adaptive-card.json", version: "1.5", body, actions };
}
