import { z } from "zod";
import type { ToolDefinition } from "../core/types.js";

export const MAX_BODY_CHARS = 6000;

export function defineTool<S extends z.ZodType>(def: ToolDefinition<S>): ToolDefinition<S> {
  return def;
}

export function clip(text: string | undefined | null, max = MAX_BODY_CHARS): string {
  if (!text) return "";
  const cleaned = text.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  return cleaned.length > max ? cleaned.slice(0, max) + ` … [gekürzt, ${cleaned.length - max} Zeichen ausgelassen]` : cleaned;
}

export function addr(r: any): string {
  const e = r?.emailAddress;
  if (!e) return "";
  return e.name && e.name !== e.address ? `${e.name} <${e.address}>` : e.address ?? "";
}

export function recipients(list: string[] | undefined) {
  return (list ?? []).map((address) => ({ emailAddress: { address } }));
}

/** Lokales Datum (YYYY-MM-DD) in der Zeitzone der Person */
export function localDate(d: Date, ianaTz: string): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: ianaTz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** ISO-Zeitpunkt ohne Zeitzone (Outlook-Format), z.B. 2026-12-03T00:00:00 */
export const isoLocal = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/, "Format YYYY-MM-DD oder YYYY-MM-DDTHH:MM[:SS] (lokale Zeit)");

export function normalizeLocal(v: string, endOfDay = false): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return `${v}T${endOfDay ? "23:59:59" : "00:00:00"}`;
  return v.length === 16 ? `${v}:00` : v;
}
