import { z } from "zod";
import type { ToolDefinition, ToolSpec } from "../core/types.js";
import { createEvent, findMeetingTimes, getCalendar, getEvent } from "./calendar.js";
import { createDraft, createReplyDraft, deleteDraft, getMail, listMails, searchMails, sendDraft } from "./mail.js";
import { createTask, listTasks } from "./tasks.js";
import { searchDocuments } from "./search.js";
import { dailyBriefing, prepareMeeting } from "./briefing.js";

export const ALL_TOOLS: ToolDefinition<any>[] = [
  dailyBriefing,
  getCalendar,
  getEvent,
  prepareMeeting,
  findMeetingTimes,
  createEvent,
  listMails,
  searchMails,
  getMail,
  createReplyDraft,
  createDraft,
  sendDraft,
  deleteDraft,
  listTasks,
  createTask,
  searchDocuments,
];

export function toToolSpecs(tools: ToolDefinition<any>[]): ToolSpec[] {
  return tools.map((t) => {
    const schema = z.toJSONSchema(t.schema, { target: "draft-7" }) as Record<string, unknown>;
    delete schema.$schema;
    return { name: t.name, description: t.description, inputSchema: schema };
  });
}
