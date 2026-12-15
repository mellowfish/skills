import fs from "node:fs";
import path from "node:path";
import { type Brief, splitBrief } from "./brief.ts";
import { isExcluded } from "./exclusions.ts";
import { FINDINGS_PATTERN, RUNS_DIR, globMatch, resolveFile } from "./fence.ts";
import { type Manifest, renderManifest } from "./manifest.ts";
import { deriveOutputPath, findPlanningDoc, isFindingsFileFor, workIdentity } from "./planning.ts";
import { type Deps, Refusal, git, resolves } from "./types.ts";
import { basename, hhmm, runStamp, shortSha, slugify, ticketFromBranch } from "./util.ts";

export const PRUNE_DAYS = 90;
// The skill folder, so agents can read SKILL.md's shared doctrine without a hardcoded path.
export const SKILL_DIR = path.resolve(import.meta.dirname, "../..");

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

/** `v` as an object, or an empty one: gh's JSON is read field by field, each one checked. */
function obj(v: unknown): Json {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {};
}

function text(v: unknown, what: string): string {
  if (typeof v !== "string" || !v) throw new Refusal(`gh returned no ${what}`);
  return v;
}

function ghJson(deps: Deps, repo: string, args: string[], what: string): Json {
  const r = deps.exec("gh", args, { cwd: repo });
  if (r.code !== 0) throw new Refusal(`gh ${what} failed: ${r.stderr.trim() || `exit ${r.code}`}`);
  try {
    return obj(JSON.parse(r.stdout));
  } catch {
    throw new Refusal(`gh ${what} returned something that is not JSON`);
  }
}

const PENDING_QUERY =
  "query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){id reviews(states:PENDING,first:1){nodes{id author{login} comments(first:100){nodes{path line body}}}}}}}";

