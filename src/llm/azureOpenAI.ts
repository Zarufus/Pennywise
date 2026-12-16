import { AzureOpenAI } from "openai";
import type OpenAI from "openai";
import { DefaultAzureCredential, ManagedIdentityCredential, getBearerTokenProvider, type TokenCredential } from "@azure/identity";
import type { AppConfig } from "../config.js";
import type { ToolExecutorFn, ToolSpec } from "../core/types.js";
import type { LlmProvider, ProviderConversation, TurnOptions, TurnResult } from "./provider.js";

/** Azure OpenAI (z.B. Deployment in Switzerland North) mit Entra-ID-Authentisierung. */
export class AzureOpenAIProvider implements LlmProvider {
  readonly name = "azure-openai";
  private readonly client: AzureOpenAI;

  constructor(private readonly cfg: AppConfig, credential?: TokenCredential) {
    if (cfg.AZURE_OPENAI_API_KEY) {
      this.client = new AzureOpenAI({
        endpoint: cfg.AZURE_OPENAI_ENDPOINT,
        apiKey: cfg.AZURE_OPENAI_API_KEY,
        apiVersion: cfg.AZURE_OPENAI_API_VERSION,
        deployment: cfg.AZURE_OPENAI_DEPLOYMENT,
      });
    } else {
      const cred =
        credential ??
        (cfg.MANAGED_IDENTITY_CLIENT_ID
          ? new ManagedIdentityCredential({ clientId: cfg.MANAGED_IDENTITY_CLIENT_ID })
          : new DefaultAzureCredential());
      this.client = new AzureOpenAI({
        endpoint: cfg.AZURE_OPENAI_ENDPOINT,
        azureADTokenProvider: getBearerTokenProvider(cred, "https://cognitiveservices.azure.com/.default"),
        apiVersion: cfg.AZURE_OPENAI_API_VERSION,
        deployment: cfg.AZURE_OPENAI_DEPLOYMENT,
      });
    }
  }

  createConversation(system: string, tools: ToolSpec[]): ProviderConversation {
    return new AzureOpenAIConversation(this.client, this.cfg.AZURE_OPENAI_DEPLOYMENT!, system, tools);
  }
}

export class AzureOpenAIConversation implements ProviderConversation {
  private readonly messages: OpenAI.Chat.ChatCompletionMessageParam[];
  private readonly tools: OpenAI.Chat.ChatCompletionTool[];

  constructor(
    private readonly client: Pick<AzureOpenAI, "chat">,
    private readonly deployment: string,
    system: string,
    toolSpecs: ToolSpec[],
  ) {
    this.messages = [{ role: "system", content: system }];
    this.tools = toolSpecs.map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.inputSchema },
    }));
  }

  messageCount() {
    return this.messages.length - 1;
  }

  async runTurn(userText: string, execute: ToolExecutorFn, opts: TurnOptions): Promise<TurnResult> {
    this.messages.push({ role: "user", content: userText });
    let inputTokens = 0;
    let outputTokens = 0;

    for (let i = 0; i < opts.maxIterations; i++) {
      const res = await this.client.chat.completions.create({
        model: this.deployment,
        messages: this.messages,
        tools: this.tools,
        tool_choice: "auto",
      });
      inputTokens += res.usage?.prompt_tokens ?? 0;
      outputTokens += res.usage?.completion_tokens ?? 0;
      const choice = res.choices[0];
      if (!choice) throw new Error("Leere Antwort von Azure OpenAI");

      if (choice.finish_reason === "content_filter") {
        this.messages.pop();
        return { text: "Diese Anfrage wurde vom Inhaltsfilter blockiert. Bitte formulieren Sie sie anders.", refused: true };
      }

      const msg = choice.message;
      this.messages.push(msg as OpenAI.Chat.ChatCompletionMessageParam);
      const calls = (msg.tool_calls ?? []).filter((c) => c.type === "function");
      if (calls.length === 0) {
        return { text: (msg.content ?? "").trim(), usage: { inputTokens, outputTokens } };
      }

      const results = await Promise.all(
        calls.map(async (c) => {
          let input: unknown;
          try {
            input = JSON.parse(c.function.arguments || "{}");
          } catch {
            return { id: c.id, content: "Fehler: Argumente sind kein gültiges JSON." };
          }
          const out = await execute(c.function.name, input);
          return { id: c.id, content: out.isError ? `Fehler: ${out.content}` : out.content };
        }),
      );
      for (const r of results) this.messages.push({ role: "tool", tool_call_id: r.id, content: r.content });
    }

    this.messages.push({ role: "assistant", content: "Ich habe die Bearbeitung nach zu vielen Einzelschritten abgebrochen." });
    return {
      text: "Die Anfrage war zu umfangreich – ich habe nach zu vielen Einzelschritten abgebrochen. Bitte teilen Sie sie in kleinere Schritte auf.",
      usage: { inputTokens, outputTokens },
    };
  }
}
