import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ARMED, FENCED, PROBE, RUNS_DIR, globMatch } from "../lib/fence.ts";
import { initRepo, tmp } from "./helpers.ts";

const HOOK = path.resolve(import.meta.dirname, "../write-fence.ts");

function hook(input: unknown, raw?: string) {
  const r = spawnSync(process.execPath, [HOOK], {
    input: raw ?? JSON.stringify(input),
    encoding: "utf8",
  });
  return { code: r.status, stderr: r.stderr, stdout: r.stdout };
}

describe("globMatch", () => {
  it("keeps * inside one segment, and lets **/ stand for any number of whole segments", () => {
    const yes = (p: string, s: string) => expect(globMatch(p, s), `${p} ~ ${s}`).toBe(true);
    const no = (p: string, s: string) => expect(globMatch(p, s), `${p} !~ ${s}`).toBe(false);
    yes("**/planning/**/*-code-review*.md", "planning/x-code-review.md");
    yes("**/planning/**/*-code-review*.md", "planning/x/reviews/x-code-review.md");
    yes("**/planning/**/*-code-review*.md", "docs/planning/x-code-review-2.md");
    no("**/planning/**/*-code-review*.md", "planning/x-code-review.txt");
    no("**/planning/**/*-code-review*.md", "planning/improve-code-review/README.md");
    no("**/planning/**/*-code-review*.md", "replanning/x-code-review.md");
    no("**/planning/**/*-code-review*.md", ".planning/x-code-review.md");
    no(".ai/review-calibration.md", "xai/review-calibration.md");
    yes(".branch-review/*/**", ".branch-review/run/raw/a.txt");
    no(".branch-review/*/**", ".branch-review/.gitignore");
  });
});

