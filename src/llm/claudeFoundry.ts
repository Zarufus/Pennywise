import AnthropicFoundry from "@anthropic-ai/foundry-sdk";
import Anthropic, { BetaFallbackState, betaRefusalFallbackMiddleware } from "@anthropic-ai/sdk";
import { DefaultAzureCredential, ManagedIdentityCredential, getBearerTokenProvider, type TokenCredential } from "@azure/identity";
import type { AppConfig } from "../config.js";
import type { ToolExecutorFn, ToolSpec } from "../core/types.js";
import type { LlmProvider, ProviderConversation, TurnOptions, TurnResult } from "./provider.js";

type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/**
 * Claude über Microsoft Foundry (Azure). Authentisierung bevorzugt via Entra ID
 * (Managed Identity), alternativ API-Key für lokale Entwicklung.
 */
export class ClaudeFoundryProvider implements LlmProvider {
  readonly name = "claude-foundry";
  private readonly client: AnthropicFoundry;

  constructor(private readonly cfg: AppConfig, credential?: TokenCredential) {
    const middleware = cfg.CLAUDE_FALLBACK_MODEL
      ? [betaRefusalFallbackMiddleware([{ model: cfg.CLAUDE_FALLBACK_MODEL }])]
      : [];
    if (cfg.FOUNDRY_API_KEY) {
      this.client = new AnthropicFoundry({ resource: cfg.FOUNDRY_RESOURCE, apiKey: cfg.FOUNDRY_API_KEY, middleware });
    } else {
      const cred =
        credential ??
        (cfg.MANAGED_IDENTITY_CLIENT_ID
          ? new ManagedIdentityCredential({ clientId: cfg.MANAGED_IDENTITY_CLIENT_ID })
          : new DefaultAzureCredential());
      this.client = new AnthropicFoundry({
        resource: cfg.FOUNDRY_RESOURCE,
        azureADTokenProvider: getBearerTokenProvider(cred, "https://ai.azure.com/.default"),
        middleware,
      });
    }
  }

  createConversation(system: string, tools: ToolSpec[]): ProviderConversation {
    return new ClaudeConversation(this.client, this.cfg.CLAUDE_MODEL, this.cfg.CLAUDE_EFFORT, system, tools);
  }
}

export class ClaudeConversation implements ProviderConversation {
  private readonly messages: Anthropic.Beta.BetaMessageParam[] = [];
  private readonly tools: Anthropic.Beta.BetaTool[];
  /** Hält ein Gespräch nach einer Ablehnung beim Fallback-Modell (falls konfiguriert) */
  private readonly fallbackState = new BetaFallbackState();

  constructor(
    private readonly client: Pick<AnthropicFoundry, "beta">,
    private readonly model: string,
    private readonly effort: Effort,
    private readonly system: string,
    toolSpecs: ToolSpec[],
  ) {
    this.tools = toolSpecs.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
    }));
  }

  messageCount() {
    return this.messages.length;
  }

  async runTurn(userText: string, execute: ToolExecutorFn, opts: TurnOptions): Promise<TurnResult> {
    this.messages.push({ role: "user", content: userText });
    let inputTokens = 0;
    let outputTokens = 0;

    for (let i = 0; i < opts.maxIterations; i++) {
      const response = await this.client.beta.messages.create(
        {
          model: this.model,
          max_tokens: 16000,
          // Stabiler Systemprompt + Werkzeuge → werden gecacht (günstiger, schneller)
          system: [{ type: "text", text: this.system, cache_control: { type: "ephemeral" } }],
          tools: this.tools,
          thinking: { type: "adaptive" },
          output_config: { effort: this.effort },
          messages: this.messages,
        },
        { fallbackState: this.fallbackState },
      );
      inputTokens += response.usage.input_tokens;
      outputTokens += response.usage.output_tokens;

      if (response.stop_reason === "refusal") {
        // Abgelehnte Antwort nicht in den Verlauf übernehmen; die Benutzernachricht wieder entfernen,
        // damit das Gespräch weiterlaufen kann.
        this.messages.pop();
        return {
          text: "Diese Anfrage kann ich leider nicht bearbeiten. Bitte formulieren Sie sie anders oder wenden Sie sich an die IT.",
          refused: true,
          usage: { inputTokens, outputTokens },
        };
      }

      // Antwort unverändert (inkl. Thinking-Blöcke) in den Verlauf übernehmen
      this.messages.push({ role: "assistant", content: response.content as Anthropic.Beta.BetaContentBlockParam[] });

      const toolUses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (response.stop_reason !== "tool_use" || toolUses.length === 0) {
        const text = response.content
          .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
          .map((b) => b.text)
          .join("\n")
          .trim();
        const suffix = response.stop_reason === "max_tokens" ? "\n\n_(Antwort gekürzt – bitte nachfragen.)_" : "";
        return { text: text + suffix, usage: { inputTokens, outputTokens } };
      }

      // Parallele Werkzeugaufrufe gemeinsam ausführen und alle Ergebnisse in EINER Nachricht zurückgeben
      const results = await Promise.all(
        toolUses.map(async (tu): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
          const out = await execute(tu.name, tu.input);
          return { type: "tool_result", tool_use_id: tu.id, content: out.content, is_error: out.isError };
        }),
      );
      this.messages.push({ role: "user", content: results });
    }

    // Iterationslimit erreicht: Verlauf in einen gültigen Zustand bringen
    this.messages.push({ role: "assistant", content: "Ich habe die Bearbeitung nach zu vielen Einzelschritten abgebrochen." });
    return {
      text: "Die Anfrage war zu umfangreich – ich habe nach zu vielen Einzelschritten abgebrochen. Bitte teilen Sie sie in kleinere Schritte auf.",
      usage: { inputTokens, outputTokens },
    };
  }
}
