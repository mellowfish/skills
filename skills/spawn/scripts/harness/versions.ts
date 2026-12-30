import { readlinkSync } from "node:fs";
import { basename } from "node:path";
import { type Exec, output } from "../lib/exec.ts";
import { paneCommand } from "../machine/tmux.ts";
import { type LiveSession } from "./index.ts";
import { readPart, transcriptOf } from "./transcripts.ts";

const VERSION = /^[0-9]+(\.[0-9]+)+$/;

/** Claude sets its process title to its version; a desktop pane has only its transcript. */
export function sessionVersion({
  exec,
  accounts,
  registry,
  pid,
  tmuxSession,
}: LiveSession): string | null {
  if (!pid) return null;
  const title = tmuxSession && paneCommand({ exec, target: tmuxSession });
  if (title && VERSION.test(title)) return title;
  const file = transcriptOf({ accounts, sessionId: registry.sessionRecord(pid).sessionId });
  if (!file) return "";
  // The running process wrote the last one.
  const { text } = readPart({ file, from: "end" }).unwrapOr({ text: "" });
  return [...text.matchAll(/"version":"([^"]*)"/g)].at(-1)?.[1] ?? "";
}

/** `~/.local/bin/claude` links to a file named for its version, which saves running it. */
function linkedVersion(claudeBin: string): string | undefined {
  try {
    const version = basename(readlinkSync(claudeBin));
    return VERSION.test(version) ? version : undefined;
  } catch {
    return undefined;
  }
}

export function installedVersion({ exec, claudeBin }: { exec: Exec; claudeBin: string }): string {
  const asked = () => output({ exec, command: claudeBin, args: ["--version"] });
  return linkedVersion(claudeBin) ?? (asked()?.trim().split(/\s+/)[0] || "-");
}
