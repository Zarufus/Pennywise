import { escapeHtml } from "./markdown";

export interface MailView { from?: string; to?: string[]; cc?: string[]; subject?: string; received?: string; body: string; link?: string }
export interface DraftPreview { draftId: string; original?: MailView; reply: MailView; sendActionId: string }

function fmtDate(iso?: string) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("de-CH", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

const safeLink = (url?: string) => (url && /^https:\/\//.test(url) ? url : undefined);

function meta(rows: [string, string | undefined][]) {
  return rows
    .filter(([, v]) => v)
    .map(([k, v]) => `<div class="meta"><span>${escapeHtml(k)}</span>${escapeHtml(v!)}</div>`)
    .join("");
}

/** HTML der Vorschaukarte: ursprüngliche Anfrage links, vorgeschlagene Antwort rechts (alles escaped). */
export function draftPreviewHtml(d: DraftPreview): string {
  const o = d.original;
  const r = d.reply;
  const original = o
    ? `<section class="mail original">
        <h4>Anfrage</h4>
        ${meta([["Von", o.from], ["Erhalten", fmtDate(o.received)], ["Betreff", o.subject]])}
        <div class="body">${escapeHtml(o.body)}</div>
      </section>`
    : "";
  const link = safeLink(r.link);
  return `<div class="draft-title">Antwortvorschlag zur Prüfung</div>
    <div class="draft-grid ${o ? "" : "single"}">
      ${original}
      <section class="mail reply">
        <h4>Vorgeschlagene Antwort</h4>
        ${meta([["An", r.to?.join(", ")], ["Cc", r.cc?.length ? r.cc.join(", ") : undefined], ["Betreff", r.subject]])}
        <div class="body">${escapeHtml(r.body)}</div>
      </section>
    </div>
    <div class="note">Noch nicht gesendet. Gesendet wird genau dieser Stand.</div>
    <div class="buttons">
      <button class="ok" data-act="confirm">Senden</button>
      ${link ? `<a class="button secondary-dark" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">In Outlook bearbeiten</a>` : ""}
      <button class="no" data-act="discard">Entwurf löschen</button>
    </div>`;
}
