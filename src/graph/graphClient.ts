/**
 * Schlanker Microsoft-Graph-Client auf Basis von fetch.
 *
 * Wichtig: Der Client arbeitet ausschliesslich mit einem *delegierten* Token des
 * angemeldeten GL-Mitglieds (On-Behalf-Of bzw. Teams-SSO). Die Assistentin sieht
 * damit nie mehr, als die Person selbst in Outlook, Teams oder SharePoint sieht.
 */
export class GraphError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "GraphError";
  }
}

export type TokenProvider = () => Promise<string>;

export interface GraphClientOptions {
  getToken: TokenProvider;
  /** Windows-Zeitzonenname für Outlook, z.B. "W. Europe Standard Time" */
  timezone: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export class GraphClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: GraphClientOptions) {
    this.baseUrl = opts.baseUrl ?? "https://graph.microsoft.com/v1.0";
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  get<T = any>(path: string, query?: Record<string, string | number | undefined>, headers?: Record<string, string>) {
    return this.request<T>("GET", path, undefined, query, headers);
  }

  post<T = any>(path: string, body?: unknown, headers?: Record<string, string>) {
    return this.request<T>("POST", path, body, undefined, headers);
  }

  patch<T = any>(path: string, body?: unknown) {
    return this.request<T>("PATCH", path, body);
  }

  delete(path: string) {
    return this.request<void>("DELETE", path);
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    query?: Record<string, string | number | undefined>,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    }
    const token = await this.opts.getToken();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Prefer: `outlook.timezone="${this.opts.timezone}", outlook.body-content-type="text"`,
      ...extraHeaders,
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";

    let attempt = 0;
    for (;;) {
      const res = await this.fetchImpl(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      // Drosselung durch Graph respektieren (max. 3 Versuche)
      if ((res.status === 429 || res.status === 503) && attempt < 2) {
        const retryAfter = Number(res.headers.get("Retry-After") ?? "2");
        await new Promise((r) => setTimeout(r, Math.min(retryAfter, 10) * 1000));
        attempt++;
        continue;
      }
      if (res.status === 202 || res.status === 204) return undefined as T;
      const text = await res.text();
      const json = text ? safeJson(text) : undefined;
      if (!res.ok) {
        const err = (json as any)?.error;
        throw new GraphError(res.status, err?.code ?? "unknown", err?.message ?? `Graph ${method} ${path} → ${res.status}`);
      }
      return json as T;
    }
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
