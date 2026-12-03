import { z } from "zod";
import { clip, defineTool } from "./util.js";
import type { ToolContext } from "../core/types.js";

export async function searchDriveItems(ctx: ToolContext, queryString: string, size = 10) {
  const res = await ctx.graph.post("/search/query", {
    requests: [{ entityTypes: ["driveItem"], query: { queryString }, from: 0, size }],
  });
  const hits = res.value?.[0]?.hitsContainers?.[0]?.hits ?? [];
  return hits.map((h: any) => ({
    name: h.resource?.name,
    link: h.resource?.webUrl,
    geaendert: h.resource?.lastModifiedDateTime,
    geaendertVon: h.resource?.lastModifiedBy?.user?.displayName,
    auszug: clip(h.summary?.replace(/<\/?c0>|<ddd\/>/g, ""), 300),
  }));
}

export const searchDocuments = defineTool({
  name: "search_documents",
  description:
    "Durchsucht SharePoint, OneDrive und Teams-Dateien – ausschliesslich mit den Berechtigungen der Person. Unterstützt KQL, z.B. 'Strategie 2027 filetype:pptx' oder 'Budget author:\"Anna Muster\"'.",
  risk: "read",
  schema: z.object({
    query: z.string().min(2).max(300),
    size: z.number().int().min(1).max(25).optional(),
  }),
  async run({ query, size }, ctx) {
    return { dokumente: await searchDriveItems(ctx, query, size) };
  },
});
