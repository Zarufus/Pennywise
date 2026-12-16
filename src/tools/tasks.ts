import { z } from "zod";
import { clip, defineTool, isoLocal, normalizeLocal } from "./util.js";
import type { ToolContext } from "../core/types.js";

async function defaultListId(ctx: ToolContext): Promise<string> {
  const lists = await ctx.graph.get("/me/todo/lists");
  const list = (lists.value ?? []).find((l: any) => l.wellknownListName === "defaultList") ?? lists.value?.[0];
  if (!list) throw new Error("Keine Microsoft-To-Do-Liste gefunden.");
  return list.id;
}

export async function fetchOpenTasks(ctx: ToolContext, top = 30) {
  const listId = await defaultListId(ctx);
  const res = await ctx.graph.get(`/me/todo/lists/${listId}/tasks`, {
    $filter: "status ne 'completed'",
    $top: top,
  });
  return (res.value ?? []).map((t: any) => ({
    id: t.id,
    titel: t.title,
    faellig: t.dueDateTime?.dateTime?.slice(0, 10),
    wichtig: t.importance === "high" || undefined,
    notiz: clip(t.body?.content, 200) || undefined,
  }));
}

export const listTasks = defineTool({
  name: "list_tasks",
  description: "Listet die offenen Aufgaben der Person aus Microsoft To Do (Standardliste).",
  risk: "read",
  schema: z.object({}),
  async run(_i, ctx) {
    return { aufgaben: await fetchOpenTasks(ctx) };
  },
});

export const createTask = defineTool({
  name: "create_task",
  description: "Legt eine Aufgabe in Microsoft To Do (Standardliste) der Person an.",
  risk: "write-safe",
  schema: z.object({
    title: z.string().min(1).max(255),
    due: isoLocal.optional().describe("Fälligkeitsdatum, lokale Zeit"),
    notes: z.string().max(4000).optional(),
    important: z.boolean().optional(),
  }),
  async run(i, ctx) {
    const listId = await defaultListId(ctx);
    const t = await ctx.graph.post(`/me/todo/lists/${listId}/tasks`, {
      title: i.title,
      importance: i.important ? "high" : "normal",
      dueDateTime: i.due ? { dateTime: normalizeLocal(i.due), timeZone: ctx.config.TIMEZONE } : undefined,
      body: i.notes ? { content: i.notes, contentType: "text" } : undefined,
    });
    return { erstellt: true, id: t.id, titel: t.title };
  },
});