describe("write-fence.ts", () => {
  const repo = initRepo();
  const run = `${repo}/${RUNS_DIR}/20261113-1432-x`;
  const as = (agent_type: string | undefined, file_path: unknown, cwd: string = repo) =>
    hook({ agent_type, tool_input: { file_path }, cwd });

  it("lets the main session and agents it doesn't fence through, without spawning git", () => {
    for (const agent of [undefined, "code-reviewer", "other:code-reviewer", "review:unlisted"]) {
      // A cwd outside any repo would deny a fenced agent; it must not matter here.
      expect(as(agent, "/etc/hosts", "/"), String(agent)).toMatchObject({ code: 0, stderr: "" });
    }
  });

  it("allows each agent its own paths, silently", () => {
    const cases: [string, string][] = [
      ["code-reviewer", `${run}/raw/api.txt`],
      ["finding-sweeper", `${run}/sweep/1.md`],
      ["review-context", `${run}/areas.md`],
      ["review-context", `${repo}/.ai/review-calibration.md`],
      ["review-merger", `${repo}/planning/ABC-1/reviews/ABC-1-code-review.md`],
      ["review-merger", `${repo}/planning/ABC-1-code-review.md`],
      ["review-merger", `${repo}/docs/planning/x-code-review-second-pass.md`],
    ];
    for (const [agent, p] of cases) {
      expect(as(`review:${agent}`, p), `${agent} ${p}`).toMatchObject({
        code: 0,
        stderr: "",
        stdout: "",
      });
    }
  });

  it("denies everything else, naming the agent's allowed list", () => {
    const cases: [string, string][] = [
      ["code-reviewer", `${repo}/src/a.ts`],
      ["code-reviewer", `${repo}/.ai/review-calibration.md`],
      ["finding-sweeper", `${repo}/planning/x-code-review.md`],
      ["review-merger", `${repo}/planning/README.md`],
      ["review-merger", `${repo}/planning/improve-code-review/README.md`],
      ["review-merger", `${repo}/replanning/x-code-review.md`],
      ["code-reviewer", `${repo}/${RUNS_DIR}/.gitignore`],
      ["review-context", `${repo}/.ai/project.md`],
      ["review-context", "/etc/passwd"],
      ["review-context", `${tmp()}/.ai/review-calibration.md`],
    ];
    for (const [agent, p] of cases) {
      const r = as(`review:${agent}`, p);
      expect(r.code, `${agent} ${p}`).toBe(2);
      expect(r.stderr).toContain(`write fence: ${p} is outside ${FENCED[agent]!.join(", ")}`);
    }
  });

  it("works from a subdirectory cwd, and fails closed inside .git", () => {
    fs.mkdirSync(`${repo}/.ai`, { recursive: true });
    expect(
      as("review:review-context", `${repo}/.ai/review-calibration.md`, `${repo}/.ai`).code
    ).toBe(0);
    expect(
      as("review:review-context", `${repo}/.ai/review-calibration.md`, `${repo}/.git`).code
    ).toBe(2);
  });

  it("rejects relative paths and dot segments", () => {
    expect(as("review:code-reviewer", `${RUNS_DIR}/x.md`).stderr).toMatch(/not an absolute path/);
    expect(as("review:code-reviewer", `${repo}/${RUNS_DIR}/../src/a.ts`).stderr).toMatch(
      /\. or \.\. segment/
    );
    expect(as("review:code-reviewer", `${repo}/${RUNS_DIR}/./x.md`).code).toBe(2);
  });

  it("matches a path written through a symlinked root (/tmp vs /private/tmp)", () => {
    const logical = fs.mkdtempSync("/tmp/fence-");
    spawnSync("git", ["-C", logical, "init", "-q"]);
    expect(as("review:code-reviewer", `${logical}/${RUNS_DIR}/r/raw/a.txt`, logical)).toMatchObject(
      { code: 0, stderr: "" }
    );
    expect(as("review:code-reviewer", `${logical}/src/a.ts`, logical).code).toBe(2);
    fs.rmSync(logical, { recursive: true, force: true });
  });

  it("denies a write through a symlink that leaves the allowlist", () => {
    const outside = tmp();
    fs.mkdirSync(`${repo}/${RUNS_DIR}`, { recursive: true });
    fs.symlinkSync(outside, `${repo}/${RUNS_DIR}/escape`);
    expect(as("review:code-reviewer", `${repo}/${RUNS_DIR}/escape/x.md`).code).toBe(2);
    fs.writeFileSync(`${outside}/target.md`, "");
    fs.symlinkSync(`${outside}/target.md`, `${repo}/${RUNS_DIR}/link.md`);
    expect(as("review:code-reviewer", `${repo}/${RUNS_DIR}/link.md`).stderr).toMatch(
      /is a symlink/
    );
  });

  it("fails closed on input it cannot judge", () => {
    expect(hook(null, "not json")).toMatchObject({ code: 2 });
    expect(hook(null, "not json").stderr).toMatch(/not parsable JSON/);
    expect(hook(null, "42").code).toBe(2);
    expect(hook({ agent_type: "review:code-reviewer", cwd: repo }).stderr).toMatch(
      /no tool_input\.file_path/
    );
    expect(
      hook({ agent_type: "review:code-reviewer", tool_input: { file_path: `${run}/x` } }).stderr
    ).toMatch(/no cwd/);
    expect(as("review:code-reviewer", `${run}/x`, tmp()).stderr).toMatch(
      /not inside a git repository/
    );
  });

  describe("the probe", () => {
    function freshRun() {
      const dir = `${repo}/${RUNS_DIR}/run-${Math.random().toString(36).slice(2)}`;
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(`${dir}/manifest.md`, "# branch-review run\n");
      return dir;
    }

    it("arms a run when the main session writes its probe", () => {
      const dir = freshRun();
      expect(as(undefined, `${dir}/${PROBE}`)).toMatchObject({ code: 0, stderr: "" });
      expect(fs.readFileSync(`${dir}/${ARMED}`, "utf8")).toMatch(/^armed /);
    });

    it("arms nothing outside a run directory, or for a fenced agent", () => {
      const notRun = `${repo}/${RUNS_DIR}/not-a-run`;
      fs.mkdirSync(notRun, { recursive: true });
      expect(as(undefined, `${notRun}/${PROBE}`).code).toBe(0);
      expect(fs.existsSync(`${notRun}/${ARMED}`)).toBe(false);

      const dir = freshRun();
      expect(as("review:code-reviewer", `${dir}/${PROBE}`).code).toBe(0);
      expect(fs.existsSync(`${dir}/${ARMED}`)).toBe(false);
    });

    it("refuses the marker to every caller, so only the hook writes it", () => {
      const dir = freshRun();
      for (const agent of [undefined, "review:code-reviewer", "other:agent"]) {
        const r = as(agent, `${dir}/${ARMED}`);
        expect(r.code, String(agent)).toBe(2);
        expect(r.stderr).toMatch(/written only by the fence itself/);
      }
    });
  });
});
