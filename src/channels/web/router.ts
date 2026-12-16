import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { AppConfig } from "../../config.js";
import type { Assistant } from "../../core/assistant.js";
import type { UserIdentity } from "../../core/types.js";
import { GraphClient } from "../../graph/graphClient.js";
import type { ApiTokenValidator, OboTokenService } from "../../graph/auth.js";

interface AuthedRequest extends Request {
  user?: UserIdentity;
  bearer?: string;
}

const chatBody = z.object({
  sessionId: z.string().uuid(),
  text: z.string().min(1).max(8000),
});
const actionBody = z.object({ actionId: z.string().uuid() });

/**
 * REST-API für die Web-Oberfläche. Jede Anfrage trägt ein Entra-Access-Token
 * (Scope access_as_user); daraus wird per OBO ein delegiertes Graph-Token bezogen.
 */
export function createWebRouter(assistant: Assistant, cfg: AppConfig, validator: ApiTokenValidator, obo: OboTokenService) {
  const r = Router();

  r.use(async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token) return res.status(401).json({ error: "Nicht angemeldet" });
    try {
      req.user = await validator.validate(token);
      req.bearer = token;
      next();
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : "Zugriff verweigert" });
    }
  });

  const graphFor = (req: AuthedRequest) =>
    new GraphClient({ getToken: () => obo.graphToken(req.bearer!), timezone: cfg.TIMEZONE });

  r.get("/me", (req: AuthedRequest, res) => {
    res.json({ name: req.user!.name, upn: req.user!.upn, provider: cfg.LLM_PROVIDER });
  });

  r.post("/chat", async (req: AuthedRequest, res, next) => {
    const body = chatBody.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: "Ungültige Anfrage" });
    try {
      const reply = await assistant.chat({
        user: req.user!,
        conversationId: `web:${body.data.sessionId}`,
        text: body.data.text,
        graph: graphFor(req),
      });
      res.json({
        text: reply.text,
        pendingActions: reply.pendingActions.map((a) => ({ id: a.id, summary: a.summary })),
        drafts: reply.drafts,
      });
    } catch (err) {
      next(err);
    }
  });

  r.post("/reset", (req: AuthedRequest, res) => {
    const body = z.object({ sessionId: z.string().uuid() }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: "Ungültige Anfrage" });
    assistant.reset(req.user!, `web:${body.data.sessionId}`);
    res.json({ ok: true });
  });

  r.post("/actions/confirm", async (req: AuthedRequest, res, next) => {
    const body = actionBody.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: "Ungültige Anfrage" });
    try {
      res.json({ text: await assistant.confirm(req.user!, body.data.actionId, graphFor(req)) });
    } catch (err) {
      next(err);
    }
  });

  r.post("/actions/discard", async (req: AuthedRequest, res, next) => {
    const body = actionBody.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: "Ungültige Anfrage" });
    try {
      res.json({ text: await assistant.discardDraft(req.user!, body.data.actionId, graphFor(req)) });
    } catch (err) {
      next(err);
    }
  });

  r.post("/actions/reject", (req: AuthedRequest, res) => {
    const body = actionBody.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: "Ungültige Anfrage" });
    res.json({ text: assistant.reject(req.user!, body.data.actionId) });
  });

  return r;
}
