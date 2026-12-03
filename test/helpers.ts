import { loadConfig } from "../src/config.js";
import { GraphClient } from "../src/graph/graphClient.js";

export const testConfig = loadConfig({
  TENANT_ID: "00000000-0000-0000-0000-000000000001",
  CLIENT_ID: "00000000-0000-0000-0000-000000000002",
  CLIENT_AUTH_MODE: "secret",
  CLIENT_SECRET: "test",
  LLM_PROVIDER: "claude-foundry",
  FOUNDRY_RESOURCE: "test-resource",
  FOUNDRY_API_KEY: "test",
  NODE_ENV: "test",
} as NodeJS.ProcessEnv);

export interface RecordedCall { method: string; url: URL; body?: any; headers: Record<string, string> }

/** Fake-Graph: Routen per "METHOD /pfad" → Antwort-JSON */
export function fakeGraph(routes: Record<string, (call: RecordedCall) => unknown>) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: any, init: any) => {
    const url = new URL(String(input));
    const call: RecordedCall = {
      method: init.method,
      url,
      body: init.body ? JSON.parse(init.body) : undefined,
      headers: init.headers,
    };
    calls.push(call);
    const path = url.pathname.replace("/v1.0", "");
    const handler = routes[`${init.method} ${path}`];
    if (!handler) return new Response(JSON.stringify({ error: { code: "NotFound", message: path } }), { status: 404 });
    const out = handler(call);
    if (out instanceof Response) return out;
    return out === undefined ? new Response(null, { status: 202 }) : new Response(JSON.stringify(out), { status: 200 });
  }) as typeof fetch;
  const graph = new GraphClient({ getToken: async () => "tok", timezone: "W. Europe Standard Time", fetchImpl });
  return { graph, calls };
}
