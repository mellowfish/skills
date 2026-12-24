import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { type Brief, splitBrief } from "./brief.ts";
import { isExcluded } from "./exclusions.ts";
import { FINDINGS_PATTERN, RUNS_DIR, globMatch, resolveFile } from "./fence.ts";
import { type Manifest, renderManifest } from "./manifest.ts";
import { deriveOutputPath, findPlanningDoc, isFindingsFileFor, workIdentity } from "./planning.ts";
import { type Deps, Refusal, git, resolves } from "./types.ts";
import { basename, clockTime, runStamp, shortSha, slugify, ticketFromBranch } from "./util.ts";

export const PRUNE_DAYS = 90;
// The skill folder, so agents can read SKILL.md's shared doctrine without a hardcoded path.
export const SKILL_DIR = resolve(import.meta.dirname, "../..");

export interface PrepareArgs {
  pr?: number;
  base?: string;
  output?: string;
  /** A run brief to split into the run's context and its leads. */
  brief?: string;
  /** A ref whose `.ai/review-calibration.md` replaces the working tree's for this run. */
  calibrationRef?: string;
}

interface PriorFile {
  name: string;
  content: string;
}

interface Plan {
  repo: string;
  mode: "own" | "teammate-pr";
  pr?: number;
  branch: string;
  baseRef: string;
  base: string;
  head: string;
  ticket: string | null;
  planning: { path: string | null; source: string };
  output: string;
  stampHost: string;
  included: string[];
  excluded: string[];
  prior: PriorFile[];
  pending: { id: string; comments: { path: string; line: number | null; body: string }[] } | null;
  calibration: string | null;
  calibrationRef: string | null;
  brief: Brief | null;
  modified: number;
}

type Json = Record<string, unknown>;

/** `value` as an object, or an empty one: gh's JSON is read field by field, each one checked. */
function objectOrEmpty(value: unknown): Json {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : {};
}

function text({ value, what }: { value: unknown; what: string }): string {
  if (typeof value !== "string" || !value) throw new Refusal(`gh returned no ${what}`);
  return value;
}

function ghJson({
  deps,
  repo,
  args,
  what,
}: {
  deps: Deps;
  repo: string;
  args: string[];
  what: string;
}): Json {
  const result = deps.exec({ command: "gh", args, cwd: repo });
  if (result.code !== 0)
    throw new Refusal(`gh ${what} failed: ${result.stderr.trim() || `exit ${result.code}`}`);
  try {
    return objectOrEmpty(JSON.parse(result.stdout));
  } catch {
    throw new Refusal(`gh ${what} returned something that is not JSON`);
  }
}

const PENDING_QUERY =
  "query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){id reviews(states:PENDING,first:1){nodes{id author{login} comments(first:100){nodes{path line body}}}}}}}";

function priorPasses({
  deps,
  repo,
  head,
  tracked,
  id,
  output,
}: {
  deps: Deps;
  repo: string;
  head: string;
  tracked: Set<string>;
  id: string | null;
  output: string;
}): PriorFile[] {
  // With no identity the person named the output; its stem is the best guess at one.
  const key = id ?? basename(output).replace(/-code-review.*$|\.md$/, "");
  const wanted = (file: string) =>
    file !== output && isFindingsFileFor({ name: basename(file), id: key });

  const found: { path: string; content: string; suffix: string }[] = [];
  for (const file of [...tracked].filter(wanted).sort()) {
    const result = deps.exec({ command: "git", args: ["show", `${head}:${file}`], cwd: repo });
    if (result.code !== 0) continue;
    const blob = git({ deps, cwd: repo, args: ["rev-parse", "--short", `${head}:${file}`] });
    found.push({ path: file, content: result.stdout, suffix: blob });
  }

  const log = deps.exec({
    command: "git",
    args: [
      "-c",
      "core.quotepath=false",
      "log",
      "--all",
      "--diff-filter=D",
      "--format=%H",
      "--name-only",
      "--",
      "*-code-review*.md",
    ],
    cwd: repo,
  });
  const seen = new Set<string>();
  let sha = "";
  for (const line of log.code === 0 ? log.stdout.split("\n") : []) {
    if (/^[0-9a-f]{40}$/.test(line)) {
      sha = line;
    } else if (line && sha) {
      if (seen.has(line) || tracked.has(line) || !wanted(line)) continue;
      seen.add(line);
      const result = deps.exec({ command: "git", args: ["show", `${sha}^:${line}`], cwd: repo });
      if (result.code === 0)
        found.push({ path: line, content: result.stdout, suffix: shortSha(sha) });
    }
  }

  const counts = new Map<string, number>();
  for (const finding of found)
    counts.set(basename(finding.path), (counts.get(basename(finding.path)) ?? 0) + 1);
  const used = new Set<string>();
  return found.map((finding) => {
    let name = basename(finding.path);
    if ((counts.get(name) ?? 0) > 1) name = `${name}.${finding.suffix}`;
    while (used.has(name)) name += "_";
    used.add(name);
    return { name, content: finding.content };
  });
}

