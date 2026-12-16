import type { ToolExecutorFn, ToolSpec } from "../core/types.js";

export interface TurnOptions {
  maxIterations: number;
}

export interface TurnResult {
  text: string;
  /** true, wenn das Modell die Anfrage aus Sicherheitsgründen abgelehnt hat */
  refused?: boolean;
  usage?: { inputTokens: number; outputTokens: number };
}

/**
 * Ein Gespräch in der *nativen* Form des jeweiligen Anbieters.
 * Der Verlauf bleibt unverändert beim Provider (wichtig z.B. für Claudes Thinking-Blöcke,
 * die unverändert zurückgegeben werden müssen).
 */
export interface ProviderConversation {
  runTurn(userText: string, execute: ToolExecutorFn, opts: TurnOptions): Promise<TurnResult>;
  messageCount(): number;
}

export interface LlmProvider {
  readonly name: string;
  createConversation(system: string, tools: ToolSpec[]): ProviderConversation;
}
