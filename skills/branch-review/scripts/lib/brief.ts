import { Refusal } from "./types.ts";

/**
 * A run brief, split in two: what the context agent reads, and the leads it must never see.
 * Leads reach only the merge stage, after every reviewer has run blind, so a suspected defect
 * can be checked against the review rather than steering it.
 */
export interface Brief {
  /** Everything but the `## Leads` section, or null when that leaves nothing but headings. */
  context: string | null;
  /** The `## Leads` section, heading included, or null when there is none. */
  leads: string | null;
  leadCount: number;
}

const LEADS_HEADING = /^##\s+leads\s*$/i;
/** Any heading that reads as a leads section, so a near miss is refused rather than leaked. */
const LEADS_LIKE = /^#{1,6}\s*leads?\b/i;
const LIST_ITEM = /^(?:[-*]|\d+\.)\s/;

export function splitBrief(text: string): Brief {
  const context: string[] = [];
  const leads: string[] = [];
  let inLeads = false;
  for (const line of text.split("\n")) {
    if (LEADS_LIKE.test(line) && !LEADS_HEADING.test(line)) {
      throw new Refusal(
        `the brief's heading "${line.trim()}" looks like a leads section — rename it to exactly "## Leads" so its leads stay out of the context agent's brief`
      );
    }
    if (line.startsWith("## ")) inLeads = LEADS_HEADING.test(line);
    (inLeads ? leads : context).push(line);
  }
  const leadCount = leads.filter((line) => LIST_ITEM.test(line)).length;
  const leadBody = leads.slice(1).join("\n").trim();
  if (leadBody && leadCount === 0) {
    throw new Refusal(
      "the brief's ## Leads section has no list items — write each lead as its own bullet or numbered item"
    );
  }
  const contextText = context.join("\n").trim();
  const hasContext = contextText.split("\n").some((line) => line.trim() && !line.startsWith("#"));
  return {
    context: hasContext ? contextText + "\n" : null,
    leads: leadCount ? leads.join("\n").trim() + "\n" : null,
    leadCount,
  };
}
