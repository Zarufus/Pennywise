import { describe, expect, it } from "vitest";
import { Assistant } from "../src/core/assistant.js";
import { Audit, type AuditEvent } from "../src/core/audit.js";
import type { LlmProvider, ProviderConversation } from "../src/llm/provider.js";
import type { ToolExecutorFn } from "../src/core/types.js";
import { ALL_TOOLS } from "../src/tools/index.js";
import { fakeGraph, testConfig } from "./helpers.js";

/** Scripted provider: führt die vorgegebenen Werkzeugaufrufe aus und gibt deren Ergebnisse zurück */
function scriptedProvider(calls: { name: string; input: unknown }[]) {
  const seen: { userText: string; results: string[] }[] = [];
  const provider: LlmProvider = {
    name: "fake",
    createConversation(): ProviderConversation {
      let count = 0;
      return {
        messageCount: () => count,
        async runTurn(userText: string, execute: ToolExecutorFn) {
          count += 2;
          const results: string[] = [];
          for (const c of calls) results.push((await execute(c.name, c.input)).content);
          seen.push({ userText, results });
          return { text: "fertig" };
        },
      };
    },
  };
  return { provider, seen };
}

const alice = { oid: "alice", name: "Alice" };

/** Graph-Routen für Entwurf d1 (Antwort auf m1) inkl. zitiertem Original im Entwurfstext */
function draftRoutes(version: () => string = () => "2026-12-04T08:00:00Z") {
  const original = {
    id: "m1",
    subject: "Budget",
    from: { emailAddress: { name: "Bob Muster", address: "bob@firma.ch" } },
    receivedDateTime: "2026-12-03T16:12:00Z",
    body: { content: "Hallo\nKönnen Sie das Budget freigeben?\nGruss Bob" },
    isDraft: false,
  };
  return {
    "GET /me/messages/d1": () => ({
      id: "d1",
      isDraft: true,
      subject: "AW: Budget",
      toRecipients: [{ emailAddress: { address: "bob@firma.ch" } }],
      conversationId: "conv-1",
      lastModifiedDateTime: version(),
      webLink: "https://outlook.office.com/d1",
      body: { content: "Gerne, freigegeben.\n\nVon: Bob Muster <bob@firma.ch>\nGesendet: Mittwoch, 3. Dezember 2026 17:12\nBetreff: Budget\n\nHallo ..." },
    }),
    "GET /me/messages/m1": () => original,
    "GET /me/messages": () => ({ value: [original, { id: "d1", isDraft: true, receivedDateTime: "2026-12-04T08:00:00Z" }] }),
  };
}
const mallory = { oid: "mallory", name: "Mallory" };