function priorPasses(
  deps: Deps,
  repo: string,
  head: string,
  tracked: Set<string>,
  id: string | null,
  output: string
): PriorFile[] {
  // With no identity the person named the output; its stem is the best guess at one.
  const key = id ?? basename(output).replace(/-code-review.*$|\.md$/, "");
  const wanted = (p: string) => p !== output && isFindingsFileFor(basename(p), key);

  const found: { path: string; content: string; suffix: string }[] = [];
  for (const p of [...tracked].filter(wanted).sort()) {
    const r = deps.exec("git", ["show", `${head}:${p}`], { cwd: repo });
    if (r.code !== 0) continue;
    const blob = git(deps, repo, ["rev-parse", "--short", `${head}:${p}`]);
    found.push({ path: p, content: r.stdout, suffix: blob });
  }

  const log = deps.exec(
    "git",
    [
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
    { cwd: repo }
  );
  const seen = new Set<string>();
  let sha = "";
  for (const line of log.code === 0 ? log.stdout.split("\n") : []) {
    if (/^[0-9a-f]{40}$/.test(line)) {
      sha = line;
    } else if (line && sha) {
      if (seen.has(line) || tracked.has(line) || !wanted(line)) continue;
      seen.add(line);
      const r = deps.exec("git", ["show", `${sha}^:${line}`], { cwd: repo });
      if (r.code === 0) found.push({ path: line, content: r.stdout, suffix: shortSha(sha) });
    }
  }

  const counts = new Map<string, number>();
  for (const f of found) counts.set(basename(f.path), (counts.get(basename(f.path)) ?? 0) + 1);
  const used = new Set<string>();
  return found.map((f) => {
    let name = basename(f.path);
    if ((counts.get(name) ?? 0) > 1) name = `${name}.${f.suffix}`;
    while (used.has(name)) name += "_";
    used.add(name);
    return { name, content: f.content };
  });
}

/**
 * `--output` as a repo-relative path. An absolute path inside the repo is converted, with a
 * warning; one outside it, or any `.` or `..` segment, is refused, since the findings file would
 * otherwise land at a path spelling out where the repo sits, or fail only at the merge.
 */
function repoRelativeOutput(deps: Deps, repo: string, output: string): string {
  let rel = output;
  if (path.isAbsolute(output)) {
    rel = path.relative(repo, resolveFile(output));
    if (rel === ".." || rel.startsWith("../") || path.isAbsolute(rel)) {
      throw new Refusal(`--output ${output} is outside the repo — pass a repo-relative path`);
    }
    deps.err(`warning: --output ${output} is absolute — using ${rel}; pass a repo-relative path`);
  }
  if (rel.split("/").some((seg) => seg === "." || seg === "..")) {
    throw new Refusal(`--output ${output} has a . or .. segment — pass a plain repo-relative path`);
  }
  return rel;
}

function plan(deps: Deps, args: PrepareArgs): Plan {
  const top = deps.exec("git", ["rev-parse", "--show-toplevel"], { cwd: deps.cwd });
  if (top.code !== 0) throw new Refusal("not inside a git repository");
  const repo = fs.realpathSync(top.stdout.trim());
  const g = (a: string[]) => git(deps, repo, a);

  const current = deps.exec("git", ["symbolic-ref", "--short", "-q", "HEAD"], { cwd: repo });
  const currentBranch = current.code === 0 ? current.stdout.trim() : "";

  let mode: Plan["mode"] = "own";
  let branch: string;
  let head: string;
  let baseRef: string;
  let pr: number | undefined;

  if (args.pr !== undefined) {
    mode = "teammate-pr";
    pr = args.pr;
    const view = ghJson(
      deps,
      repo,
      ["pr", "view", String(pr), "--json", "headRefName,headRefOid,baseRefName"],
      `pr view ${pr}`
    );
    const headRef = text(view.headRefName, "headRefName");
    if (currentBranch !== `${headRef}-review`) {
      throw new Refusal(
        `teammate PR #${pr}: the current branch is ${currentBranch ? `'${currentBranch}'` : "detached"}, not '${headRef}-review'. ` +
          `Never review onto their branch — create the local review branch first (TEAMMATE-PR.md, step 1).`
      );
    }
    const push = deps.exec("git", ["config", `branch.${currentBranch}.pushRemote`], { cwd: repo });
    if (push.stdout.trim() !== "no-push") {
      deps.err(
        `warning: branch.${currentBranch}.pushRemote is not 'no-push' — a stray git push would reach their remote. ` +
          `Set it: git config branch.${currentBranch}.pushRemote no-push`
      );
    }
    head = text(view.headRefOid, "headRefOid");
    if (deps.exec("git", ["cat-file", "-e", `${head}^{commit}`], { cwd: repo }).code !== 0) {
      throw new Refusal(
        `PR head ${head} is not in this clone — run: git fetch origin pull/${pr}/head`
      );
    }
    branch = headRef;
    const baseName = text(view.baseRefName, "baseRefName");
    // The PR's base is the remote's branch: a local copy is whatever the user last pulled, and a
    // stale one moves the merge-base back and sweeps main's later commits into the review.
    // Best-effort refresh, like fetch's per-checkout fetch; offline, the existing ref stands.
    deps.exec("git", ["fetch", "--quiet", "origin", baseName], { cwd: repo });
    baseRef =
      args.base ?? (resolves(deps, repo, `origin/${baseName}`) ? `origin/${baseName}` : baseName);
  } else {
    if (!currentBranch) throw new Refusal("HEAD is detached — check out the branch to review");
    branch = currentBranch;
    head = g(["rev-parse", "HEAD"]);
    // Same reasoning as teammate mode: a stale local default branch moves the merge-base back and
    // sweeps already-merged work into the review, which once doubled a review's file count.
    const originHead = deps.exec(
      "git",
      ["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"],
      {
        cwd: repo,
      }
    );
    const defaultName =
      originHead.code === 0 && originHead.stdout.trim()
        ? originHead.stdout.trim().replace(/^origin\//, "")
        : "main";
    deps.exec("git", ["fetch", "--quiet", "origin", defaultName], { cwd: repo });
    baseRef =
      args.base ??
      (resolves(deps, repo, `origin/${defaultName}`) ? `origin/${defaultName}` : defaultName);
  }
  if (!resolves(deps, repo, baseRef)) {
    throw new Refusal(`base ref '${baseRef}' does not resolve — pass --base <ref>`);
  }
  if (mode === "own") {
    // A branch behind its base would be reviewed against a base that is no longer current, and the
    // stamp would record it. Rebasing is a history rewrite, so it is the orchestrator's call, not ours.
    const behind = Number(g(["rev-list", "--count", `${head}..${baseRef}`]));
    if (behind > 0) {
      throw new Refusal(
        `${branch} is ${behind} commit(s) behind ${baseRef} — rebase onto it first (git rebase ${baseRef}), then re-run prepare`
      );
    }
  }
  const base = g(["merge-base", baseRef, head]);
  if (base === head) throw new Refusal(`no commits ahead of ${baseRef} — nothing to review`);

  const ticket = ticketFromBranch(branch);
  const changed = g(["diff", "--name-only", "--no-renames", base, head])
    .split("\n")
    .filter(Boolean);
  const included = changed.filter((p) => !isExcluded(p));
  const excluded = changed.filter(isExcluded);
  if (included.length === 0) {
    throw new Refusal(
      `nothing to review: all ${changed.length} changed file(s) are excluded (lockfiles, build output, generated)`
    );
  }

  const tracked = new Set(
    g(["ls-tree", "-r", "--name-only", "-z", head]).split("\0").filter(Boolean)
  );
  const planning = findPlanningDoc({ tracked, ticket, branch });

  // A phased plan's review is named for its phase, which only the orchestrator knows; the derived
  // name would read as a review of the whole plan.
  if (
    !args.output &&
    planning.path &&
    /^## Phases\b/m.test(g(["show", `${head}:${planning.path}`]))
  ) {
    const derived = deriveOutputPath(planning.path, ticket, branch) ?? "";
    throw new Refusal(
      `${planning.path} is a phased plan — pass --output ${derived.replace(/-code-review\.md$/, "-phase-N-code-review.md")} for the phase under review, or --output ${derived} to review the plan whole`
    );
  }
  const output =
    args.output !== undefined
      ? repoRelativeOutput(deps, repo, args.output)
      : deriveOutputPath(planning.path, ticket, branch);
  if (!output) {
    throw new Refusal(
      "no planning doc, no ticket id and no usable branch name — pass --output <repo-relative path> for the findings file"
    );
  }
  // The merger's write fence: an output outside it would only fail later, at the merge, after
  // every reviewer has run.
  if (!globMatch(FINDINGS_PATTERN, output)) {
    throw new Refusal(
      `${output} is not a planning/…-code-review….md path — the merge stage can write only there. Pass an --output under a planning/ folder ending -code-review.md (or a -code-review-<suffix>.md).`
    );
  }
  if (
    fs.existsSync(path.join(repo, output)) ||
    deps.exec("git", ["cat-file", "-e", `HEAD:${output}`], { cwd: repo }).code === 0
  ) {
    throw new Refusal(
      `${output} already exists — a re-review is its own file. Pass --output with a -second-pass or -phase-N- name, or a slice suffix (<id>-<slice>-code-review.md) for a different slice of the same work.`
    );
  }
  const stampHost = mode === "own" && planning.path ? planning.path : "findings-file";

  let calibration: string | null;
  if (args.calibrationRef !== undefined) {
    const ref = args.calibrationRef;
    if (!resolves(deps, repo, ref)) {
      throw new Refusal(
        `--calibration-ref '${ref}' does not resolve — fetch it or name another ref`
      );
    }
    const r = deps.exec("git", ["show", `${ref}:.ai/review-calibration.md`], { cwd: repo });
    if (r.code !== 0) throw new Refusal(`${ref} has no .ai/review-calibration.md`);
    calibration = r.stdout;
  } else {
    const calFile = path.join(repo, ".ai/review-calibration.md");
    calibration = fs.existsSync(calFile) ? fs.readFileSync(calFile, "utf8") : null;
  }

  let brief: Brief | null = null;
  if (args.brief !== undefined) {
    const file = path.resolve(deps.cwd, args.brief);
    if (!fs.existsSync(file)) throw new Refusal(`--brief ${args.brief} does not exist`);
    brief = splitBrief(fs.readFileSync(file, "utf8"));
    if (!brief.context && !brief.leads) throw new Refusal(`--brief ${args.brief} is empty`);
  }
  // A teammate PR's earlier passes live only in the review branch's own commit, never at the PR
  // head, so a second pass reading them from `head` would lose every Dropped and Commented outcome.
  const priorRef = mode === "teammate-pr" ? g(["rev-parse", "HEAD"]) : head;
  const priorTracked =
    mode === "teammate-pr"
      ? new Set(g(["ls-tree", "-r", "--name-only", "-z", priorRef]).split("\0").filter(Boolean))
      : tracked;
  const prior = priorPasses(
    deps,
    repo,
    priorRef,
    priorTracked,
    workIdentity(planning.path, ticket, branch),
    output
  );

  let pending: Plan["pending"] = null;
  if (mode === "teammate-pr") {
    const rv = ghJson(deps, repo, ["repo", "view", "--json", "owner,name"], "repo view");
    const owner = typeof rv.owner === "string" ? rv.owner : text(obj(rv.owner).login, "owner");
    const name = text(rv.name, "repo name");
    const q = ghJson(
      deps,
      repo,
      [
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
      "api graphql (pending review)"
    );
    const nodes = obj(obj(obj(obj(q.data).repository).pullRequest).reviews).nodes;
    const node = Array.isArray(nodes) && nodes.length ? obj(nodes[0]) : null;
    if (node) {
      const comments = obj(node.comments).nodes;
      pending = {
        id: text(node.id, "pending review id"),
        comments: (Array.isArray(comments) ? comments : []).map((c) => {
          const o = obj(c);
          return {
            path: typeof o.path === "string" ? o.path : "?",
            line: typeof o.line === "number" ? o.line : null,
            body: typeof o.body === "string" ? o.body : "",
          };
        }),
      };
    }
  }

  const modified = deps
    .exec("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: repo })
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

function prune(runsDir: string, now: Date): number {
  if (!fs.existsSync(runsDir)) return 0;
  let n = 0;
  for (const e of fs.readdirSync(runsDir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})-/.exec(e.name);
    if (!m) continue;
    const [y = 0, mo = 0, d = 0, h = 0, mi = 0] = m.slice(1).map(Number);
    const ts = new Date(y, mo - 1, d, h, mi);
    if (ts.getMonth() !== mo - 1 || Number.isNaN(ts.getTime())) continue;
    if (now.getTime() - ts.getTime() > PRUNE_DAYS * 86_400_000) {
      fs.rmSync(path.join(runsDir, e.name), { recursive: true, force: true });
      n++;
    }
  }
  return n;
}

export function prepare(deps: Deps, args: PrepareArgs): void {
  const p = plan(deps, args);
  const now = deps.now();

  const runsDir = path.join(p.repo, RUNS_DIR);
  fs.mkdirSync(runsDir, { recursive: true });
  const ignore = path.join(runsDir, ".gitignore");
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, "*\n");
  const pruned = prune(runsDir, now);

  const baseId = `${runStamp(now)}-${slugify(p.branch)}`;
  let runId = baseId;
  for (let i = 2; fs.existsSync(path.join(runsDir, runId)); i++) runId = `${baseId}-${i}`;
  const runDir = path.join(runsDir, runId);
  fs.mkdirSync(path.join(runDir, "context", "prior"), { recursive: true });

  fs.writeFileSync(path.join(runDir, "changed-files.txt"), p.included.join("\n") + "\n");
  if (p.calibration !== null)
    fs.writeFileSync(path.join(runDir, "context", "calibration.md"), p.calibration);
  for (const f of p.prior)
    fs.writeFileSync(path.join(runDir, "context", "prior", f.name), f.content);
  // The leads sit outside context/, which the context agent reads, and reach only the merge.
  if (p.brief?.context) fs.writeFileSync(path.join(runDir, "context", "brief.md"), p.brief.context);
  if (p.brief?.leads) fs.writeFileSync(path.join(runDir, "leads.md"), p.brief.leads);
  if (p.pending) {
    const body = [
      "# Pending review",
      "",
      `- review id: ${p.pending.id}`,
      "",
      ...p.pending.comments.flatMap((c) => [`### ${c.path}:${c.line ?? "?"}`, "", c.body, ""]),
    ];
    fs.writeFileSync(path.join(runDir, "context", "prior", "pending-review.md"), body.join("\n"));
  }

  const fields: Record<string, string> = {
    repo: p.repo,
    "skill-dir": SKILL_DIR,
    mode: p.mode,
  };
  if (p.pr !== undefined) fields.pr = String(p.pr);
  Object.assign(fields, {
    branch: p.branch,
    "base-ref": p.baseRef,
    base: p.base,
    head: p.head,
    ticket: p.ticket ?? "none",
    "planning-doc": p.planning.path ?? "none",
    "planning-doc-source": p.planning.source,
    "findings-file": p.output,
    "stamp-host": p.stampHost,
    calibration: p.calibration !== null ? "filed" : "missing",
    ...(p.calibrationRef ? { "calibration-ref": p.calibrationRef } : {}),
    brief: p.brief?.context ? "context/brief.md" : "none",
    leads: p.brief?.leads ? String(p.brief.leadCount) : "none",
    "changed-files": `${p.included.length} (${p.excluded.length} excluded)`,
    "prior-passes": String(p.prior.length),
  });
  if (p.mode === "teammate-pr") {
    fields["pending-review"] = p.pending ? `${p.pending.comments.length} drafts` : "none";
  }
  fields.pruned = String(pruned);

  const manifest: Manifest = {
    title: `branch-review run ${runId}`,
    fields,
    excluded: p.excluded,
    stages: [`prepare: done ${hhmm(now)} — ${p.included.length} files`],
  };
  fs.writeFileSync(path.join(runDir, "manifest.md"), renderManifest(manifest));

  const rel = path.relative(p.repo, runDir);
  deps.out(`run: ${rel}`);
  deps.out(
    `${p.mode === "own" ? "own" : `teammate PR #${p.pr}`} ${p.branch} ${shortSha(p.base)}..${shortSha(p.head)} (base from ${p.baseRef}) · ` +
      `${p.included.length} files (${p.excluded.length} excluded) · planning-doc: ${p.planning.source} · ` +
      `findings: ${p.output} · calibration: ${fields.calibration}${p.calibrationRef ? ` (from ${p.calibrationRef})` : ""} · ` +
      `brief: ${p.brief?.context ? "yes" : "none"} · leads: ${fields.leads} · prior-passes: ${p.prior.length} · pruned: ${pruned}`
  );
  if (p.mode === "own" && p.modified > 0) {
    deps.out(
      `note: ${p.modified} modified tracked file(s) in the working tree are not in this review (committed state only)`
    );
  }
}
