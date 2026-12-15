import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveRun } from "./manifest.ts";
import { factsName, parseRequests } from "./requests.ts";
import { type Deps, Refusal } from "./types.ts";
import { fenced } from "./util.ts";

export const ITEM_LINE_CAP = 400;

function cap(text: string): string {
  const lines = text.replace(/\n$/, "").split("\n");
  if (lines.length <= ITEM_LINE_CAP) return text;
  return (
    lines.slice(0, ITEM_LINE_CAP).join("\n") +
    `\n[truncated: ${lines.length - ITEM_LINE_CAP} more lines beyond the ${ITEM_LINE_CAP}-line cap]\n`
  );
}

function expandHome(p: string): string {
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function fetchCrossRepo(deps: Deps, runArg: string | undefined): number {
  const run = resolveRun(deps.cwd, runArg);
  const reqFile = path.join(run, "context", "cross-repo-requests.md");
  if (!fs.existsSync(reqFile))
    throw new Refusal(`${reqFile} is missing — the context stage writes it`);
  const requests = parseRequests(fs.readFileSync(reqFile, "utf8"));
  if (requests.length === 0) {
    deps.out("nothing to fetch: cross-repo-requests.md has no repo sections");
    return 0;
  }
  const outDir = path.join(run, "context", "cross-repo");
  fs.mkdirSync(outDir, { recursive: true });

  const written: string[] = [];
  let failed = 0;
  for (const r of requests) {
    const fail = (why: string) => {
      failed++;
      deps.err(`fetch: ${r.repo}: ${why}`);
    };
    const name = factsName(r.repo);
    if (!name) {
      fail("its last path segment is not a safe file name");
      continue;
    }
    if (requests.filter((o) => factsName(o.repo) === name).length > 1) {
      fail(`more than one section names a repo ending '${name}' — give each a distinct name`);
      continue;
    }
    if (!r.checkout || !r.ref) {
      fail("section needs both `checkout:` and `ref:`");
      continue;
    }
    for (const e of r.errors) deps.err(`fetch: ${r.repo}: ${e}`);
    const checkout = expandHome(r.checkout);
    const inRepo = deps.exec("git", ["-C", checkout, "rev-parse", "--git-dir"]);
    if (inRepo.code !== 0) {
      fail(`${checkout} is not a git repository`);
      continue;
    }
    const fetchRes = deps.exec("git", ["-C", checkout, "fetch", "--quiet", "origin"]);
    const fetchNote =
      fetchRes.code === 0
        ? "ok"
        : `failed — ${fetchRes.stderr.trim().split("\n")[0] || `exit ${fetchRes.code}`} (read from the local copy of the ref)`;
    const sha = deps.exec("git", ["-C", checkout, "rev-parse", "--verify", `${r.ref}^{commit}`]);
    if (sha.code !== 0) {
      fail(
        `ref '${r.ref}' does not resolve in ${checkout}${fetchRes.code !== 0 ? " (and git fetch failed)" : ""}`
      );
      continue;
    }

    const md: string[] = [
      `# Cross-repo facts — ${r.repo}`,
      "",
      `- repo: ${r.repo}`,
      `- checkout: ${checkout}`,
      `- ref: ${r.ref}`,
      `- resolved: ${sha.stdout.trim()}`,
      `- why: ${r.why ?? "(none given)"}`,
      `- fetch: ${fetchNote}`,
      "",
    ];
    for (const e of r.errors) md.push(`> request error: ${e}`, "");
    for (const p of r.show) {
      md.push(`### show ${p}`, "");
      const s = deps.exec("git", ["-C", checkout, "show", `${r.ref}:${p}`]);
      md.push(
        s.code === 0 ? fenced(cap(s.stdout)) : `error: ${s.stderr.trim() || `exit ${s.code}`}`,
        ""
      );
    }
    for (const g of r.grep) {
      md.push(`### grep ${g.pattern}${g.paths.length ? ` -- ${g.paths.join(" ")}` : ""}`, "");
      const args = [
        "-C",
        checkout,
        "--literal-pathspecs",
        "grep",
        "--no-color",
        "-n",
        // Extended, so the alternation every request reaches for (`a|b`) is not a literal `|`.
        "-E",
        "-e",
        g.pattern,
        r.ref,
      ];
      if (g.paths.length) args.push("--", ...g.paths);
      const s = deps.exec("git", args);
      if (s.code === 1) md.push("no matches", "");
      else if (s.code !== 0) md.push(`error: ${s.stderr.trim() || `exit ${s.code}`}`, "");
      else {
        const prefix = `${r.ref}:`;
        const body = s.stdout
          .split("\n")
          .map((l) => (l.startsWith(prefix) ? l.slice(prefix.length) : l))
          .join("\n");
        md.push(fenced(cap(body)), "");
      }
    }
    fs.writeFileSync(path.join(outDir, `${name}.md`), md.join("\n"));
    written.push(name);
  }
  deps.out(`fetched ${written.length}/${requests.length} repo(s): ${written.join(", ") || "none"}`);
  return failed > 0 ? 1 : 0;
}
