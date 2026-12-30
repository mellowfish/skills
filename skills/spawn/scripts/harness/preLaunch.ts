import { statSync } from "node:fs";
import { dirname, join } from "node:path";
import { readText } from "../lib/paths.ts";
import { decodeJson, isRecord } from "../lib/shape.ts";
import { writeFileAtomic } from "../lib/writeFile.ts";
import { accountDir } from "../machine/accounts.ts";
import { type PreparationContext } from "./index.ts";

interface OnAccount {
  context: PreparationContext;
  account: string;
}

/** The `.claude.json` a launch on this account will read. */
function claudeJsonPath({ context: { config, accounts }, account }: OnAccount): string | undefined {
  const { env, home } = config;
  if (accounts.implicit) return join(env.CLAUDE_CONFIG_DIR || home, ".claude.json");
  const dir = accountDir({ accounts, name: account });
  return dir && join(dir === join(home, ".claude") ? home : dir, ".claude.json");
}

interface ClaudeJson {
  file: string;
  saved: Record<string, unknown>;
  projects: Record<string, unknown>;
}

function readClaudeJson(on: OnAccount): ClaudeJson | undefined {
  const file = claudeJsonPath(on);
  const saved =
    file && decodeJson({ text: readText(file) ?? "", is: isRecord }).unwrapOr(undefined);
  if (!saved) return undefined;
  return { file, saved, projects: isRecord(saved.projects) ? saved.projects : {} };
}

function projectAt({ projects, path }: Pick<ClaudeJson, "projects"> & { path: string }) {
  const project = projects[path];
  return isRecord(project) ? project : {};
}

/** Without this, Claude skips imports from outside the repo in a new worktree, and never says. */
export function approveIncludes({ context, worktree, account }: OnAccount & { worktree: string }) {
  const claudeJson = readClaudeJson({ context, account });
  if (!claudeJson) return;
  const { file, saved, projects } = claudeJson;
  const project = projectAt({ projects, path: worktree });
  if (project.hasClaudeMdExternalIncludesApproved === true) return;
  const approved = {
    ...project,
    hasClaudeMdExternalIncludesApproved: true,
    hasClaudeMdExternalIncludesWarningShown: true,
  };
  const next = { ...saved, projects: { ...projects, [worktree]: approved } };
  try {
    const content = `${JSON.stringify(next, null, 2)}\n`;
    writeFileAtomic({ file, content, mode: statSync(file).mode });
  } catch {
    // Unwritable: the person approves the includes in the session instead.
  }
}

/** Trust covers what is below it, but the home folder's own covers nothing. */
function* ancestorsBelow({ dir, home }: { dir: string; home: string }) {
  for (let at = dir; at && at !== "/" && at !== home; at = dirname(at)) yield at;
}

/** Only a warning: trusting a folder is the person's call. */
export function warnUntrusted({
  context,
  dir,
  account,
  session,
  hint = "trusting the main checkout covers later worktrees",
}: OnAccount & { dir: string; session: string; hint?: string }) {
  const claudeJson = readClaudeJson({ context, account });
  if (!claudeJson) return;
  for (const path of ancestorsBelow({ dir, home: context.config.home }))
    if (projectAt({ ...claudeJson, path }).hasTrustDialogAccepted === true) return;
  context.io.err(
    `sessions: no trusted folder above ${dir} — ${session} will wait at the trust prompt\n`
  );
  context.io.err(`          answer it once with: tmux attach -t ${session} (${hint})\n`);
}
