import { describe, expect, it } from "vitest";
import { stripQuoted } from "../src/tools/drafts.js";
import { draftCard } from "../src/channels/teams/cards.js";
import { draftPreviewHtml } from "../web/src/drafts.js";

describe("stripQuoted", () => {
  it("entfernt Outlook-Zitate (Trennlinie, Kopfblock DE/EN, Original Message)", () => {
    expect(stripQuoted("Danke!\n\n________________________________\nVon: X\nGesendet: Y\n\nalt")).toBe("Danke!");
    expect(stripQuoted("Thanks\n\nFrom: A <a@b.ch>\nSent: Monday\nSubject: x")).toBe("Thanks");
    expect(stripQuoted("Ok\n-----Ursprüngliche Nachricht-----\nalt")).toBe("Ok");
    expect(stripQuoted("Kein Zitat\nZweite Zeile")).toBe("Kein Zitat\nZweite Zeile");
  });
  it("schneidet nicht bei 'Von:' im Fliesstext", () => {
    expect(stripQuoted("Bitte Rückmeldung.\nVon: meiner Seite ist alles klar.")).toBe("Bitte Rückmeldung.\nVon: meiner Seite ist alles klar.");
  });
});

const preview = {
  draftId: "d1",
  sendActionId: "a1",
  original: { from: "Eve <eve@x.ch>", subject: "<script>alert(1)</script>", received: "2026-12-03T16:12:00Z", body: "x".repeat(900) },
  reply: { to: ["eve@x.ch"], subject: "AW: Test", body: "Danke <b>sehr</b>", link: "https://outlook.office.com/d1" },
};

describe("Teams-Entwurfskarte", () => {
  it("zeigt Anfrage und Antwort, bindet Senden/Löschen an die Aktion und bietet Volltext-Umschaltung", () => {
    const card = draftCard(preview) as any;
    const json = JSON.stringify(card);
    expect(json).toContain("Anfrage");
    expect(json).toContain("Vorgeschlagene Antwort");
    expect(card.actions.map((a: any) => a.data?.pennywiseAction ?? a.type)).toEqual(["confirm", "Action.OpenUrl", "discard"]);
    expect(card.actions[0].data.id).toBe("a1");
    expect(json).toContain("Action.ToggleVisibility"); // Original > 700 Zeichen
  });
});

describe("Web-Entwurfsvorschau", () => {
  it("escaped alle Mailinhalte und erlaubt nur https-Links", () => {
    const html = draftPreviewHtml(preview);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Danke &lt;b&gt;sehr&lt;/b&gt;");
    expect(html).toContain('href="https://outlook.office.com/d1"');
    expect(draftPreviewHtml({ ...preview, reply: { ...preview.reply, link: "javascript:alert(1)" } })).not.toContain("javascript:");
  });
  it("zeigt ohne Original nur die Antwort", () => {
    const html = draftPreviewHtml({ ...preview, original: undefined });
    expect(html).not.toContain("Anfrage</h4>");
    expect(html).toContain("draft-grid single");
  });
});
