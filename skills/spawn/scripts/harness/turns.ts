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

interface ShellCall {
  id: string;
  command: string;
}

function shellCall({ id, input }: { id: unknown; input: unknown }): ShellCall[] {
  const command = isRecord(input) ? input.command : undefined;
  return isString(id) && isString(command) ? [{ id, command }] : [];
}

function shellCallsOn(record: TranscriptRecord): ShellCall[] {
  const { type, toolUseId, input, isSidechain } = record;
  if (type === "call-started") return shellCall({ id: toolUseId, input });
  if (type !== "assistant" || isSidechain) return [];
  return blocksOf(record)
    .filter((block) => block.type === "tool_use")
    .flatMap((block) => shellCall({ id: block.id, input: block.input }));
}

const mayHoldCall = (line: string) =>
  line.includes('"tool_use"') || line.includes('"call-started"');

/** Just past the newest matching call's first record: the reply holding it can land much later. */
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
  const seen = new Set<string>();
  let mark: number | undefined;
  for (const { line, end } of linesWithEnds(readFileSync(file))) {
    if (!mayHoldCall(line)) continue;
    for (const { id, command } of recordsIn(line).flatMap(shellCallsOn)) {
      if (seen.has(id) || !matches(command)) continue;
      seen.add(id);
      mark = end;
    }
  }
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
