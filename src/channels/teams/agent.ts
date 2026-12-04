import { AgentApplication, CardFactory, MemoryStorage, MessageFactory, TurnState, type TurnContext } from "@microsoft/agents-hosting";
import { ActivityTypes } from "@microsoft/agents-activity";
import type { AppConfig } from "../../config.js";
import type { Assistant } from "../../core/assistant.js";
import type { AssistantReply, UserIdentity } from "../../core/types.js";
import { GraphClient } from "../../graph/graphClient.js";
import { confirmationCard, draftCard } from "./cards.js";

const AUTH_HANDLER = "graph";

export const WELCOME =
  "Guten Tag! Ich bin Pennywise, Ihre persönliche Assistentin. Ich kann z.B.:\n\n" +
  "- **«Was steht heute an?»** – Tagesbriefing mit Terminen, Mails, Aufgaben\n" +
  "- **«Bereite mich auf das Meeting um 14 Uhr vor»**\n" +
  "- **«Welche Mails brauchen meine Antwort?»** und Antwortentwürfe erstellen\n" +
  "- **«Finde nächste Woche 60 Minuten mit anna.muster@firma.ch»**\n" +
  "- **«Suche die aktuelle Strategiepräsentation»** / **«Erinnere mich Freitag an …»**\n\n" +
  "Bei Antwortvorschlägen sehen Sie die Anfrage und meinen Entwurf nebeneinander. E-Mails versende und Einladungen verschicke ich nur nach Ihrer Bestätigung. Mit **«neu»** starten Sie ein neues Gespräch.";

/**
 * Teams-Kanal auf Basis des Microsoft 365 Agents SDK.
 * Anmeldung via Teams-SSO über die OAuth-Verbindung des Azure Bot (delegierte Graph-Berechtigungen).
 */
export function createTeamsAgent(assistant: Assistant, cfg: AppConfig) {
  const app = new AgentApplication<TurnState>({
    storage: new MemoryStorage(),
    startTypingTimer: true,
    longRunningMessages: true,
    authorization: {
      [AUTH_HANDLER]: {
        azureBotOAuthConnectionName: cfg.BOT_OAUTH_CONNECTION_NAME,
        title: "Bei Pennywise anmelden",
        text: "Bitte melden Sie sich an, damit ich auf Ihren Kalender und Ihre Mails zugreifen kann.",
      },
    },
  });

  app.onConversationUpdate("membersAdded", async (context) => {
    for (const m of context.activity.membersAdded ?? []) {
      if (m.id !== context.activity.recipient?.id) await context.sendActivity(MessageFactory.text(WELCOME));
    }
  });

  app.onActivity(
    ActivityTypes.Message,
    async (context, _state) => {
      const user = identity(context);
      const conversationId = `teams:${context.activity.conversation?.id}`;
      const graph = await graphFor(app, context, cfg);

      // Klick auf «Bestätigen»/«Verwerfen» einer Adaptive Card
      const value = context.activity.value as { pennywiseAction?: string; id?: string } | undefined;
      if (value?.pennywiseAction && value.id) {
        const msg =
          value.pennywiseAction === "confirm"
            ? await assistant.confirm(user, value.id, graph)
            : value.pennywiseAction === "discard"
              ? await assistant.discardDraft(user, value.id, graph)
              : assistant.reject(user, value.id);
        await context.sendActivity(MessageFactory.text(msg));
        return;
      }

      const text = (context.activity.text ?? "").trim();
      if (!text) return;
      if (/^(neu|reset|\/neu|neues gespräch)$/i.test(text)) {
        assistant.reset(user, conversationId);
        await context.sendActivity(MessageFactory.text("Neues Gespräch gestartet."));
        return;
      }
      if (/^(hilfe|help|\/hilfe)$/i.test(text)) {
        await context.sendActivity(MessageFactory.text(WELCOME));
        return;
      }

      const reply = await assistant.chat({ user, conversationId, text, graph });
      await context.sendActivity(MessageFactory.text(reply.text));
      await sendCards(context, reply);
    },
    [AUTH_HANDLER],
  );

  app.onSignInFailure(async (context) => {
    await context.sendActivity(MessageFactory.text("Die Anmeldung ist fehlgeschlagen. Bitte versuchen Sie es erneut oder wenden Sie sich an die IT."));
  });

  return app;
}

function identity(context: TurnContext): UserIdentity {
  const from = context.activity.from;
  const oid = from?.aadObjectId;
  if (!oid) throw new Error("Teams-Aktivität ohne aadObjectId");
  return { oid, name: from?.name };
}

async function graphFor(app: AgentApplication<TurnState>, context: TurnContext, cfg: AppConfig) {
  const tokenResponse = await app.authorization.getToken(context, AUTH_HANDLER);
  const token = tokenResponse?.token;
  if (!token) throw new Error("Kein Graph-Token verfügbar – Anmeldung erforderlich");
  return new GraphClient({ getToken: async () => token, timezone: cfg.TIMEZONE });
}

async function sendCards(context: TurnContext, reply: AssistantReply) {
  for (const d of reply.drafts) {
    await context.sendActivity(MessageFactory.attachment(CardFactory.adaptiveCard(draftCard(d))));
  }
  for (const a of reply.pendingActions) {
    await context.sendActivity(MessageFactory.attachment(CardFactory.adaptiveCard(confirmationCard(a))));
  }
}
