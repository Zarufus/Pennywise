import type { AppConfig } from "../config.js";
import type { LlmProvider } from "../llm/provider.js";
import { GraphError, type GraphClient } from "../graph/graphClient.js";
import { toToolSpecs } from "../tools/index.js";
import { snapshotDraft } from "../tools/drafts.js";
import { deleteDraftById } from "../tools/mail.js";
import { Audit } from "./audit.js";
import { ConversationStore, PendingActionStore } from "./stores.js";
import { SYSTEM_PROMPT, contextLine } from "./systemPrompt.js";
import type { AssistantReply, DraftPreview, PendingAction, ToolContext, ToolDefinition, ToolOutcome, UserIdentity } from "./types.js";

/** Was während eines Gesprächsschritts für die Oberfläche anfällt */
interface TurnOutput {
  pending: PendingAction[];
  drafts: Map<string, DraftPreview>;
}

/**
 * Entwürfe dürfen länger zum Senden bereitliegen als andere Bestätigungen: Gesendet wird
 * ohnehin nur exakt der Stand, den die Person in der Vorschau gesehen hat.
 */
const DRAFT_SEND_TTL_MS = 4 * 3600_000;

export interface ChatRequest {
  user: UserIdentity;
  /** Kanal + Gesprächs-ID, z.B. "teams:<conversationId>" oder "web:<sessionId>" */
  conversationId: string;
  text: string;
  graph: GraphClient;
}

const MAX_TOOL_RESULT_CHARS = 40_000;

export class Assistant {
  private readonly toolsByName: Map<string, ToolDefinition<any>>;
  private readonly conversations: ConversationStore;
  readonly pending = new PendingActionStore();

  constructor(
    private readonly provider: LlmProvider,
    private readonly config: AppConfig,
    private readonly tools: ToolDefinition<any>[],
    private readonly audit = new Audit(),
    private readonly now: () => Date = () => new Date(),
  ) {
    this.toolsByName = new Map(tools.map((t) => [t.name, t]));
    this.conversations = new ConversationStore(config.CONVERSATION_TTL_MINUTES * 60_000);
  }

  private key(user: UserIdentity, conversationId: string) {
    // Benutzer-OID im Schlüssel: Gespräche sind strikt pro Person getrennt
    return `${user.oid}|${conversationId}`;
  }

  reset(user: UserIdentity, conversationId: string) {
    this.conversations.delete(this.key(user, conversationId));
  }

  async chat(req: ChatRequest): Promise<AssistantReply> {
    const key = this.key(req.user, req.conversationId);
    let item = this.conversations.get(key);
    let resetNote = "";
    if (item && item.conv.messageCount() > this.config.MAX_HISTORY_MESSAGES) {
      this.conversations.delete(key);
      item = undefined;
      resetNote = "_(Das Gespräch war sehr lang – ich habe einen neuen Kontext begonnen.)_\n\n";
    }
    item ??= this.conversations.set(key, this.provider.createConversation(SYSTEM_PROMPT, toToolSpecs(this.tools)));

    const ctx: ToolContext = { graph: req.graph, user: req.user, config: this.config, now: this.now };
    const turn: TurnOutput = { pending: [], drafts: new Map() };
    const notes = item.notes.splice(0);
    const userText = [contextLine(this.now(), this.config.IANA_TIMEZONE, req.user.name), ...notes, "", req.text].join("\n");

    const result = await item.conv.runTurn(
      userText,
      (name, input) => this.executeTool(name, input, ctx, key, turn),
      { maxIterations: this.config.MAX_TOOL_ITERATIONS },
    );
    this.audit.log({
      type: "chat",
      userOid: req.user.oid,
      outcome: result.refused ? "denied" : "ok",
      inputTokens: result.usage?.inputTokens,
      outputTokens: result.usage?.outputTokens,
    });
    return { text: resetNote + result.text, pendingActions: turn.pending, drafts: [...turn.drafts.values()] };
  }

