import type { AppConfig } from "../config.js";
import type { LlmProvider } from "./provider.js";
import { ClaudeFoundryProvider } from "./claudeFoundry.js";
import { AzureOpenAIProvider } from "./azureOpenAI.js";

export function createProvider(cfg: AppConfig): LlmProvider {
  switch (cfg.LLM_PROVIDER) {
    case "claude-foundry":
      return new ClaudeFoundryProvider(cfg);
    case "azure-openai":
      return new AzureOpenAIProvider(cfg);
  }
}

export type { LlmProvider, ProviderConversation, TurnResult } from "./provider.js";
