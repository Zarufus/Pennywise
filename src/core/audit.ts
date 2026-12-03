/**
 * Audit-Protokoll: protokolliert WER WANN WELCHES Werkzeug genutzt hat – aber keine
 * Inhalte (keine Mailtexte, keine Prompts). Ausgabe als JSON-Zeilen nach stdout;
 * App Service / Container Apps leiten diese an Log Analytics weiter.
 */
export interface AuditEvent {
  type: "tool" | "confirm" | "reject" | "chat" | "error";
  userOid: string;
  tool?: string;
  risk?: string;
  outcome?: "ok" | "error" | "pending" | "denied";
  detail?: string;
  inputTokens?: number;
  outputTokens?: number;
}

export type AuditSink = (e: AuditEvent & { ts: string }) => void;

export const consoleAuditSink: AuditSink = (e) => {
  console.log(JSON.stringify({ audit: true, ...e }));
};

export class Audit {
  constructor(private readonly sink: AuditSink = consoleAuditSink) {}
  log(e: AuditEvent) {
    this.sink({ ...e, ts: new Date().toISOString() });
  }
}