describe("Assistant – Bestätigungspflicht", () => {
  it("führt send_draft NICHT direkt aus, sondern zeigt Anfrage und Antwort zur Bestätigung", async () => {
    const { provider, seen } = scriptedProvider([{ name: "send_draft", input: { draftId: "d1", summary: "vom Modell behauptet" } }]);
    const events: AuditEvent[] = [];
    const a = new Assistant(provider, testConfig, ALL_TOOLS, new Audit((e) => events.push(e)));
    const { graph, calls } = fakeGraph(draftRoutes());

    const reply = await a.chat({ user: alice, conversationId: "web:1", text: "Sende den Entwurf", graph });

    expect(calls.some((c) => c.method === "POST")).toBe(false); // nichts gesendet
    expect(reply.pendingActions).toHaveLength(0); // keine zusätzliche einfache Bestätigung
    expect(reply.drafts).toHaveLength(1);
    const d = reply.drafts[0]!;
    expect(d.original?.from).toBe("Bob Muster <bob@firma.ch>");
    expect(d.original?.body).toContain("Können Sie das Budget freigeben?");
    expect(d.reply.body).toBe("Gerne, freigegeben.");
    expect(d.reply.to).toEqual(["bob@firma.ch"]);
    expect(seen[0]!.results[0]).toContain("BESTÄTIGUNG_AUSSTEHEND");
    expect(events.some((e) => e.tool === "send_draft" && e.outcome === "pending")).toBe(true);
  });

  it("nur die Person selbst kann senden; danach wird gesendet und das Gespräch informiert", async () => {
    const { provider, seen } = scriptedProvider([{ name: "send_draft", input: { draftId: "d1" } }]);
    const a = new Assistant(provider, testConfig, ALL_TOOLS, new Audit(() => {}));
    const { graph, calls } = fakeGraph({ ...draftRoutes(), "POST /me/messages/d1/send": () => undefined });
    const reply = await a.chat({ user: alice, conversationId: "web:1", text: "x", graph });
    const id = reply.drafts[0]!.sendActionId;

    expect(await a.confirm(mallory, id, graph)).toContain("nicht mehr gültig");
    expect(calls.some((c) => c.url.pathname.endsWith("/send"))).toBe(false);

    const res = await a.confirm(alice, id, graph);
    expect(res).toContain("Erledigt");
    expect(res).toContain("bob@firma.ch"); // Zusammenfassung aus Graph, nicht vom Modell
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toContain("POST /v1.0/me/messages/d1/send");

    // Zweite Bestätigung derselben Aktion schlägt fehl (kein doppelter Versand)
    expect(await a.confirm(alice, id, graph)).toContain("nicht mehr gültig");

    // Nächster Turn erhält Hinweis über die ausgeführte Aktion
    await a.chat({ user: alice, conversationId: "web:1", text: "und jetzt?", graph });
    expect(seen[1]!.userText).toContain("Die Person hat bestätigt");
  });

  it("sendet nicht, wenn der Entwurf nach der Vorschau verändert wurde", async () => {
    const { provider } = scriptedProvider([{ name: "send_draft", input: { draftId: "d1" } }]);
    const a = new Assistant(provider, testConfig, ALL_TOOLS, new Audit(() => {}));
    let version = "2026-12-04T08:00:00Z";
    const routes = draftRoutes(() => version);
    const { graph, calls } = fakeGraph({ ...routes, "POST /me/messages/d1/send": () => undefined });
    const reply = await a.chat({ user: alice, conversationId: "web:1", text: "x", graph });

    version = "2026-12-04T08:05:00Z"; // in Outlook bearbeitet
    const res = await a.confirm(alice, reply.drafts[0]!.sendActionId, graph);
    expect(res).toContain("NICHT gesendet");
    expect(calls.some((c) => c.url.pathname.endsWith("/send"))).toBe(false);
  });

  it("Antwortentwurf: zeigt die ursprüngliche Anfrage und die Antwort ohne Zitat, mit Senden-Schaltfläche", async () => {
    const { provider, seen } = scriptedProvider([{ name: "create_reply_draft", input: { messageId: "m1", replyText: "Gerne, freigegeben." } }]);
    const a = new Assistant(provider, testConfig, ALL_TOOLS, new Audit(() => {}));
    const { graph, calls } = fakeGraph({ ...draftRoutes(), "POST /me/messages/m1/createReply": () => ({ id: "d1", subject: "AW: Budget" }) });
    const reply = await a.chat({ user: alice, conversationId: "web:1", text: "x", graph });

    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ comment: "Gerne, freigegeben." });
    expect(reply.drafts).toHaveLength(1);
    expect(reply.drafts[0]!.original?.subject).toBe("Budget");
    expect(reply.drafts[0]!.reply.body).not.toContain("Von:");
    expect(reply.pendingActions).toHaveLength(0);
    expect(seen[0]!.results[0]).toContain("ENTWURF_ERSTELLT");
    // Original direkt per ID gelesen (keine Suche über die Unterhaltung nötig)
    expect(calls.some((c) => c.url.pathname === "/v1.0/me/messages/m1")).toBe(true);
  });

  it("«Entwurf löschen» löscht nur Entwürfe und nur für die eigene Person", async () => {
    const { provider } = scriptedProvider([{ name: "send_draft", input: { draftId: "d1" } }]);
    const a = new Assistant(provider, testConfig, ALL_TOOLS, new Audit(() => {}));
    const { graph, calls } = fakeGraph({ ...draftRoutes(), "DELETE /me/messages/d1": () => undefined });
    const reply = await a.chat({ user: alice, conversationId: "web:1", text: "x", graph });
    const id = reply.drafts[0]!.sendActionId;

    expect(await a.discardDraft(mallory, id, graph)).toContain("nicht mehr gültig");
    expect(await a.discardDraft(alice, id, graph)).toContain("gelöscht");
    expect(calls.some((c) => c.method === "DELETE" && c.url.pathname === "/v1.0/me/messages/d1")).toBe(true);
    expect(await a.confirm(alice, id, graph)).toContain("nicht mehr gültig"); // danach nicht mehr sendbar
  });

  it("lehnt ungültige Werkzeugeingaben mit Fehlermeldung ab", async () => {
    const { provider, seen } = scriptedProvider([
      { name: "create_event", input: { subject: "X", start: "morgen", end: "2026-12-04T10:00" } },
      { name: "gibt_es_nicht", input: {} },
    ]);
    const a = new Assistant(provider, testConfig, ALL_TOOLS, new Audit(() => {}));
    const { graph } = fakeGraph({});
    const reply = await a.chat({ user: alice, conversationId: "web:1", text: "x", graph });
    expect(reply.pendingActions).toHaveLength(0);
    expect(seen[0]!.results[0]).toContain("Ungültige Eingabe: start");
    expect(seen[0]!.results[1]).toContain("Unbekanntes Werkzeug");
  });

  it("write-safe Werkzeuge laufen direkt; schlägt die Vorschau fehl, bleibt der Entwurf trotzdem gültig", async () => {
    const { provider, seen } = scriptedProvider([{ name: "create_reply_draft", input: { messageId: "m1", replyText: "Danke!" } }]);
    const a = new Assistant(provider, testConfig, ALL_TOOLS, new Audit(() => {}));
    const { graph, calls } = fakeGraph({ "POST /me/messages/m1/createReply": () => ({ id: "d9", subject: "AW: X" }) });
    const reply = await a.chat({ user: alice, conversationId: "web:1", text: "x", graph });
    expect(reply.drafts).toHaveLength(0);
    expect(calls[0]!.body).toEqual({ comment: "Danke!" });
    expect(seen[0]!.results[0]).toContain('"draftId":"d9"');
  });

  it("trennt Gespräche strikt pro Person", async () => {
    const counts: string[] = [];
    const provider: LlmProvider = {
      name: "fake",
      createConversation() {
        const id = String(counts.length);
        counts.push(id);
        return { messageCount: () => 0, runTurn: async () => ({ text: id }) };
      },
    };
    const a = new Assistant(provider, testConfig, ALL_TOOLS, new Audit(() => {}));
    const { graph } = fakeGraph({});
    const r1 = await a.chat({ user: alice, conversationId: "teams:c", text: "x", graph });
    const r2 = await a.chat({ user: mallory, conversationId: "teams:c", text: "x", graph });
    const r3 = await a.chat({ user: alice, conversationId: "teams:c", text: "x", graph });
    expect(r1.text).toBe("0");
    expect(r2.text).toBe("1");
    expect(r3.text).toBe("0");
  });
});
