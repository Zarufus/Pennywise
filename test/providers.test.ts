import { describe, expect, it } from "vitest";
import { ClaudeConversation } from "../src/llm/claudeFoundry.js";
import { AzureOpenAIConversation } from "../src/llm/azureOpenAI.js";
import type { ToolSpec } from "../src/core/types.js";

const tools: ToolSpec[] = [{ name: "list_tasks", description: "Aufgaben", inputSchema: { type: "object", properties: {} } }];

function fakeClaude(responses: any[]) {
  const requests: any[] = [];
  const client = {
    beta: {
      messages: {
        create: async (params: any) => {
          requests.push(structuredClone(params));
          return responses.shift();
        },
      },
    },
  } as any;
  return { client, requests };
}

const usage = { input_tokens: 10, output_tokens: 5 };

describe("ClaudeConversation", () => {
  it("führt parallele Werkzeugaufrufe aus, gibt alle Ergebnisse in EINER Nachricht zurück und bewahrt Thinking-Blöcke", async () => {
    const thinking = { type: "thinking", thinking: "", signature: "sig" };
    const { client, requests } = fakeClaude([
      {
        stop_reason: "tool_use",
        usage,
        content: [
          thinking,
          { type: "tool_use", id: "t1", name: "list_tasks", input: {} },
          { type: "tool_use", id: "t2", name: "list_tasks", input: {} },
        ],
      },
      { stop_reason: "end_turn", usage, content: [{ type: "text", text: "Sie haben 2 Aufgaben." }] },
    ]);
    const conv = new ClaudeConversation(client, "claude-opus-5-5", "medium", "SYS", tools);
    const executed: string[] = [];
    const res = await conv.runTurn("Hallo", async (name) => (executed.push(name), { content: "[]", isError: false }), { maxIterations: 5 });

    expect(res.text).toBe("Sie haben 2 Aufgaben.");
    expect(executed).toHaveLength(2);
    const second = requests[1];
    expect(second.model).toBe("claude-opus-5-5");
    expect(second.thinking).toEqual({ type: "adaptive" });
    expect(second.output_config).toEqual({ effort: "medium" });
    expect(second.system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(second.messages[1].content[0]).toEqual(thinking); // unverändert zurückgegeben
    const toolResultMsg = second.messages[2];
    expect(toolResultMsg.role).toBe("user");
    expect(toolResultMsg.content.map((b: any) => b.tool_use_id)).toEqual(["t1", "t2"]);
    expect(res.usage).toEqual({ inputTokens: 20, outputTokens: 10 });
  });

  it("behandelt Ablehnungen (refusal), ohne den Verlauf zu beschädigen", async () => {
    const { client, requests } = fakeClaude([
      { stop_reason: "refusal", usage, content: [] },
      { stop_reason: "end_turn", usage, content: [{ type: "text", text: "ok" }] },
    ]);
    const conv = new ClaudeConversation(client, "m", "low", "SYS", tools);
    const r1 = await conv.runTurn("böse", async () => ({ content: "", isError: false }), { maxIterations: 3 });
    expect(r1.refused).toBe(true);
    expect(conv.messageCount()).toBe(0);
    await conv.runTurn("gut", async () => ({ content: "", isError: false }), { maxIterations: 3 });
    expect(requests[1].messages).toEqual([{ role: "user", content: "gut" }]);
  });

  it("bricht nach maxIterations ab und hinterlässt einen gültigen Verlauf", async () => {
    const loop = () => ({ stop_reason: "tool_use", usage, content: [{ type: "tool_use", id: "x", name: "list_tasks", input: {} }] });
    const { client } = fakeClaude([loop(), loop(), loop()]);
    const conv = new ClaudeConversation(client, "m", "low", "SYS", tools);
    const r = await conv.runTurn("x", async () => ({ content: "[]", isError: false }), { maxIterations: 2 });
    expect(r.text).toContain("abgebrochen");
    expect(conv.messageCount()).toBe(6); // user, assistant, tool_result, assistant, tool_result, assistant
  });
});

describe("AzureOpenAIConversation", () => {
  it("führt Function Calls aus und liefert die Schlussantwort", async () => {
    const requests: any[] = [];
    const responses = [
      {
        usage: { prompt_tokens: 3, completion_tokens: 2 },
        choices: [{ finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "list_tasks", arguments: "{}" } }, { id: "c2", type: "function", function: { name: "list_tasks", arguments: "{kaputt" } }] } }],
      },
      { usage: { prompt_tokens: 3, completion_tokens: 2 }, choices: [{ finish_reason: "stop", message: { role: "assistant", content: "Fertig" } }] },
    ];
    const client = { chat: { completions: { create: async (p: any) => (requests.push(structuredClone(p)), responses.shift()) } } } as any;
    const conv = new AzureOpenAIConversation(client, "gpt-deploy", "SYS", tools);
    const res = await conv.runTurn("Hallo", async () => ({ content: "[]", isError: false }), { maxIterations: 5 });
    expect(res.text).toBe("Fertig");
    const msgs = requests[1].messages;
    expect(msgs[0]).toEqual({ role: "system", content: "SYS" });
    expect(msgs.filter((m: any) => m.role === "tool").map((m: any) => m.content)).toEqual(["[]", "Fehler: Argumente sind kein gültiges JSON."]);
    expect(requests[0].tools[0].function.name).toBe("list_tasks");
  });
});
