import { z } from "zod";
import { addr, clip, defineTool, isoLocal, normalizeLocal, recipients } from "./util.js";
import type { ToolContext } from "../core/types.js";

const EVENT_FIELDS = "id,subject,start,end,location,organizer,attendees,isOnlineMeeting,onlineMeeting,bodyPreview,importance,sensitivity,showAs,isCancelled,responseStatus";

export function mapEvent(e: any) {
  return {
    id: e.id,
    betreff: e.sensitivity === "private" ? "(privat)" : e.subject,
    start: e.start?.dateTime,
    ende: e.end?.dateTime,
    ort: e.location?.displayName || undefined,
    online: e.isOnlineMeeting || undefined,
    organisator: addr(e.organizer),
    teilnehmende: (e.attendees ?? []).map((a: any) => `${addr(a)} (${a.status?.response ?? "?"})`),
    meineAntwort: e.responseStatus?.response,
    status: e.showAs,
    abgesagt: e.isCancelled || undefined,
    vorschau: e.sensitivity === "private" ? undefined : clip(e.bodyPreview, 300),
  };
}

export async function fetchCalendar(ctx: ToolContext, start: string, end: string) {
  const res = await ctx.graph.get("/me/calendarView", {
    startDateTime: start,
    endDateTime: end,
    $select: EVENT_FIELDS,
    $orderby: "start/dateTime",
    $top: 100,
  });
  return (res.value ?? []).filter((e: any) => !e.isCancelled).map(mapEvent);
}

export const getCalendar = defineTool({
  name: "get_calendar",
  description:
    "Liest die Termine der Person in einem Zeitraum (lokale Zeit). Für Fragen wie 'Was steht morgen an?' oder 'Wann habe ich nächste Woche Zeit?'.",
  risk: "read",
  schema: z.object({
    start: isoLocal.describe("Beginn, lokale Zeit, z.B. 2026-12-04 oder 2026-12-04T08:00"),
    end: isoLocal.describe("Ende, lokale Zeit, z.B. 2026-12-04 (ganzer Tag) oder 2026-12-04T18:00"),
  }),
  async run({ start, end }, ctx) {
    // calendarView interpretiert Zeitangaben ohne Offset als UTC → lokale Zeit der Person zuerst umrechnen.
    // (Die Ausgabe erfolgt dank Prefer-Header wieder in lokaler Zeit.)
    return { termine: await fetchCalendar(ctx, toUtcIso(normalizeLocal(start), ctx.config.IANA_TIMEZONE), toUtcIso(normalizeLocal(end, true), ctx.config.IANA_TIMEZONE)) };
  },
});

export const getEvent = defineTool({
  name: "get_event",
  description: "Liest einen einzelnen Termin inkl. Beschreibung und Teilnehmenden.",
  risk: "read",
  schema: z.object({ eventId: z.string().min(1) }),
  async run({ eventId }, ctx) {
    const e = await ctx.graph.get(`/me/events/${encodeURIComponent(eventId)}`, { $select: EVENT_FIELDS + ",body" });
    return { ...mapEvent(e), beschreibung: e.sensitivity === "private" ? undefined : clip(e.body?.content, 3000) };
  },
});

export const findMeetingTimes = defineTool({
  name: "find_meeting_times",
  description:
    "Schlägt freie Zeitfenster für eine Besprechung mit den angegebenen Personen vor (berücksichtigt deren Verfügbarkeit, soweit freigegeben).",
  risk: "read",
  schema: z.object({
    attendees: z.array(z.string().email()).describe("E-Mail-Adressen der Teilnehmenden (ohne die Person selbst)"),
    durationMinutes: z.number().int().min(15).max(480),
    windowStart: isoLocal,
    windowEnd: isoLocal,
    maxCandidates: z.number().int().min(1).max(10).optional(),
  }),
  async run(input, ctx) {
    const tz = ctx.config.TIMEZONE;
    const res = await ctx.graph.post("/me/findMeetingTimes", {
      attendees: input.attendees.map((address) => ({ type: "required", emailAddress: { address } })),
      timeConstraint: {
        activityDomain: "work",
        timeSlots: [
          {
            start: { dateTime: normalizeLocal(input.windowStart), timeZone: tz },
            end: { dateTime: normalizeLocal(input.windowEnd, true), timeZone: tz },
          },
        ],
      },
      meetingDuration: `PT${input.durationMinutes}M`,
      maxCandidates: input.maxCandidates ?? 5,
      isOrganizerOptional: false,
      returnSuggestionReasons: true,
      minimumAttendeePercentage: 100,
    });
    return {
      hinweis: res.emptySuggestionsReason || undefined,
      vorschlaege: (res.meetingTimeSuggestions ?? []).map((s: any) => ({
        start: s.meetingTimeSlot?.start?.dateTime,
        ende: s.meetingTimeSlot?.end?.dateTime,
        zuversicht: s.confidence,
        verfuegbarkeit: (s.attendeeAvailability ?? []).map((a: any) => `${a.attendee?.emailAddress?.address}: ${a.availability}`),
      })),
    };
  },
});

export const createEvent = defineTool({
  name: "create_event",
  description:
    "Erstellt einen Termin und versendet – falls Teilnehmende angegeben – Einladungen. Wirkt nach aussen: wird der Person zur Bestätigung vorgelegt und erst danach ausgeführt.",
  risk: "confirm",
  schema: z.object({
    subject: z.string().min(1).max(255),
    start: isoLocal,
    end: isoLocal,
    attendees: z.array(z.string().email()).optional(),
    location: z.string().optional(),
    body: z.string().max(8000).optional(),
    teamsMeeting: z.boolean().optional().describe("Teams-Besprechungslink erzeugen"),
  }),
  describe: (i) =>
    `Termin «${i.subject}» am ${i.start.replace("T", " ")} – ${i.end.replace("T", " ")}` +
    (i.attendees?.length ? ` mit Einladung an ${i.attendees.join(", ")}` : " (ohne Teilnehmende)") +
    (i.teamsMeeting ? ", mit Teams-Link" : "") +
    (i.location ? `, Ort: ${i.location}` : ""),
  async run(i, ctx) {
    const tz = ctx.config.TIMEZONE;
    const e = await ctx.graph.post("/me/events", {
      subject: i.subject,
      start: { dateTime: normalizeLocal(i.start), timeZone: tz },
      end: { dateTime: normalizeLocal(i.end), timeZone: tz },
      attendees: recipients(i.attendees).map((r) => ({ ...r, type: "required" })),
      location: i.location ? { displayName: i.location } : undefined,
      body: i.body ? { contentType: "text", content: i.body } : undefined,
      isOnlineMeeting: i.teamsMeeting ?? false,
      onlineMeetingProvider: i.teamsMeeting ? "teamsForBusiness" : undefined,
    });
    return { erstellt: true, id: e.id, link: e.webLink };
  },
});

/** Wandelt lokale Zeit (ohne Offset) in der IANA-Zone in UTC-ISO um. */
export function toUtcIso(local: string, ianaTz: string): string {
  const [datePart, timePart = "00:00:00"] = local.split("T");
  const [y, mo, d] = datePart!.split("-").map(Number);
  const [h, mi, s] = timePart.split(":").map(Number);
  const asUtc = Date.UTC(y!, mo! - 1, d!, h!, mi!, s ?? 0);
  // Offset der Zone zu diesem Zeitpunkt bestimmen
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: ianaTz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(asUtc));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const zoned = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  const offset = zoned - asUtc;
  return new Date(asUtc - offset).toISOString();
}
