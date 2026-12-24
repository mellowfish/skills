import { assemble } from "./assemble.ts";
import { fetchCrossRepo } from "./fetch.ts";
import { type PrepareArgs, prepare } from "./prepare.ts";
import { checkFence, logStage, status } from "./stages.ts";
import { type Deps, Refusal } from "./types.ts";

export const HELP = `branch-review — scripted stages of the branch-review pipeline (run from inside the reviewed repo)

  prepare [--pr <n>] [--base <ref>] [--output <repo-relative path>] [--brief <file>] [--calibration-ref <ref>]
  check-fence <run>
  fetch <run>
  assemble <run>
  log <run> <stage> done|failed <note>
  status <run>
  help
`;

function parsePrepare(args: string[]) {
  const out: PrepareArgs = {};
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    const value = args[index + 1];
    if (
      flag === "--pr" ||
      flag === "--base" ||
      flag === "--output" ||
      flag === "--brief" ||
      flag === "--calibration-ref"
    ) {
      if (value === undefined || value.startsWith("--")) throw new Refusal(`${flag} needs a value`);
      index++;
      if (flag === "--pr") {
        if (!/^\d+$/.test(value)) throw new Refusal(`--pr needs a PR number, not '${value}'`);
        out.pr = Number(value);
      } else if (flag === "--base") out.base = value;
      else if (flag === "--brief") out.brief = value;
      else if (flag === "--calibration-ref") out.calibrationRef = value;
      else out.output = value.replace(/^\.\//, "");
    } else {
      throw new Refusal(`unknown argument '${flag}'`);
    }
  }
  return out;
}

/** Returns the process exit code. */
export function run({ argv, deps }: { argv: string[]; deps: Deps }): number {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case "prepare":
        prepare({ deps, args: parsePrepare(rest) });
        return 0;
      case "check-fence":
        checkFence({ deps, runArg: rest[0] });
        return 0;
      case "fetch":
        return fetchCrossRepo({ deps, runArg: rest[0] });
      case "assemble":
        assemble({ deps, runArg: rest[0] });
        return 0;
      case "log":
        logStage({ deps, runArg: rest[0], args: rest.slice(1) });
        return 0;
      case "status":
        status({ deps, runArg: rest[0] });
        return 0;
      case undefined:
      case "help":
      case "--help":
      case "-h":
        deps.out(HELP.trimEnd());
        return 0;
      default:
        deps.err(`unknown subcommand '${command}'\n${HELP.trimEnd()}`);
        return 2;
    }
  } catch (error) {
    if (error instanceof Refusal) {
      deps.err(`refused: ${error.message}`);
      return 1;
    }
    throw error;
  }
}
