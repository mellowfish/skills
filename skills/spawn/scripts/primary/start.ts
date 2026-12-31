import { tilde } from "../lib/paths.ts";
import { type AccountChoice, resolveAccount } from "../machine/accounts.ts";
import { type Context } from "../machine/context.ts";
import { dirFlag, nameFor } from "../machine/folders.ts";
import { type Refusal, type RefusalOf, describeRefusal } from "../machine/refusal.ts";
import {
  type Outcome,
  type Planned,
  argvLine,
  done,
  failed,
  left,
  paren,
  skipped,
} from "../machine/report.ts";
import { isFolder } from "../machine/roots.ts";
import { rememberedName } from "../machine/roster.ts";
import {
  accountNote,
  launch,
  launchArgv,
  liveStatus,
  pidText,
  runningAccount,
} from "../machine/sessionProcess.ts";
import { hasSession, panePid, tmuxWhy } from "../machine/tmux.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";
import { type Target } from "./targets.ts";

export interface PrimaryLaunch {
  continueConversation: boolean;
  prompt?: string;
  extra: string[];
}

export interface StartOptions extends PrimaryLaunch {
  dry: boolean;
  /** What `--account` said. */
  explicit?: string;
}

interface Start extends StartOptions {
  context: Context;
  target: Target;
  account: string;
}

/** Under its remembered name, so a session renamed once keeps that name for good. */
export function primaryLine({
  context,
  target: { dir, session },
  ...options
}: { context: Context; target: Target; account: string } & PrimaryLaunch) {
  const name = rememberedName({ context, dir, session });
  return { name, argv: launchArgv({ context, dir, name, ...options }) };
}

export const primaryAccountChoice = ({
  context,
  dir,
  explicit,
}: {
  context: Context;
  dir: string;
  explicit?: string;
}): Result<AccountChoice, RefusalOf<"ACCOUNT_UNKNOWN">> =>
  resolveAccount({
    ...context,
    explicit,
    remembered: context.roster.byDir(dir)?.account,
    rememberedFrom: "roster",
    dir,
  });

export const sharedCheckout = (others: number) =>
  others > 0 ? [`this checkout already holds ${others} other session(s) (Desktop pane?)`] : [];

function alreadyRunning({ context, target, explicit, account }: Start): Outcome {
  const { session, dir } = target;
  const pid = panePid({ exec: context.exec, target: session });
  const on = runningAccount({ context, pid });
  const move = `\`sessions restart ${dirFlag({ context, dir })} --account ${account}\` moves it`;
  const status = liveStatus({ context, pid });
  return left({
    context,
    text: `already running ${session}${paren(pidText(pid), status, on && `account ${on}`)} — left alone`,
    details: explicit && on && on !== account ? [`it is on ${on}, not ${account} — ${move}`] : [],
  });
}

function startPrimary(start: Start): Outcome {
  const { context, target, account, continueConversation } = start;
  const { dir, session } = target;
  if (hasSession({ exec: context.exec, name: session })) return alreadyRunning(start);
  const { name, argv } = primaryLine(start);
  const onAccount = paren(accountNote({ context, account }));
  const verb = continueConversation ? "resume" : "start";
  if (start.dry)
    return done({
      context,
      text: `would ${verb} ${session}${onAccount}`,
      details: [`in ${dir}, named "${name}"`, argvLine(argv)],
    });
  const sharing = context.registry.inCwd({ dir }).length;
  const retry = `sessions ${verb} ${dirFlag({ context, dir })}`;
  const result = launch({ context, session, dir, argv, retry });
  if (result.code !== 0)
    return failed({ context, session, what: `tmux new-session failed: ${tmuxWhy(result)}`, retry });
  const hint = "trusting a folder above it covers every folder under it";
  context.config.harness.warnUnattended({ context, dir, account, session, hint });
  return done({
    context,
    text: `${verb === "resume" ? "resumed" : "started"} ${session}${onAccount}`,
    details: sharedCheckout(sharing),
  });
}

function startAndRemember(start: Start): Outcome {
  const { context, target, account } = start;
  const outcome = startPrimary(start);
  if (start.dry || outcome === "failed") return outcome;
  context.roster.upsert({
    ...target,
    name: rememberedName({ context, ...target }),
    // One found already running keeps the account the roster sync saw it on.
    account: outcome === "done" && !context.accounts.implicit ? account : undefined,
  });
  return outcome;
}

const skipPlan = ({
  context,
  target: { session },
  refusal,
  details,
}: {
  context: Context;
  target: Target;
  refusal: Refusal;
  details?: string[];
}): Planned => ({
  session,
  run: () => ok(skipped({ context, session, reason: describeRefusal(refusal), details })),
});

/** With `fromRoster`, an entry gone stale is skipped, so it cannot take the others down with it. */
export function planStart({
  context,
  targets,
  fromRoster,
  ...options
}: {
  context: Context;
  targets: Target[];
  fromRoster: boolean;
} & StartOptions): Result<Planned[], Refusal> {
  const { config } = context;
  const planOne = (target: Target): Result<Planned, Refusal> => {
    const { dir, session } = target;
    if (fromRoster && !isFolder({ config, dir })) {
      const refusal: Refusal = { reason: "STALE_ENTRY", dir: tilde({ config, path: dir }) };
      const fix = `\`sessions stop ${dirFlag({ context, dir })}\` takes it off the roster`;
      return ok(skipPlan({ context, target, refusal, details: [fix] }));
    }
    const choice = primaryAccountChoice({ context, dir, explicit: options.explicit });
    if (choice.isErr() && fromRoster)
      return ok(skipPlan({ context, target, refusal: choice.error }));
    return choice
      .mapErr((refusal) => ({ ...refusal, folder: nameFor({ context, dir }) }))
      .map(({ account }) => ({
        session,
        dir,
        run: () => ok(startAndRemember({ context, target, account, ...options })),
      }));
  };
  return safeTry<Planned[], Refusal>(function* () {
    const plans: Planned[] = [];
    for (const target of targets) plans.push(yield* planOne(target));
    return ok(plans);
  });
}
