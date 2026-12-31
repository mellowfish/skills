import { type Refusal, describeRefusal, refuse } from "../lib/refusal.ts";
import { type Deps } from "../lib/types.ts";
import { type PrepareArgs } from "../prepare/plan.ts";
import { type Result, ok } from "../shared/result.ts";
import { assemble } from "./assemble.ts";
import { fetchCrossRepo } from "./fetch.ts";
import { prepare } from "./prepare.ts";
import { checkFence, logStage, status } from "./stages.ts";

const HELP = `branch-review — scripted stages of the branch-review pipeline (run from inside the reviewed repo)

  prepare [--pr <n>] [--base <ref>] [--output <repo-relative path>] [--brief <file>] [--calibration-ref <ref>]
  check-fence <run>
  fetch <run>
  assemble <run>
  log <run> <stage> done|failed <note>
  status <run>
  help`;

function parsePullRequest(value: string): Result<PrepareArgs, Refusal> {
  return /^\d+$/.test(value)
    ? ok({ pr: Number(value) })
    : refuse({ reason: "PR_NOT_A_NUMBER", value });
}

const PREPARE_FLAGS = new Map<string, (value: string) => Result<PrepareArgs, Refusal>>([
  ["--pr", parsePullRequest],
  ["--base", (base) => ok({ base })],
  ["--output", (output) => ok({ output: output.replace(/^\.\//, "") })],
  ["--brief", (brief) => ok({ brief })],
  ["--calibration-ref", (calibrationRef) => ok({ calibrationRef })],
]);

function parsePrepare(args: string[]): Result<PrepareArgs, Refusal> {
  const [flag, value, ...rest] = args;
  if (flag === undefined) return ok({});
  const parse = PREPARE_FLAGS.get(flag);
  if (!parse) return refuse({ reason: "UNKNOWN_ARGUMENT", argument: flag });
  if (value === undefined || value.startsWith("--")) {
    return refuse({ reason: "FLAG_NEEDS_VALUE", flag });
  }
  return parse(value).andThen((parsed) =>
    parsePrepare(rest).map((others) => ({ ...parsed, ...others }))
  );
}

function runCommand({ argv, deps }: { argv: string[]; deps: Deps }): Result<number, Refusal> {
  const [command, ...args] = argv;
  const [runArg] = args;
  const succeeded = () => 0;
  switch (command) {
    case "prepare":
      return parsePrepare(args)
        .andThen((prepareArgs) => prepare({ deps, args: prepareArgs }))
        .map(succeeded);
    case "check-fence":
      return checkFence({ deps, runArg }).map(succeeded);
    case "fetch":
      return fetchCrossRepo({ deps, runArg });
    case "assemble":
      return assemble({ deps, runArg }).map(succeeded);
    case "log":
      return logStage({ deps, runArg, args: args.slice(1) }).map(succeeded);
    case "status":
      return status({ deps, runArg }).map(succeeded);
    case undefined:
    case "help":
    case "--help":
    case "-h":
      deps.out(HELP);
      return ok(0);
    default:
      return refuse({ reason: "UNKNOWN_SUBCOMMAND", command });
  }
}

export function run({ argv, deps }: { argv: string[]; deps: Deps }): number {
  return runCommand({ argv, deps }).match(
    (exitCode) => exitCode,
    (refusal) => {
      const message = describeRefusal(refusal);
      if (refusal.reason === "UNKNOWN_SUBCOMMAND") {
        deps.err(`${message}\n${HELP}`);
        return 2;
      }
      deps.err(`refused: ${message}`);
      return 1;
    }
  );
}
