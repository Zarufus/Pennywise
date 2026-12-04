import { z } from "zod";

/**
 * Zentrale Konfiguration. Alle Werte kommen aus Umgebungsvariablen
 * (lokal aus .env, in Azure aus App Settings / Key-Vault-Referenzen).
 * Geheimnisse werden nie im Code oder im Repository abgelegt.
 */
const schema = z.object({
  PORT: z.coerce.number().default(3978),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),

  // Entra ID (App-Registrierung, die Bot, Web-API und OBO bedient)
  TENANT_ID: z.string().min(1),
  CLIENT_ID: z.string().min(1),
  /** "secret" (lokal) oder "managedIdentity" (Azure: Federated Identity Credential via User-Assigned MI) */
  CLIENT_AUTH_MODE: z.enum(["secret", "managedIdentity"]).default("managedIdentity"),
  CLIENT_SECRET: z.string().optional(),
  MANAGED_IDENTITY_CLIENT_ID: z.string().optional(),
  /** Audience der Web-API, z.B. api://<CLIENT_ID> */
  API_AUDIENCE: z.string().optional(),

  // Zugriff einschränken: nur Mitglieder dieser Entra-Gruppe (z.B. "GL-Mitglieder")
  ALLOWED_GROUP_ID: z.string().optional(),

  // Teams / Azure Bot
  BOT_OAUTH_CONNECTION_NAME: z.string().default("graph"),

  // Sprachmodell
  LLM_PROVIDER: z.enum(["claude-foundry", "azure-openai"]).default("claude-foundry"),

  // Claude via Microsoft Foundry
  FOUNDRY_RESOURCE: z.string().optional(),
  FOUNDRY_API_KEY: z.string().optional(),
  CLAUDE_MODEL: z.string().default("claude-opus-5-5"),
  CLAUDE_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("medium"),
  /** Optional: Deployment-Name eines Fallback-Modells für Ablehnungen (z.B. claude-opus-4-8) */
  CLAUDE_FALLBACK_MODEL: z.string().optional(),

  // Azure OpenAI
  AZURE_OPENAI_ENDPOINT: z.string().optional(),
  AZURE_OPENAI_DEPLOYMENT: z.string().optional(),
  AZURE_OPENAI_API_VERSION: z.string().default("2024-10-21"),
  AZURE_OPENAI_API_KEY: z.string().optional(),

  // Verhalten
  TIMEZONE: z.string().default("W. Europe Standard Time"),
  IANA_TIMEZONE: z.string().default("Europe/Zurich"),
  CONVERSATION_TTL_MINUTES: z.coerce.number().default(480),
  MAX_TOOL_ITERATIONS: z.coerce.number().default(12),
  MAX_HISTORY_MESSAGES: z.coerce.number().default(80),
});

export type AppConfig = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Ungültige Konfiguration:\n${issues}`);
  }
  const cfg = parsed.data;
  if (cfg.CLIENT_AUTH_MODE === "secret" && !cfg.CLIENT_SECRET) {
    throw new Error("CLIENT_AUTH_MODE=secret erfordert CLIENT_SECRET");
  }
  if (cfg.CLIENT_AUTH_MODE === "managedIdentity" && !cfg.MANAGED_IDENTITY_CLIENT_ID) {
    throw new Error("CLIENT_AUTH_MODE=managedIdentity erfordert MANAGED_IDENTITY_CLIENT_ID");
  }
  if (cfg.LLM_PROVIDER === "claude-foundry" && !cfg.FOUNDRY_RESOURCE) {
    throw new Error("LLM_PROVIDER=claude-foundry erfordert FOUNDRY_RESOURCE");
  }
  if (cfg.LLM_PROVIDER === "azure-openai" && (!cfg.AZURE_OPENAI_ENDPOINT || !cfg.AZURE_OPENAI_DEPLOYMENT)) {
    throw new Error("LLM_PROVIDER=azure-openai erfordert AZURE_OPENAI_ENDPOINT und AZURE_OPENAI_DEPLOYMENT");
  }
  return cfg;
}
