import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Refusal, refuse } from "../lib/refusal.ts";
import { type Result, ok } from "../shared/result.ts";

// The leads never reach the context agent or a reviewer; `MAINTAINING.md` says why.
export interface Brief {
  context: string | null;
  leads: string | null;
  leadCount: number;
}

const LEADS_HEADING = /^##\s+leads\s*$/i;
const LOOKS_LIKE_LEADS_HEADING = /^#{1,6}\s*leads?\b/i;
const LIST_ITEM = /^(?:[-*]|\d+\.)\s/;

function splitAtLeads(lines: string[]): { context: string[]; leads: string[] } {
  const context: string[] = [];
  const leads: string[] = [];
  let inLeads = false;
  for (const line of lines) {
    if (line.startsWith("## ")) inLeads = LEADS_HEADING.test(line);
    (inLeads ? leads : context).push(line);
  }
  return { context, leads };
}

function splitBrief(text: string): Result<Brief, Refusal> {
  const lines = text.split("\n");
  const unclear = lines.find(
    (line) => LOOKS_LIKE_LEADS_HEADING.test(line) && !LEADS_HEADING.test(line)
  );
  if (unclear !== undefined) {
    return refuse({ reason: "LEADS_HEADING_UNCLEAR", heading: unclear.trim() });
  }

  const { context, leads } = splitAtLeads(lines);
  const leadCount = leads.filter((line) => LIST_ITEM.test(line)).length;
  const hasLeadsText = leads.slice(1).some((line) => line.trim());
  if (hasLeadsText && leadCount === 0) return refuse({ reason: "LEADS_NOT_LISTED" });

  const contextText = context.join("\n").trim();
  const hasContext = contextText.split("\n").some((line) => line.trim() && !line.startsWith("#"));
  return ok({
    context: hasContext ? contextText + "\n" : null,
    leads: leadCount ? leads.join("\n").trim() + "\n" : null,
    leadCount,
  });
}

export function readBrief({
  cwd,
  path,
}: {
  cwd: string;
  path: string | undefined;
}): Result<Brief | null, Refusal> {
  if (path === undefined) return ok(null);
  const file = resolve(cwd, path);
  if (!existsSync(file)) return refuse({ reason: "BRIEF_NOT_FOUND", path });
  return splitBrief(readFileSync(file, "utf8")).andThen((brief): Result<Brief, Refusal> =>
    brief.context || brief.leads ? ok(brief) : refuse({ reason: "BRIEF_EMPTY", path })
  );
}