/**
 * `--output` as a repo-relative path. An absolute path inside the repo is converted, with a
 * warning; one outside it, or any `.` or `..` segment, is refused, since the findings file would
 * otherwise land at a path spelling out where the repo sits, or fail only at the merge.
 */
function repoRelativeOutput({
  deps,
  repo,
  output,
}: {
  deps: Deps;
  repo: string;
  output: string;
}): string {
  let relativePath = output;
  if (isAbsolute(output)) {
    relativePath = relative(repo, resolveFile(output));
    if (relativePath === ".." || relativePath.startsWith("../") || isAbsolute(relativePath)) {
      throw new Refusal(`--output ${output} is outside the repo — pass a repo-relative path`);
    }
    deps.err(
      `warning: --output ${output} is absolute — using ${relativePath}; pass a repo-relative path`
    );
  }
  if (relativePath.split("/").some((segment) => segment === "." || segment === "..")) {
    throw new Refusal(`--output ${output} has a . or .. segment — pass a plain repo-relative path`);
  }
  return relativePath;
}

function plan({ deps, args }: { deps: Deps; args: PrepareArgs }): Plan {
  const top = deps.exec({ command: "git", args: ["rev-parse", "--show-toplevel"], cwd: deps.cwd });
  if (top.code !== 0) throw new Refusal("not inside a git repository");
  const repo = realpathSync(top.stdout.trim());
  const gitInRepo = (args: string[]) => git({ deps, cwd: repo, args });

  const current = deps.exec({
    command: "git",
    args: ["symbolic-ref", "--short", "-q", "HEAD"],
    cwd: repo,
  });
  const currentBranch = current.code === 0 ? current.stdout.trim() : "";

  let mode: Plan["mode"] = "own";
  let branch: string;
  let head: string;
  let baseRef: string;
  let pr: number | undefined;

  if (args.pr !== undefined) {
    mode = "teammate-pr";
    pr = args.pr;
    const view = ghJson({
      deps,
      repo,
      args: ["pr", "view", String(pr), "--json", "headRefName,headRefOid,baseRefName"],
      what: `pr view ${pr}`,
    });
    const headRef = text({ value: view.headRefName, what: "headRefName" });
    if (currentBranch !== `${headRef}-review`) {
      throw new Refusal(
        `teammate PR #${pr}: the current branch is ${currentBranch ? `'${currentBranch}'` : "detached"}, not '${headRef}-review'. ` +
          `Never review onto their branch — create the local review branch first (TEAMMATE-PR.md, step 1).`
      );
    }
    const push = deps.exec({
      command: "git",
      args: ["config", `branch.${currentBranch}.pushRemote`],
      cwd: repo,
    });
    if (push.stdout.trim() !== "no-push") {
      deps.err(
        `warning: branch.${currentBranch}.pushRemote is not 'no-push' — a stray git push would reach their remote. ` +
          `Set it: git config branch.${currentBranch}.pushRemote no-push`
      );
    }
    head = text({ value: view.headRefOid, what: "headRefOid" });
    if (
      deps.exec({ command: "git", args: ["cat-file", "-e", `${head}^{commit}`], cwd: repo })
        .code !== 0
    ) {
      throw new Refusal(
        `PR head ${head} is not in this clone — run: git fetch origin pull/${pr}/head`
      );
    }
    branch = headRef;
    const baseName = text({ value: view.baseRefName, what: "baseRefName" });
    // The PR's base is the remote's branch: a local copy is whatever the user last pulled, and a
    // stale one moves the merge-base back and sweeps main's later commits into the review.
    // Best-effort refresh, like fetch's per-checkout fetch; offline, the existing ref stands.
    deps.exec({ command: "git", args: ["fetch", "--quiet", "origin", baseName], cwd: repo });
    baseRef =
      args.base ??
      (resolves({ deps, cwd: repo, ref: `origin/${baseName}` }) ? `origin/${baseName}` : baseName);
  } else {
    if (!currentBranch) throw new Refusal("HEAD is detached — check out the branch to review");
    branch = currentBranch;
    head = gitInRepo(["rev-parse", "HEAD"]);
    // Same reasoning as teammate mode: a stale local default branch moves the merge-base back and
    // sweeps already-merged work into the review, which once doubled a review's file count.
    const originHead = deps.exec({
      command: "git",
      args: ["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"],
      cwd: repo,
    });
    const defaultName =
      originHead.code === 0 && originHead.stdout.trim()
        ? originHead.stdout.trim().replace(/^origin\//, "")
        : "main";
    deps.exec({ command: "git", args: ["fetch", "--quiet", "origin", defaultName], cwd: repo });
    baseRef =
      args.base ??
      (resolves({ deps, cwd: repo, ref: `origin/${defaultName}` })
        ? `origin/${defaultName}`
        : defaultName);
  }
  if (!resolves({ deps, cwd: repo, ref: baseRef })) {
    throw new Refusal(`base ref '${baseRef}' does not resolve — pass --base <ref>`);
  }
  if (mode === "own") {
    // A branch behind its base would be reviewed against a base that is no longer current, and the
    // stamp would record it. Rebasing is a history rewrite, so it is the orchestrator's call, not ours.
    const behind = Number(gitInRepo(["rev-list", "--count", `${head}..${baseRef}`]));
    if (behind > 0) {
      throw new Refusal(
        `${branch} is ${behind} commit(s) behind ${baseRef} — rebase onto it first (git rebase ${baseRef}), then re-run prepare`
      );
    }
  }
  const base = gitInRepo(["merge-base", baseRef, head]);
  if (base === head) throw new Refusal(`no commits ahead of ${baseRef} — nothing to review`);

  const ticket = ticketFromBranch(branch);
  const changed = gitInRepo(["diff", "--name-only", "--no-renames", base, head])
    .split("\n")
    .filter(Boolean);
  const included = changed.filter((file) => !isExcluded(file));
  const excluded = changed.filter(isExcluded);
  if (included.length === 0) {
    throw new Refusal(
      `nothing to review: all ${changed.length} changed file(s) are excluded (lockfiles, build output, generated)`
    );
  }

  const tracked = new Set(
    gitInRepo(["ls-tree", "-r", "--name-only", "-z", head]).split("\0").filter(Boolean)
  );
  const planning = findPlanningDoc({ tracked, ticket, branch });

  // A phased plan's review is named for its phase, which only the orchestrator knows; the derived
  // name would read as a review of the whole plan.
  if (
    !args.output &&
    planning.path &&
    /^## Phases\b/m.test(gitInRepo(["show", `${head}:${planning.path}`]))
  ) {
    const derived = deriveOutputPath({ doc: planning.path, ticket, branch }) ?? "";
    throw new Refusal(
      `${planning.path} is a phased plan — pass --output ${derived.replace(/-code-review\.md$/, "-phase-N-code-review.md")} for the phase under review, or --output ${derived} to review the plan whole`
    );
  }
  const output =
    args.output !== undefined
      ? repoRelativeOutput({ deps, repo, output: args.output })
      : deriveOutputPath({ doc: planning.path, ticket, branch });
  if (!output) {
    throw new Refusal(
      "no planning doc, no ticket id and no usable branch name — pass --output <repo-relative path> for the findings file"
    );
  }
  // The merger's write fence: an output outside it would only fail later, at the merge, after
  // every reviewer has run.
  if (!globMatch({ pattern: FINDINGS_PATTERN, path: output })) {
    throw new Refusal(
      `${output} is not a planning/…-code-review….md path — the merge stage can write only there. Pass an --output under a planning/ folder ending -code-review.md (or a -code-review-<suffix>.md).`
    );
  }
  if (
    existsSync(join(repo, output)) ||
    deps.exec({ command: "git", args: ["cat-file", "-e", `HEAD:${output}`], cwd: repo }).code === 0
  ) {
    throw new Refusal(
      `${output} already exists — a re-review is its own file. Pass --output with a -second-pass or -phase-N- name, or a slice suffix (<id>-<slice>-code-review.md) for a different slice of the same work.`
    );
  }
  const stampHost = mode === "own" && planning.path ? planning.path : "findings-file";

  let calibration: string | null;
  if (args.calibrationRef !== undefined) {
    const ref = args.calibrationRef;
    if (!resolves({ deps, cwd: repo, ref })) {
      throw new Refusal(
        `--calibration-ref '${ref}' does not resolve — fetch it or name another ref`
      );
    }
    const result = deps.exec({
      command: "git",
      args: ["show", `${ref}:.ai/review-calibration.md`],
      cwd: repo,
    });
    if (result.code !== 0) throw new Refusal(`${ref} has no .ai/review-calibration.md`);
    calibration = result.stdout;
  } else {
    const calibrationFile = join(repo, ".ai/review-calibration.md");
    calibration = existsSync(calibrationFile) ? readFileSync(calibrationFile, "utf8") : null;
  }

  let brief: Brief | null = null;
  if (args.brief !== undefined) {
    const file = resolve(deps.cwd, args.brief);
    if (!existsSync(file)) throw new Refusal(`--brief ${args.brief} does not exist`);
    brief = splitBrief(readFileSync(file, "utf8"));
    if (!brief.context && !brief.leads) throw new Refusal(`--brief ${args.brief} is empty`);
  }
  // A teammate PR's earlier passes live only in the review branch's own commit, never at the PR
  // head, so a second pass reading them from `head` would lose every Dropped and Commented outcome.
  const priorRef = mode === "teammate-pr" ? gitInRepo(["rev-parse", "HEAD"]) : head;
  const priorTracked =
    mode === "teammate-pr"
      ? new Set(
          gitInRepo(["ls-tree", "-r", "--name-only", "-z", priorRef]).split("\0").filter(Boolean)
        )
      : tracked;
  const prior = priorPasses({
    deps,
    repo,
    head: priorRef,
    tracked: priorTracked,
    id: workIdentity({ doc: planning.path, ticket, branch }),
    output,
  });

  let pending: Plan["pending"] = null;
  if (mode === "teammate-pr") {
    const repoView = ghJson({
      deps,
      repo,
      args: ["repo", "view", "--json", "owner,name"],
      what: "repo view",
    });
    const owner =
      typeof repoView.owner === "string"
        ? repoView.owner
        : text({ value: objectOrEmpty(repoView.owner).login, what: "owner" });
    const name = text({ value: repoView.name, what: "repo name" });
    const response = ghJson({
      deps,
      repo,
      args: [
        "api",
        "graphql",
        "-f",
        `query=${PENDING_QUERY}`,
        "-f",
        `o=${owner}`,
        "-f",
        `r=${name}`,
        "-F",
        `n=${pr}`,
      ],
      what: "api graphql (pending review)",
    });
    const nodes = objectOrEmpty(
      objectOrEmpty(objectOrEmpty(objectOrEmpty(response.data).repository).pullRequest).reviews
    ).nodes;
    const node = Array.isArray(nodes) && nodes.length ? objectOrEmpty(nodes[0]) : null;
    if (node) {
      const comments = objectOrEmpty(node.comments).nodes;
      pending = {
        id: text({ value: node.id, what: "pending review id" }),
        comments: (Array.isArray(comments) ? comments : []).map((node) => {
          const comment = objectOrEmpty(node);
          return {
            path: typeof comment.path === "string" ? comment.path : "?",
            line: typeof comment.line === "number" ? comment.line : null,
            body: typeof comment.body === "string" ? comment.body : "",
          };
        }),
      };
    }
  }

  const modified = deps
    .exec({ command: "git", args: ["status", "--porcelain", "--untracked-files=no"], cwd: repo })
    .stdout.split("\n")
    .filter(Boolean).length;

  return {
    repo,
    mode,
    pr,
    branch,
    baseRef,
    base,
    head,
    ticket,
    planning,
    output,
    stampHost,
    included,
    excluded,
    prior,
    pending,
    calibration,
    calibrationRef: args.calibrationRef ?? null,
    brief,
    modified,
  };
}

function prune({ runsDir, now }: { runsDir: string; now: Date }): number {
  if (!existsSync(runsDir)) return 0;
  let pruned = 0;
  for (const entry of readdirSync(runsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const stamp = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})-/.exec(entry.name);
    if (!stamp) continue;
    const [year = 0, month = 0, day = 0, hour = 0, minute = 0] = stamp.slice(1).map(Number);
    const startedAt = new Date(year, month - 1, day, hour, minute);
    if (startedAt.getMonth() !== month - 1 || Number.isNaN(startedAt.getTime())) continue;
    if (now.getTime() - startedAt.getTime() > PRUNE_DAYS * 86_400_000) {
      rmSync(join(runsDir, entry.name), { recursive: true, force: true });
      pruned++;
    }
  }
  return pruned;
}

