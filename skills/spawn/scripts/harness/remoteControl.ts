import { dirname, join } from "node:path";
import { isFile, modifiedMs, namesIn, readText } from "../lib/paths.ts";
import { isRecord, isString } from "../lib/shape.ts";
import { type Accounts } from "../machine/accounts.ts";
import { capturePane } from "../machine/tmux.ts";
import { type LiveSession, type RemoteState } from "./index.ts";
import { type TranscriptRecord, recordOn, transcriptOf } from "./transcripts.ts";

export type RemoteControlEvent = "archived" | "archived?" | "auth" | "failed" | "active";

interface Hit {
  timestamp: string;
  /** cleared: a `/remote-control` or `/login`, which may or may not have brought it back. */
  event: RemoteControlEvent | "cleared" | "prompted";
}

/** Only for speed: tool output quoting a banner matches it too. */
const PREFILTER =
  /Remote Control disconnected|"subtype":"bridge_status"|"promptSource":"queued"|<command-name>\/(remote-control|login)<\/command-name>/;

const ISO_SECONDS = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d+)?Z$/;

const wholeSeconds = (milliseconds: number) => Math.floor(milliseconds / 1000);

function secondsOf(timestamp: string): number {
  const match = ISO_SECONDS.exec(timestamp);
  return match ? wholeSeconds(Date.parse(`${match[1]}Z`)) : 0;
}

/** As one sent from the app does; text typed at a busy terminal may too, so it is only a doubt. */
const isQueuedByPerson = ({ type, promptSource, origin }: TranscriptRecord) =>
  type === "user" && promptSource === "queued" && isRecord(origin) && origin.kind === "human";

function disconnectEvent(content: string): RemoteControlEvent {
  if (content.includes("code 4090")) return "archived";
  return content.includes("OAuth") ? "auth" : "failed";
}

function eventOf(record: TranscriptRecord): Hit["event"] | undefined {
  if (isQueuedByPerson(record)) return "prompted";
  const { type, subtype, content } = record;
  if (type !== "system" || !isString(content)) return undefined;
  if (subtype === "bridge_status")
    return content.startsWith("/remote-control is active") ? "active" : undefined;
  if (content.startsWith("Remote Control disconnected")) return disconnectEvent(content);
  return content.startsWith("<command-name>/") ? "cleared" : undefined;
}

/** From before the start, a `--continue` replays the banners of an earlier connection. */
const hitsIn = ({ text, startedMs }: { text: string; startedMs: number }): Hit[] =>
  text
    .split("\n")
    .filter((line) => PREFILTER.test(line))
    .flatMap((line) => {
      const record = recordOn(line);
      const event = record && eventOf(record);
      const timestamp = isString(record?.timestamp) ? record.timestamp : "";
      if (!event || secondsOf(timestamp) < wholeSeconds(startedMs)) return [];
      return [{ timestamp, event }];
    });

/** A `/clear` moves on to a new file; the bridge's id is what the old and the new one share. */
function siblingsOf({
  transcript,
  text,
  startedMs,
}: {
  transcript: string;
  text: string;
  startedMs: number;
}): string[] {
  const line = text.split("\n").find((line) => line.includes('"type":"bridge-session"'));
  const bridge = line && recordOn(line)?.bridgeSessionId;
  if (!bridge) return [];
  const since = wholeSeconds(startedMs) * 1000;
  const dir = dirname(transcript);
  return namesIn(dir)
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => join(dir, name))
    .filter((file) => file !== transcript && isFile(file) && (modifiedMs(file) ?? 0) > since)
    .map((file) => readText(file) ?? "")
    .filter((other) => other.includes(`"bridgeSessionId":"${String(bridge)}"`));
}

/** The last Remote Control event this process has recorded. */
export function transcriptEvent({
  accounts,
  sessionId,
  startedMs,
}: {
  accounts: Accounts;
  sessionId: string | undefined;
  startedMs: number;
}): RemoteControlEvent | undefined {
  const transcript = transcriptOf({ accounts, sessionId });
  const text = transcript && readText(transcript);
  if (!text) return undefined;
  const hits = [text, ...siblingsOf({ transcript, text, startedMs })]
    .flatMap((body) => hitsIn({ text: body, startedMs }))
    .sort((first, second) =>
      first.timestamp < second.timestamp ? -1 : Number(first.timestamp > second.timestamp)
    );
  const last = hits.findLast(({ event }) => event !== "prompted");
  if (!last || last.event === "cleared" || last.event === "prompted") return undefined;
  const promptedSince = hits.some(
    ({ event, timestamp }) => event === "prompted" && timestamp > last.timestamp
  );
  return last.event === "archived" && promptedSince ? "archived?" : last.event;
}

/** The `/rc` pill, at the end of a line of the screen. */
export const remoteControlPill = (pane: string): string | undefined =>
  pane
    .split("\n")
    .map((line) => /^.*(\/rc(?: [a-z]+)?)(?:…)?\s*$/.exec(line)?.[1])
    .findLast((pill) => pill !== undefined);

const PILL_STATES: Record<string, RemoteState> = {
  "/rc failed": "failed",
  "/rc reconnecting": "reconnecting",
  "/rc connecting": "connecting",
  "/rc": "active",
  "/rc active": "active",
};

/** A recorded failure is final; otherwise the pill wins, since it is drawn live. */
export function remoteControlState({
  exec,
  accounts,
  registry,
  pid,
  tmuxSession,
}: LiveSession): RemoteState {
  if (!pid) return "-";
  const { sessionId, startedAt } = registry.sessionRecord(pid);
  const event = transcriptEvent({ accounts, sessionId, startedMs: startedAt });
  if (event && event !== "active") return event;
  const pill = tmuxSession && remoteControlPill(capturePane({ exec, target: tmuxSession }));
  return (pill && PILL_STATES[pill]) || (event ?? "?");
}
