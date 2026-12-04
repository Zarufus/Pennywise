import { z } from "zod";
import { defineTool, localDate } from "./util.js";
import { fetchCalendar, getEvent, toUtcIso } from "./calendar.js";
import { fetchMails, mapMessage } from "./mail.js";
import { fetchOpenTasks } from "./tasks.js";
import { searchDriveItems } from "./search.js";

export const dailyBriefing = defineTool({
  name: "daily_briefing",
  description:
    "Sammelt alles für ein Tagesbriefing: Termine des Tages, ungelesene relevante E-Mails der letzten 24 Stunden (bzw. seit Freitag am Montag) und offene/fällige Aufgaben. Danach fasst die Assistentin priorisiert zusammen.",
  risk: "read",
  schema: z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Tag des Briefings (lokal), Standard: heute"),
  }),
  async run({ date }, ctx) {
    const tz = ctx.config.IANA_TIMEZONE;
    const day = date ?? localDate(ctx.now(), tz);
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    const lookbackHours = weekday === 1 ? 72 : 24;
    const since = new Date(ctx.now().getTime() - lookbackHours * 3600_000).toISOString();

    // Teilabfragen unabhängig ausführen: fällt eine aus, bleibt das Briefing trotzdem nutzbar
    const [termine, mails, aufgaben] = await Promise.allSettled([
      fetchCalendar(ctx, toUtcIso(`${day}T00:00:00`, tz), toUtcIso(`${day}T23:59:59`, tz)),
      fetchMails(ctx, { unreadOnly: true, sinceIso: since, top: 40 }),
      fetchOpenTasks(ctx),
    ]);
    const val = <T>(r: PromiseSettledResult<T>) => (r.status === "fulfilled" ? r.value : { fehler: String((r as PromiseRejectedResult).reason) });
    return {
      datum: day,
      termine: val(termine),
      ungeleseneMails: val(mails),
      offeneAufgaben: val(aufgaben),
      anleitung:
        "Erstelle ein kompaktes Briefing: 1) Top-3-Prioritäten des Tages, 2) Termine mit Vorbereitungsbedarf, 3) Mails, die eine Reaktion der Person erfordern (mit Vorschlag), 4) überfällige/heute fällige Aufgaben. Newsletter und Benachrichtigungen weglassen.",
    };
  },
});

export const prepareMeeting = defineTool({
  name: "prepare_meeting",
  description:
    "Sammelt Material zur Vorbereitung eines Termins: Termindetails, jüngste E-Mail-Korrespondenz mit den Teilnehmenden bzw. zum Thema und passende Dokumente. Danach erstellt die Assistentin ein Vorbereitungs-Briefing (Ziel, Kontext, offene Punkte, Gesprächsleitfaden).",
  risk: "read",
  schema: z.object({ eventId: z.string().min(1) }),
  async run({ eventId }, ctx) {
    const event: any = await getEvent.run({ eventId }, ctx);
    const subject: string = event.betreff ?? "";
    const attendeeMails: string[] = (event.teilnehmende ?? [])
      .map((t: string) => /<([^>]+)>/.exec(t)?.[1] ?? t.split(" ")[0])
      .filter((a: string) => a && a.includes("@") && a.toLowerCase() !== (ctx.user.upn ?? "").toLowerCase())
      .slice(0, 6);

    const keywords = subject
      .replace(/[^\p{L}\p{N}\s-]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3)
      .slice(0, 5)
      .join(" ");

    const mailQueries = [
      ...attendeeMails.map((a) => `from:${a}`),
      ...(keywords ? [keywords] : []),
    ];
    const mailResults = await Promise.allSettled(
      mailQueries.map((q) =>
        ctx.graph.get("/me/messages", {
          $search: `"${q.replace(/"/g, "")}"`,
          $select: "id,subject,from,receivedDateTime,bodyPreview,isRead,importance,flag,hasAttachments,inferenceClassification",
          $top: 5,
        }),
      ),
    );
    const seen = new Set<string>();
    const korrespondenz = mailResults
      .flatMap((r) => (r.status === "fulfilled" ? r.value.value ?? [] : []))
      .filter((m: any) => (seen.has(m.id) ? false : (seen.add(m.id), true)))
      .map(mapMessage)
      .sort((a: any, b: any) => (b.empfangen ?? "").localeCompare(a.empfangen ?? ""))
      .slice(0, 15);

    const dokumente = keywords ? await searchDriveItems(ctx, keywords, 8).catch(() => []) : [];

    return { termin: event, korrespondenz, dokumente };
  },
});
