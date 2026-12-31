import { closeSync, openSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { isFile, namesIn, readText, realPath } from "../lib/paths.ts";
import { decodeJson, isRecord, isString } from "../lib/shape.ts";
import { type Accounts, accountDir } from "../machine/accounts.ts";
import { fromThrowable } from "../shared/result.ts";

export type TranscriptRecord = Record<string, unknown>;

/** A session id is unique, so only one account can hold its transcript. */
export function transcriptOf({
  accounts,
  sessionId,
}: {
  accounts: Accounts;
  sessionId: string | undefined;
}): string | undefined {
  if (!sessionId) return undefined;
  for (const { dir } of accounts.list) {
    const projects = join(dir, "projects");
    const file = namesIn(projects)
      .map((project) => join(projects, project, `${sessionId}.jsonl`))
      .find(isFile);
    if (file) return file;
  }
  return undefined;
}

/** A line being written as we read it is not a record yet. */
export const recordOn = (line: string): TranscriptRecord | undefined =>
  decodeJson({ text: line, is: isRecord }).unwrapOr(undefined);

export const recordsIn = (text: string): TranscriptRecord[] =>
  text
    .split("\n")
    .filter(Boolean)
    .map(recordOn)
    .filter((record) => record !== undefined);

const contentOf = ({ message }: TranscriptRecord): unknown =>
  isRecord(message) ? message.content : undefined;

export function blocksOf(record: TranscriptRecord): Record<string, unknown>[] {
  const content = contentOf(record);
  return Array.isArray(content) ? content.filter(isRecord) : [];
}

/** Not a local command or its output, a meta record or a tool result; a peer's message counts. */
function isPrompt(record: TranscriptRecord): boolean {
  if (record.type !== "user" || record.isMeta) return false;
  const content = contentOf(record);
  if (isString(content)) return !/^\s*<(command-name|command-message|local-command)/.test(content);
  return blocksOf(record).some((block) => block.type === "text");
}

const CHUNK_BYTES = 65_536;

interface Part {
  text: string;
  /** Whether that is all of the file. */
  whole: boolean;
}

/** The start or the end of a file, which may be large. */
export const readPart = fromThrowable(
  ({ file, from }: { file: string; from: "start" | "end" }): Part => {
    const { size } = statSync(file);
    const length = Math.min(size, CHUNK_BYTES);
    const descriptor = openSync(file, "r");
    try {
      const buffer = Buffer.alloc(length);
      const position = from === "start" ? 0 : size - length;
      const bytesRead = readSync(descriptor, buffer, 0, length, position);
      return { text: buffer.toString("utf8", 0, bytesRead), whole: length === size };
    } finally {
      closeSync(descriptor);
    }
  },
  () => undefined
);

/** A reply counts too: a session driven only by a slash command holds no plain prompt. */
const saidSomething = (text: string) =>
  recordsIn(text).some((record) => record.type === "assistant" || isPrompt(record));

/** `--continue` ignores what `claude -p` leaves, and a session nobody spoke in is not worth it. */
function isConversation(file: string): boolean {
  const { text, whole } = readPart({ file, from: "start" }).unwrapOr({ text: "", whole: true });
  const entrypoint = /"entrypoint":"([^"]*)"/.exec(text)?.[1];
  if (entrypoint === undefined || entrypoint === "sdk-cli") return false;
  return saidSomething(text) || (!whole && saidSomething(readText(file) ?? ""));
}

/** Claude's own rule for a folder's name under `projects/`, which cuts long ones. */
const projectSlug = (dir: string) => dir.replace(/[^A-Za-z0-9]/g, "-");
const SLUG_MAX = 200;

export function hasConversation({ accountDir, dir }: { accountDir: string; dir: string }): boolean {
  const projects = join(accountDir, "projects");
  const slugs = [dir, realPath(dir) ?? dir].map(projectSlug);
  const isFor = (name: string) =>
    slugs.some((slug) =>
      slug.length > SLUG_MAX ? name.startsWith(slug.slice(0, SLUG_MAX)) : name === slug
    );
  return namesIn(projects)
    .filter(isFor)
    .flatMap((name) => namesIn(join(projects, name)).map((file) => join(projects, name, file)))
    .some((file) => file.endsWith(".jsonl") && isConversation(file));
}

export function canContinue({
  accounts,
  account,
  dir,
  want,
}: {
  accounts: Accounts;
  account: string;
  dir: string;
  want: boolean;
}): boolean {
  const home = accountDir({ accounts, name: account });
  return want && home !== undefined && hasConversation({ accountDir: home, dir });
}

/** A `/clear` starts a new file, so one that holds the command and no prompt is untouched since. */
export function sessionCleared({
  accounts,
  sessionId,
}: {
  accounts: Accounts;
  sessionId: string | undefined;
}): boolean {
  const file = transcriptOf({ accounts, sessionId });
  const text = file && readText(file);
  if (!text?.includes("<command-name>/clear</command-name>")) return false;
  return !recordsIn(text).some(isPrompt);
}
