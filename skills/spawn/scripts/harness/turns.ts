import { readFileSync } from "node:fs";
import { isRecord, isString } from "../lib/shape.ts";
import { type Accounts } from "../machine/accounts.ts";
import { type TurnState } from "./index.ts";
import { type TranscriptRecord, blocksOf, recordsIn, transcriptOf } from "./transcripts.ts";

type Matches = (command: string) => boolean;

const NEWLINE = 10;

/** Each line with the offset just past it, in bytes. */
function* linesWithEnds(body: Buffer): Generator<{ line: string; end: number }> {
  let start = 0;
  while (start < body.length) {
    const newlineAt = body.indexOf(NEWLINE, start);
    const end = newlineAt < 0 ? body.length : newlineAt + 1;
    yield { line: body.subarray(start, end).toString("utf8"), end };
    start = end;
  }
}

function ran({ record, matches }: { record: TranscriptRecord; matches: Matches }): boolean {
  if (record.type !== "assistant" || record.isSidechain) return false;
  return blocksOf(record).some(({ type, input }) => {
    const command = isRecord(input) ? input.command : undefined;
    return type === "tool_use" && isString(command) && matches(command);
  });
}

/** Just past the newest call that `matches`: by the file's end, a short turn may be over. */
export function turnMark({
  accounts,
  sessionId,
  matches,
}: {
  accounts: Accounts;
  sessionId: string;
  matches: Matches;
}): number | undefined {
  const file = transcriptOf({ accounts, sessionId });
  if (!file) return undefined;
  let mark: number | undefined;
  for (const { line, end } of linesWithEnds(readFileSync(file)))
    if (line.includes('"tool_use"') && recordsIn(line).some((record) => ran({ record, matches })))
      mark = end;
  return mark;
}

/** Neither a tool's result nor a note Claude added to the turn itself. */
const startsTurn = (record: TranscriptRecord) =>
  record.type === "user" &&
  (!record.isMeta || Boolean(record.promptSource)) &&
  !blocksOf(record).some((block) => block.type === "tool_result");

/** A message queued before the mark may show only as the attachment that delivers it. */
const isDelivery = ({ type, attachment }: TranscriptRecord) =>
  type === "queue-operation" ||
  (type === "attachment" && isRecord(attachment) && attachment.type === "queued_command");

/** Any doubt reads as a new turn, because the caller is about to kill the session. */
export function turnSince({
  accounts,
  sessionId,
  mark,
}: {
  accounts: Accounts;
  sessionId: string;
  mark: number;
}): TurnState {
  const file = transcriptOf({ accounts, sessionId });
  const body = file && readFileSync(file);
  if (!body || body.length < mark) return "new-turn";
  const since = recordsIn(body.subarray(mark).toString("utf8")).filter(
    (record) => !record.isSidechain
  );
  if (since.some((record) => isDelivery(record) || startsTurn(record))) return "new-turn";
  // Not a reply's `end_turn`: Stop hooks run after it, and may send the session back to work.
  const last = since.findLast(
    ({ type, subtype }) =>
      type === "user" || type === "assistant" || (type === "system" && subtype === "turn_duration")
  );
  return last?.type === "system" ? "ended" : "running";
}
