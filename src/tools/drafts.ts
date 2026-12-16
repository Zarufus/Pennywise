import type { GraphClient } from "../graph/graphClient.js";
import type { MailView } from "../core/types.js";
import { addr, clip } from "./util.js";

const ORIGINAL_MAX = 8000;
const REPLY_MAX = 12000;

/**
 * Entfernt den zitierten Originaltext, den Outlook beim Antworten unter den Entwurf setzt
 * (Trennlinie «____», «-----Original Message-----» oder Kopfblock «Von:/Gesendet:»).
 * Die Anfrage wird in der Vorschau separat angezeigt.
 */
export function stripQuoted(text: string): string {
  const markers = [
    /\n\s*_{10,}\s*\n/,
    /\n\s*-{3,}\s*(Original Message|Ursprüngliche Nachricht|Message d'origine|Messaggio originale)\s*-{0,}/i,
    /\n\s*(Von|From|De|Da):\s.*\n\s*(Gesendet|Sent|Envoyé|Inviato|Datum|Date):/i,
  ];
  let cut = text.length;
  for (const m of markers) {
    const hit = m.exec(text);
    if (hit && hit.index < cut) cut = hit.index;
  }
  return text.slice(0, cut).trim();
}

export interface DraftSnapshot {
  reply: MailView;
  original?: MailView;
  /** Stand des Entwurfs zum Zeitpunkt der Vorschau – gesendet wird nur genau dieser Stand */
  lastModified: string;
  summary: string;
}

/** Liest Entwurf und (falls vorhanden) die ursprüngliche Mail für die Vorschau. */
export async function snapshotDraft(graph: GraphClient, draftId: string, originalId?: string): Promise<DraftSnapshot> {
  const d = await graph.get(`/me/messages/${encodeURIComponent(draftId)}`, {
    $select: "id,subject,toRecipients,ccRecipients,body,webLink,conversationId,lastModifiedDateTime,isDraft",
  });
  if (!d.isDraft) throw new Error("Die Nachricht ist kein Entwurf (mehr).");

  const reply: MailView = {
    to: (d.toRecipients ?? []).map(addr),
    cc: (d.ccRecipients ?? []).map(addr),
    subject: d.subject,
    body: clip(stripQuoted(d.body?.content ?? ""), REPLY_MAX),
    link: d.webLink,
  };

  let original: MailView | undefined;
  const origFields = "id,subject,from,toRecipients,receivedDateTime,body,webLink,isDraft";
  try {
    let o: any;
    if (originalId) {
      o = await graph.get(`/me/messages/${encodeURIComponent(originalId)}`, { $select: origFields });
    } else if (d.conversationId) {
      // Neueste empfangene (nicht-Entwurf) Nachricht derselben Unterhaltung
      const res = await graph.get("/me/messages", {
        $filter: `conversationId eq '${String(d.conversationId).replace(/'/g, "''")}'`,
        $select: origFields,
        $top: 25,
      });
      o = (res.value ?? [])
        .filter((m: any) => !m.isDraft && m.id !== draftId)
        .sort((a: any, b: any) => String(b.receivedDateTime).localeCompare(String(a.receivedDateTime)))[0];
    }
    if (o) {
      original = {
        from: addr(o.from),
        to: (o.toRecipients ?? []).map(addr),
        subject: o.subject,
        received: o.receivedDateTime,
        body: clip(o.body?.content, ORIGINAL_MAX),
        link: o.webLink,
      };
    }
  } catch {
    // Ohne Original weiterfahren (z.B. Originalmail gelöscht) – die Antwort wird trotzdem gezeigt
  }

  const recipients = reply.to?.length ? reply.to.join(", ") : "(keine Empfänger)";
  return {
    reply,
    original,
    lastModified: d.lastModifiedDateTime,
    summary: `E-Mail senden an ${recipients} – «${reply.subject ?? ""}»`,
  };
}
