import { type Exec } from "../lib/exec.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";
import { type Accounts, loadAccounts } from "./accounts.ts";
import { type Config } from "./config.ts";
import { type Refusal, refuse } from "./refusal.ts";
import { Registry } from "./registry.ts";
import { type Launch } from "./report.ts";
import { type Root, readRoots } from "./roots.ts";
import { Roster, rosterSync } from "./roster.ts";

export interface Io {
  out(text: string): void;
  err(text: string): void;
}

/** What finding a folder needs. */
export interface Places {
  config: Config;
  roots: Root[];
  roster: Roster;
  /** Where the command was typed, when not this process's own directory. */
  cwd?: string;
}

/** The machine as read once, at the start of a run. */
export interface Context extends Places {
  exec: Exec;
  accounts: Accounts;
  registry: Registry;
  io: Io;
  /** Launched this run, less any the survival check found gone. */
  launched: Launch[];
}

function checkPrograms({ exec, config }: Pick<Context, "exec" | "config">): Result<void, Refusal> {
  const why = config.harness.notRunnable();
  if (why) return refuse({ reason: "HARNESS_NOT_RUNNABLE", why });
  if (exec.run({ command: "tmux", args: ["-V"] }).code !== 0) return refuse({ reason: "NO_TMUX" });
  return ok();
}

export function openContext({
  io,
  exec,
  config,
  cwd,
}: Pick<Context, "io" | "exec" | "config" | "cwd">): Result<Context, Refusal> {
  return safeTry<Context, Refusal>(function* () {
    yield* checkPrograms({ exec, config });
    const accounts = yield* loadAccounts(config);
    const roots = yield* readRoots(config);
    const roster = yield* Roster.open(config.rosterFile);
    const registry = Registry.load({ exec, config, accounts });
    const context = { io, exec, config, cwd, accounts, roots, roster, registry, launched: [] };
    // A name changed in the app shows only while its session lives, so every run writes it down.
    rosterSync(context);
    return ok(context);
  });
}
