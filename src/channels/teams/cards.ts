import type { PendingAction } from "../../core/types.js";

/** Adaptive Card zur Bestätigung einer Aktion mit Aussenwirkung. */
export function confirmationCard(a: PendingAction) {
  return {
    type: "AdaptiveCard",
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    version: "1.5",
    body: [
      { type: "TextBlock", text: "Bestätigung erforderlich", weight: "Bolder", size: "Medium" },
      { type: "TextBlock", text: a.summary, wrap: true },
      { type: "TextBlock", text: "Gültig für 15 Minuten.", isSubtle: true, size: "Small", spacing: "Small" },
    ],
    actions: [
      { type: "Action.Submit", title: "Bestätigen", style: "positive", data: { pennywiseAction: "confirm", id: a.id } },
      { type: "Action.Submit", title: "Verwerfen", style: "destructive", data: { pennywiseAction: "reject", id: a.id } },
    ],
  };
}
