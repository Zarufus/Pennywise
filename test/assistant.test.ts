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
const mallory = { oid: "mallory", name: "Mallory" };

describe("Assistant – Bestätigungspflicht", () => {
  it("führt send_draft NICHT direkt aus, sondern legt eine Bestätigung an", async () => {
    const { provider, seen } = scriptedProvider([{ name: "send_draft", input: { draftId: "d1", summary: "An Bob: Budget" } }]);
    const events: AuditEvent[] = [];
    const a = new Assistant(provider, testConfig, ALL_TOOLS, new Audit((e) => events.push(e)));
    const { graph, calls } = fakeGraph({});

    const reply = await a.chat({ user: alice, conversationId: "web:1", text: "Sende den Entwurf", graph });

    expect(calls).toHaveLength(0); // kein Graph-Aufruf
    expect(reply.pendingActions).toHaveLength(1);
    expect(reply.pendingActions[0]!.summary).toContain("An Bob: Budget");
    expect(seen[0]!.results[0]).toContain("BESTÄTIGUNG_AUSSTEHEND");
    expect(events.some((e) => e.tool === "send_draft" && e.outcome === "pending")).toBe(true);
  });

  it("nur die Person selbst kann bestätigen; danach wird ausgeführt und das Gespräch informiert", async () => {
    const { provider, seen } = scriptedProvider([{ name: "send_draft", input: { draftId: "d1", summary: "An Bob" } }]);
    const a = new Assistant(provider, testConfig, ALL_TOOLS, new Audit(() => {}));
    const { graph, calls } = fakeGraph({
      "GET /me/messages/d1": () => ({ isDraft: true, subject: "Budget", toRecipients: [] }),
      "POST /me/messages/d1/send": () => undefined,
    });
    const reply = await a.chat({ user: alice, conversationId: "web:1", text: "x", graph });
    const id = reply.pendingActions[0]!.id;

    expect(await a.confirm(mallory, id, graph)).toContain("nicht mehr gültig");
    expect(calls).toHaveLength(0);

    expect(await a.confirm(alice, id, graph)).toContain("Erledigt");
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toContain("POST /v1.0/me/messages/d1/send");

    // Zweite Bestätigung derselben Aktion schlägt fehl (kein doppelter Versand)
    expect(await a.confirm(alice, id, graph)).toContain("nicht mehr gültig");

    // Nächster Turn erhält Hinweis über die ausgeführte Aktion
    await a.chat({ user: alice, conversationId: "web:1", text: "und jetzt?", graph });
    expect(seen[1]!.userText).toContain("Die Person hat bestätigt");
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

  it("führt write-safe Werkzeuge (Entwurf) direkt aus", async () => {
    const { provider } = scriptedProvider([{ name: "create_reply_draft", input: { messageId: "m1", replyText: "Danke!" } }]);
    const a = new Assistant(provider, testConfig, ALL_TOOLS, new Audit(() => {}));
    const { graph, calls } = fakeGraph({ "POST /me/messages/m1/createReply": () => ({ id: "d9", subject: "AW: X" }) });
    const reply = await a.chat({ user: alice, conversationId: "web:1", text: "x", graph });
    expect(reply.pendingActions).toHaveLength(0);
    expect(calls[0]!.body).toEqual({ comment: "Danke!" });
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
