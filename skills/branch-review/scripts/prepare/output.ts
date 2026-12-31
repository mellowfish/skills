import { existsSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { type Checkout, git, tryGit } from "../lib/git.ts";
import { type Refusal, refuse } from "../lib/refusal.ts";
import { FINDINGS_PATTERN, globMatch, resolveFile } from "../run/fence.ts";
import { type Result, ok } from "../shared/result.ts";
import { type Work, deriveOutputPath } from "./planning.ts";

interface OutputOptions {
  checkout: Checkout;
  head: string;
  work: Work;
}

function relativeToRepo({
  checkout: { deps, repo },
  output,
}: {
  checkout: Checkout;
  output: string;
}): Result<string, Refusal> {
  if (!isAbsolute(output)) return ok(output);
  const path = relative(repo, resolveFile(output));
  if (path === ".." || path.startsWith("../") || isAbsolute(path)) {
    return refuse({ reason: "OUTPUT_OUTSIDE_REPO", output });
  }
  deps.err(`warning: --output ${output} is absolute — using ${path}; pass a repo-relative path`);
  return ok(path);
}

function requestedOutput(options: { checkout: Checkout; output: string }): Result<string, Refusal> {
  return relativeToRepo(options).andThen((path): Result<string, Refusal> =>
    path.split("/").some((segment) => segment === "." || segment === "..")
      ? refuse({ reason: "OUTPUT_HAS_DOT_SEGMENT", output: options.output })
      : ok(path)
  );
}

function derivedOutput({ checkout, head, work }: OutputOptions): Result<string, Refusal> {
  const output = deriveOutputPath(work);
  if (!output) return refuse({ reason: "NO_OUTPUT_NAME" });
  const plan = work.doc;
  if (!plan) return ok(output);
  return git({ checkout, args: ["show", `${head}:${plan}`] }).andThen(
    (text): Result<string, Refusal> =>
      /^## Phases\b/m.test(text) ? refuse({ reason: "PHASED_PLAN", plan, output }) : ok(output)
  );
}

function refuseUnusable({
  checkout,
  output,
}: {
  checkout: Checkout;
  output: string;
}): Result<string, Refusal> {
  // Checked here because the merger would only be stopped after every reviewer has run.
  if (!globMatch({ pattern: FINDINGS_PATTERN, path: output })) {
    return refuse({ reason: "OUTPUT_NOT_WRITABLE", output });
  }
  const isCommitted = tryGit({ checkout, args: ["cat-file", "-e", `HEAD:${output}`] }).code === 0;
  return isCommitted || existsSync(join(checkout.repo, output))
    ? refuse({ reason: "OUTPUT_EXISTS", output })
    : ok(output);
}

export function chooseOutput({
  requested,
  ...options
}: OutputOptions & { requested: string | undefined }): Result<string, Refusal> {
  const { checkout } = options;
  const chosen =
    requested === undefined
      ? derivedOutput(options)
      : requestedOutput({ checkout, output: requested });
  return chosen.andThen((output) => refuseUnusable({ checkout, output }));
}
