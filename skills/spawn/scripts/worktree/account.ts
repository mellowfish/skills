import { writeFileSync } from "node:fs";
import { type Exec } from "../lib/exec.ts";
import { gitPath } from "../lib/git.ts";
import { readText } from "../lib/paths.ts";
import { type AccountChoice, type AccountSources, resolveAccount } from "../machine/accounts.ts";
import { type Context } from "../machine/context.ts";
import { type RefusalOf } from "../machine/refusal.ts";
import { type Result } from "../shared/result.ts";

interface Place {
  exec: Exec;
  worktree: string;
}

// In the worktree's own git dir: beside the brief it would be untracked work, and keep every reap.
const accountFile = (place: Place) => gitPath({ ...place, name: "sessions-account" });

const rememberedIn = (place: Place): string | undefined => {
  const file = accountFile(place);
  return (file && readText(file)?.split("\n")[0]?.replace(/\s+/g, "")) || undefined;
};

/** What the worktree remembers comes before the account a session is running on. */
export function worktreeAccount({
  context,
  worktree,
  explicit,
  running,
}: {
  context: Pick<Context, "accounts" | "exec">;
  worktree: string;
  explicit?: string;
  running?: string;
}): Result<AccountChoice, RefusalOf<"ACCOUNT_UNKNOWN">> {
  const { accounts, exec } = context;
  const kept = rememberedIn({ exec, worktree });
  const remembered: Pick<AccountSources, "remembered" | "rememberedFrom"> =
    !kept && running
      ? { remembered: running, rememberedFrom: "the running session" }
      : { remembered: kept, rememberedFrom: "the worktree's remembered account" };
  return resolveAccount({ accounts, exec, explicit, ...remembered, dir: worktree });
}

/** A failure only warns: the session is already up. */
export function rememberAccount({
  context: { accounts, exec, io },
  worktree,
  account,
}: {
  context: Context;
  worktree: string;
  account: string;
}) {
  if (accounts.implicit) return;
  const file = accountFile({ exec, worktree });
  try {
    if (!file) throw new Error("no git dir");
    writeFileSync(file, `${account}\n`);
  } catch {
    io.err(`sessions: could not record account ${account} for ${worktree}\n`);
  }
}
