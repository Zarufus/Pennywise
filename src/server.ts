import express, { type NextFunction, type Request, type Response } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAgentRequestHandler } from "@microsoft/agents-hosting-express";
import type { AppConfig } from "./config.js";
import { Assistant } from "./core/assistant.js";
import { createProvider } from "./llm/index.js";
import { ALL_TOOLS } from "./tools/index.js";
import { createTeamsAgent } from "./channels/teams/agent.js";
import { createWebRouter } from "./channels/web/router.js";
import { ApiTokenValidator, OboTokenService } from "./graph/auth.js";

export function createServer(cfg: AppConfig) {
  const assistant = new Assistant(createProvider(cfg), cfg, ALL_TOOLS);
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  // Sicherheits-Header für die Web-Oberfläche
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; connect-src 'self' https://login.microsoftonline.com; frame-src https://login.microsoftonline.com; frame-ancestors 'self' https://teams.microsoft.com https://*.teams.microsoft.com https://*.cloud.microsoft; img-src 'self' data:; style-src 'self'",
    );
    next();
  });

  app.get("/health", (_req, res) => res.json({ status: "ok" }));

  // Öffentliche, nicht-geheime Konfiguration für die Web-Oberfläche (MSAL)
  app.get("/api/public-config", (_req, res) =>
    res.json({
      clientId: cfg.CLIENT_ID,
      tenantId: cfg.TENANT_ID,
      scope: `${cfg.API_AUDIENCE ?? `api://${cfg.CLIENT_ID}`}/access_as_user`,
    }),
  );

  // Teams / Azure Bot Service (JWT-Prüfung der Bot-Aufrufe übernimmt das Agents SDK)
  const teamsAgent = createTeamsAgent(assistant, cfg);
  app.post("/api/messages", createAgentRequestHandler(teamsAgent));

  // Web-API
  app.use("/api/web", createWebRouter(assistant, cfg, new ApiTokenValidator(cfg), new OboTokenService(cfg)));

  // Web-Oberfläche (statisch, von Vite gebaut)
  const here = path.dirname(fileURLToPath(import.meta.url));
  const webDir = path.resolve(here, "../web");
  app.use(express.static(webDir, { index: "index.html", maxAge: "1h" }));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    // Keine Inhalte loggen – nur Fehlertyp/-meldung
    console.error(JSON.stringify({ level: "error", message: err instanceof Error ? err.message : String(err) }));
    res.status(500).json({ error: "Interner Fehler. Bitte später erneut versuchen." });
  });

  return app;
}