  /** Führt ein Werkzeug aus – oder legt es bei Risiko «confirm» zur Bestätigung ab. */
  async executeTool(name: string, rawInput: unknown, ctx: ToolContext, convKey: string, turn: TurnOutput): Promise<ToolOutcome> {
    const tool = this.toolsByName.get(name);
    if (!tool) return { content: `Unbekanntes Werkzeug: ${name}`, isError: true };

    const parsed = tool.schema.safeParse(rawInput);
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i: { path: PropertyKey[]; message: string }) => `${i.path.map(String).join(".") || "(root)"}: ${i.message}`).join("; ");
      return { content: `Ungültige Eingabe: ${msg}`, isError: true };
    }

    // Entwurf versenden: Vorschau mit Anfrage und Antwort statt einfacher Bestätigung
    if (tool.risk === "confirm" && tool.sendsDraft) {
      try {
        const preview = await this.offerDraft(tool.sendsDraft(parsed.data), undefined, ctx, convKey, turn);
        this.audit.log({ type: "tool", userOid: ctx.user.oid, tool: name, risk: tool.risk, outcome: "pending" });
        return { content: draftHint(preview, "BESTÄTIGUNG_AUSSTEHEND"), isError: false };
      } catch (err) {
        this.audit.log({ type: "tool", userOid: ctx.user.oid, tool: name, risk: tool.risk, outcome: "error", detail: errorCode(err) });
        return { content: describeError(err), isError: true };
      }
    }

    if (tool.risk === "confirm") {
      const summary = tool.describe?.(parsed.data) ?? `${tool.name}`;
      const action = this.pending.add({ userOid: ctx.user.oid, toolName: tool.name, input: parsed.data, summary }, convKey);
      turn.pending.push(action);
      this.audit.log({ type: "tool", userOid: ctx.user.oid, tool: name, risk: tool.risk, outcome: "pending" });
      return {
        content: JSON.stringify({
          status: "BESTÄTIGUNG_AUSSTEHEND",
          aktion: summary,
          hinweis: "Die Aktion wurde NICHT ausgeführt. Die Person sieht eine Bestätigungsschaltfläche. Teile ihr kurz mit, was zur Bestätigung bereitliegt.",
        }),
        isError: false,
      };
    }

    try {
      const out = await tool.run(parsed.data, ctx);
      this.audit.log({ type: "tool", userOid: ctx.user.oid, tool: name, risk: tool.risk, outcome: "ok" });
      const produced = tool.producesDraft?.(out, parsed.data);
      if (produced) {
        try {
          const preview = await this.offerDraft(produced.draftId, produced.originalId, ctx, convKey, turn);
          return { content: draftHint(preview, "ENTWURF_ERSTELLT"), isError: false };
        } catch {
          // Vorschau nicht möglich – Entwurf existiert trotzdem; normales Ergebnis zurückgeben
        }
      }
      let content = JSON.stringify(out);
      if (content.length > MAX_TOOL_RESULT_CHARS) content = content.slice(0, MAX_TOOL_RESULT_CHARS) + "…[gekürzt]";
      return { content, isError: false };
    } catch (err) {
      this.audit.log({ type: "tool", userOid: ctx.user.oid, tool: name, risk: tool.risk, outcome: "error", detail: errorCode(err) });
      return { content: describeError(err), isError: true };
    }
  }

  /** Von der Person bestätigte Aktion ausführen – direkt, ohne erneute Beteiligung des Sprachmodells. */
  async confirm(user: UserIdentity, actionId: string, graph: GraphClient): Promise<string> {
    const action = this.pending.take(actionId, user.oid);
    if (!action) return "Diese Aktion ist nicht mehr gültig (abgelaufen, bereits erledigt oder nicht Ihre).";
    const tool = this.toolsByName.get(action.toolName)!;
    const ctx: ToolContext = { graph, user, config: this.config, now: this.now };
    try {
      await tool.run(action.input, ctx);
      this.audit.log({ type: "confirm", userOid: user.oid, tool: tool.name, outcome: "ok" });
      this.conversations.addNote(action.conversationKey, `[System: Die Person hat bestätigt; ausgeführt: ${action.summary}]`);
      return `✅ Erledigt: ${action.summary}`;
    } catch (err) {
      this.audit.log({ type: "confirm", userOid: user.oid, tool: tool.name, outcome: "error", detail: errorCode(err) });
      this.conversations.addNote(action.conversationKey, `[System: Ausführung fehlgeschlagen: ${action.summary}]`);
      return `❌ Fehlgeschlagen: ${action.summary} – ${describeError(err)}`;
    }
  }

  /**
   * Erstellt die Vorschau eines Entwurfs (Anfrage + Antwort) und eine daran gebundene
   * Senden-Bestätigung. Pro Entwurf und Gesprächsschritt nur einmal.
   */
  private async offerDraft(draftId: string, originalId: string | undefined, ctx: ToolContext, convKey: string, turn: TurnOutput) {
    const existing = turn.drafts.get(draftId);
    if (existing) return existing;
    const snap = await snapshotDraft(ctx.graph, draftId, originalId);
    const action = this.pending.add(
      {
        userOid: ctx.user.oid,
        toolName: "send_draft",
        // Zusammenfassung aus Graph, nicht vom Modell: zeigt die echten Empfänger
        input: { draftId, summary: snap.summary, expectedLastModified: snap.lastModified },
        summary: snap.summary,
      },
      convKey,
      DRAFT_SEND_TTL_MS,
    );
    const preview: DraftPreview = { draftId, original: snap.original, reply: snap.reply, sendActionId: action.id };
    turn.drafts.set(draftId, preview);
    return preview;
  }

  /** «Entwurf löschen» aus der Vorschau: verwirft die Senden-Bestätigung und löscht den Entwurf. */
  async discardDraft(user: UserIdentity, actionId: string, graph: GraphClient): Promise<string> {
    const action = this.pending.take(actionId, user.oid);
    if (!action || action.toolName !== "send_draft") return "Dieser Entwurf ist nicht mehr gültig.";
    const { draftId } = action.input as { draftId: string };
    try {
      await deleteDraftById({ graph }, draftId);
      this.audit.log({ type: "reject", userOid: user.oid, tool: "delete_draft", outcome: "ok" });
      this.conversations.addNote(action.conversationKey, `[System: Die Person hat den Entwurf gelöscht: ${action.summary}]`);
      return "🗑️ Entwurf gelöscht.";
    } catch (err) {
      this.audit.log({ type: "reject", userOid: user.oid, tool: "delete_draft", outcome: "error", detail: errorCode(err) });
      return `Entwurf konnte nicht gelöscht werden: ${describeError(err)}`;
    }
  }

  reject(user: UserIdentity, actionId: string): string {
    const action = this.pending.take(actionId, user.oid);
    if (!action) return "Diese Aktion ist nicht mehr gültig.";
    this.audit.log({ type: "reject", userOid: user.oid, tool: action.toolName });
    this.conversations.addNote(action.conversationKey, `[System: Die Person hat abgelehnt: ${action.summary}]`);
    return `Verworfen: ${action.summary}`;
  }
}

function errorCode(err: unknown) {
  return err instanceof GraphError ? `${err.status}:${err.code}` : err instanceof Error ? err.name : "unknown";
}

function describeError(err: unknown): string {
  if (err instanceof GraphError) {
    if (err.status === 403) return "Keine Berechtigung für diese Daten (403).";
    if (err.status === 404) return "Nicht gefunden (404) – evtl. gelöscht oder falsche ID.";
    return `Microsoft Graph Fehler ${err.status} (${err.code}): ${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

function draftHint(p: DraftPreview, status: string): string {
  return JSON.stringify({
    status,
    draftId: p.draftId,
    empfaenger: p.reply.to,
    betreff: p.reply.subject,
    hinweis:
      "Die Person sieht jetzt die ursprüngliche Anfrage und deinen Entwurf nebeneinander, mit den Schaltflächen «Senden», «In Outlook bearbeiten» und «Entwurf löschen». " +
      "Der Entwurf ist NICHT gesendet. Wiederhole den Entwurfstext nicht im Chat; fasse in einem Satz zusammen, was du vorschlägst, und nenne offene Punkte.",
  });
}