export function prepare({ deps, args }: { deps: Deps; args: PrepareArgs }): void {
  const reviewPlan = plan({ deps, args });
  const now = deps.now();

  const runsDir = join(reviewPlan.repo, RUNS_DIR);
  mkdirSync(runsDir, { recursive: true });
  const ignore = join(runsDir, ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, "*\n");
  const pruned = prune({ runsDir, now });

  const baseId = `${runStamp(now)}-${slugify({ text: reviewPlan.branch })}`;
  let runId = baseId;
  for (let index = 2; existsSync(join(runsDir, runId)); index++) runId = `${baseId}-${index}`;
  const runDir = join(runsDir, runId);
  mkdirSync(join(runDir, "context", "prior"), { recursive: true });

  writeFileSync(join(runDir, "changed-files.txt"), reviewPlan.included.join("\n") + "\n");
  if (reviewPlan.calibration !== null)
    writeFileSync(join(runDir, "context", "calibration.md"), reviewPlan.calibration);
  for (const priorFile of reviewPlan.prior)
    writeFileSync(join(runDir, "context", "prior", priorFile.name), priorFile.content);
  // The leads sit outside context/, which the context agent reads, and reach only the merge.
  if (reviewPlan.brief?.context)
    writeFileSync(join(runDir, "context", "brief.md"), reviewPlan.brief.context);
  if (reviewPlan.brief?.leads) writeFileSync(join(runDir, "leads.md"), reviewPlan.brief.leads);
  if (reviewPlan.pending) {
    const body = [
      "# Pending review",
      "",
      `- review id: ${reviewPlan.pending.id}`,
      "",
      ...reviewPlan.pending.comments.flatMap((comment) => [
        `### ${comment.path}:${comment.line ?? "?"}`,
        "",
        comment.body,
        "",
      ]),
    ];
    writeFileSync(join(runDir, "context", "prior", "pending-review.md"), body.join("\n"));
  }

  const fields: Record<string, string> = {
    repo: reviewPlan.repo,
    "skill-dir": SKILL_DIR,
    mode: reviewPlan.mode,
  };
  if (reviewPlan.pr !== undefined) fields.pr = String(reviewPlan.pr);
  Object.assign(fields, {
    branch: reviewPlan.branch,
    "base-ref": reviewPlan.baseRef,
    base: reviewPlan.base,
    head: reviewPlan.head,
    ticket: reviewPlan.ticket ?? "none",
    "planning-doc": reviewPlan.planning.path ?? "none",
    "planning-doc-source": reviewPlan.planning.source,
    "findings-file": reviewPlan.output,
    "stamp-host": reviewPlan.stampHost,
    calibration: reviewPlan.calibration !== null ? "filed" : "missing",
    ...(reviewPlan.calibrationRef ? { "calibration-ref": reviewPlan.calibrationRef } : {}),
    brief: reviewPlan.brief?.context ? "context/brief.md" : "none",
    leads: reviewPlan.brief?.leads ? String(reviewPlan.brief.leadCount) : "none",
    "changed-files": `${reviewPlan.included.length} (${reviewPlan.excluded.length} excluded)`,
    "prior-passes": String(reviewPlan.prior.length),
  });
  if (reviewPlan.mode === "teammate-pr") {
    fields["pending-review"] = reviewPlan.pending
      ? `${reviewPlan.pending.comments.length} drafts`
      : "none";
  }
  fields.pruned = String(pruned);

  const manifest: Manifest = {
    title: `branch-review run ${runId}`,
    fields,
    excluded: reviewPlan.excluded,
    stages: [`prepare: done ${clockTime(now)} — ${reviewPlan.included.length} files`],
  };
  writeFileSync(join(runDir, "manifest.md"), renderManifest(manifest));

  const relativePath = relative(reviewPlan.repo, runDir);
  deps.out(`run: ${relativePath}`);
  deps.out(
    `${reviewPlan.mode === "own" ? "own" : `teammate PR #${reviewPlan.pr}`} ${reviewPlan.branch} ${shortSha(reviewPlan.base)}..${shortSha(reviewPlan.head)} (base from ${reviewPlan.baseRef}) · ` +
      `${reviewPlan.included.length} files (${reviewPlan.excluded.length} excluded) · planning-doc: ${reviewPlan.planning.source} · ` +
      `findings: ${reviewPlan.output} · calibration: ${fields.calibration}${reviewPlan.calibrationRef ? ` (from ${reviewPlan.calibrationRef})` : ""} · ` +
      `brief: ${reviewPlan.brief?.context ? "yes" : "none"} · leads: ${fields.leads} · prior-passes: ${reviewPlan.prior.length} · pruned: ${pruned}`
  );
  if (reviewPlan.mode === "own" && reviewPlan.modified > 0) {
    deps.out(
      `note: ${reviewPlan.modified} modified tracked file(s) in the working tree are not in this review (committed state only)`
    );
  }
}
