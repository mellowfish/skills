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
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const v = args[i + 1];
    if (
      a === "--pr" ||
      a === "--base" ||
      a === "--output" ||
      a === "--brief" ||
      a === "--calibration-ref"
    ) {
      if (v === undefined || v.startsWith("--")) throw new Refusal(`${a} needs a value`);
      i++;
      if (a === "--pr") {
        if (!/^\d+$/.test(v)) throw new Refusal(`--pr needs a PR number, not '${v}'`);
        out.pr = Number(v);
      } else if (a === "--base") out.base = v;
      else if (a === "--brief") out.brief = v;
      else if (a === "--calibration-ref") out.calibrationRef = v;
      else out.output = v.replace(/^\.?\//, "");
    } else {
      throw new Refusal(`unknown argument '${a}'`);
    }
  }
  return out;
}

/** Returns the process exit code. */
export function run(argv: string[], deps: Deps): number {
  const [cmd, ...rest] = argv;
  try {
    switch (cmd) {
      case "prepare":
        prepare(deps, parsePrepare(rest));
        return 0;
      case "check-fence":
        checkFence(deps, rest[0]);
        return 0;
      case "fetch":
        return fetchCrossRepo(deps, rest[0]);
      case "assemble":
        assemble(deps, rest[0]);
        return 0;
      case "log":
        logStage(deps, rest[0], rest.slice(1));
        return 0;
      case "status":
        status(deps, rest[0]);
        return 0;
      case undefined:
      case "help":
      case "--help":
      case "-h":
        deps.out(HELP.trimEnd());
        return 0;
      default:
        deps.err(`unknown subcommand '${cmd}'\n${HELP.trimEnd()}`);
        return 2;
    }
  } catch (e) {
    if (e instanceof Refusal) {
      deps.err(`refused: ${e.message}`);
      return 1;
    }
    throw e;
  }
}
