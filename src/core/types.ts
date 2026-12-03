import type { z } from "zod";
import type { GraphClient } from "../graph/graphClient.js";
import type { AppConfig } from "../config.js";

/** Angemeldete Person (aus dem Entra-Token). */
export interface UserIdentity {
  /** Entra Object ID – stabiler Schlüssel für Gesprächs- und Bestätigungszuordnung */
  oid: string;
  name?: string;
  upn?: string;
}

/**
 * Risikostufe eines Werkzeugs:
 * - read:        nur lesend
 * - write-safe:  schreibt, aber nur für die Person selbst sichtbar und umkehrbar (Entwurf, Aufgabe)
 * - confirm:     wirkt nach aussen (Mail senden, Einladung verschicken) → nur nach expliziter Bestätigung
 */
export type ToolRisk = "read" | "write-safe" | "confirm";

export interface ToolContext {
  graph: GraphClient;
  user: UserIdentity;
  config: AppConfig;
  now: () => Date;
}

export interface ToolDefinition<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  schema: S;
  risk: ToolRisk;
  run(input: z.infer<S>, ctx: ToolContext): Promise<unknown>;
  /** Für confirm-Werkzeuge: menschenlesbare Beschreibung der geplanten Aktion */
  describe?(input: z.infer<S>): string;
}

/** Provider-neutrale Werkzeugbeschreibung für das Sprachmodell */
export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ToolOutcome {
  content: string;
  isError: boolean;
}

export type ToolExecutorFn = (name: string, input: unknown) => Promise<ToolOutcome>;

export interface PendingAction {
  id: string;
  userOid: string;
  toolName: string;
  input: unknown;
  summary: string;
  createdAt: number;
}

export interface AssistantReply {
  text: string;
  pendingActions: PendingAction[];
}
