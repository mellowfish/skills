import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ARMED, FENCED, PROBE, RUNS_DIR, globMatch } from "../run/fence.ts";
import { initRepo, makeTempDir } from "./helpers.ts";

const HOOK = resolve(import.meta.dirname, "../writeFence.ts");

function hook({ input, raw }: { input: unknown; raw?: string }) {
  const result = spawnSync(process.execPath, [HOOK], {
    input: raw ?? JSON.stringify(input),
    encoding: "utf8",
  });
  return { code: result.status, stderr: result.stderr, stdout: result.stdout };
}

describe("globMatch", () => {
  it("keeps * inside one segment, and lets **/ stand for any number of whole segments", () => {
    const yes = ({ pattern, path }: { pattern: string; path: string }) =>
      expect(globMatch({ pattern, path }), `${pattern} ~ ${path}`).toBe(true);
    const no = ({ pattern, path }: { pattern: string; path: string }) =>
      expect(globMatch({ pattern, path }), `${pattern} !~ ${path}`).toBe(false);
    yes({ pattern: "**/planning/**/*-code-review*.md", path: "planning/x-code-review.md" });
    yes({
      pattern: "**/planning/**/*-code-review*.md",
      path: "planning/x/reviews/x-code-review.md",
    });
    yes({ pattern: "**/planning/**/*-code-review*.md", path: "docs/planning/x-code-review-2.md" });
    no({ pattern: "**/planning/**/*-code-review*.md", path: "planning/x-code-review.txt" });
    no({
      pattern: "**/planning/**/*-code-review*.md",
      path: "planning/improve-code-review/README.md",
    });
    no({ pattern: "**/planning/**/*-code-review*.md", path: "replanning/x-code-review.md" });
    no({ pattern: "**/planning/**/*-code-review*.md", path: ".planning/x-code-review.md" });
    no({ pattern: ".ai/review-calibration.md", path: "xai/review-calibration.md" });
    yes({ pattern: ".branch-review/*/**", path: ".branch-review/run/raw/a.txt" });
    no({ pattern: ".branch-review/*/**", path: ".branch-review/.gitignore" });
  });
});

describe("writeFence.ts", () => {
  const repo = initRepo();
  const run = `${repo}/${RUNS_DIR}/20261113-1432-x`;
  const as = ({
    agent_type,
    file_path,
    cwd = repo,
  }: {
    agent_type: string | undefined;
    file_path: unknown;
    cwd?: string;
  }) => hook({ input: { agent_type, tool_input: { file_path }, cwd } });

  it("lets the main session and agents it doesn't fence through, without spawning git", () => {
    for (const agent of [undefined, "code-reviewer", "other:code-reviewer", "review:unlisted"]) {
      // A cwd outside any repo would deny a fenced agent; it must not matter here.
      expect(
        as({ agent_type: agent, file_path: "/etc/hosts", cwd: "/" }),
        String(agent)
      ).toMatchObject({ code: 0, stderr: "" });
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
    for (const [agent, path] of cases) {
      expect(
        as({ agent_type: `review:${agent}`, file_path: path }),
        `${agent} ${path}`
      ).toMatchObject({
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
      ["review-context", `${makeTempDir()}/.ai/review-calibration.md`],
    ];
    for (const [agent, path] of cases) {
      const result = as({ agent_type: `review:${agent}`, file_path: path });
      expect(result.code, `${agent} ${path}`).toBe(2);
      expect(result.stderr).toContain(
        `write fence: ${path} is outside ${FENCED[agent]!.join(", ")}`
      );
    }
  });

  it("works from a subdirectory cwd, and fails closed inside .git", () => {
    mkdirSync(`${repo}/.ai`, { recursive: true });
    expect(
      as({
        agent_type: "review:review-context",
        file_path: `${repo}/.ai/review-calibration.md`,
        cwd: `${repo}/.ai`,
      }).code
    ).toBe(0);
    expect(
      as({
        agent_type: "review:review-context",
        file_path: `${repo}/.ai/review-calibration.md`,
        cwd: `${repo}/.git`,
      }).code
    ).toBe(2);
  });

  it("rejects relative paths and dot segments", () => {
    expect(
      as({ agent_type: "review:code-reviewer", file_path: `${RUNS_DIR}/x.md` }).stderr
    ).toMatch(/not an absolute path/);
    expect(
      as({ agent_type: "review:code-reviewer", file_path: `${repo}/${RUNS_DIR}/../src/a.ts` })
        .stderr
    ).toMatch(/\. or \.\. segment/);
    expect(
      as({ agent_type: "review:code-reviewer", file_path: `${repo}/${RUNS_DIR}/./x.md` }).code
    ).toBe(2);
  });

  it("matches a path written through a symlinked root (/tmp vs /private/tmp)", () => {
    const logical = mkdtempSync("/tmp/fence-");
    spawnSync("git", ["-C", logical, "init", "-q"]);
    expect(
      as({
        agent_type: "review:code-reviewer",
        file_path: `${logical}/${RUNS_DIR}/r/raw/a.txt`,
        cwd: logical,
      })
    ).toMatchObject({ code: 0, stderr: "" });
    expect(
      as({ agent_type: "review:code-reviewer", file_path: `${logical}/src/a.ts`, cwd: logical })
        .code
    ).toBe(2);
    rmSync(logical, { recursive: true, force: true });
  });

  it("denies a write through a symlink that leaves the allowlist", () => {
    const outside = makeTempDir();
    mkdirSync(`${repo}/${RUNS_DIR}`, { recursive: true });
    symlinkSync(outside, `${repo}/${RUNS_DIR}/escape`);
    expect(
      as({ agent_type: "review:code-reviewer", file_path: `${repo}/${RUNS_DIR}/escape/x.md` }).code
    ).toBe(2);
    writeFileSync(`${outside}/target.md`, "");
    symlinkSync(`${outside}/target.md`, `${repo}/${RUNS_DIR}/link.md`);
    expect(
      as({ agent_type: "review:code-reviewer", file_path: `${repo}/${RUNS_DIR}/link.md` }).stderr
    ).toMatch(/is a symlink/);
  });

  it("fails closed on input it cannot judge", () => {
    expect(hook({ input: null, raw: "not json" })).toMatchObject({ code: 2 });
    expect(hook({ input: null, raw: "not json" }).stderr).toMatch(/not parsable JSON/);
    expect(hook({ input: null, raw: "42" }).code).toBe(2);
    expect(hook({ input: { agent_type: "review:code-reviewer", cwd: repo } }).stderr).toMatch(
      /no tool_input\.file_path/
    );
    expect(
      hook({ input: { agent_type: "review:code-reviewer", tool_input: { file_path: `${run}/x` } } })
        .stderr
    ).toMatch(/no cwd/);
    expect(
      as({ agent_type: "review:code-reviewer", file_path: `${run}/x`, cwd: makeTempDir() }).stderr
    ).toMatch(/not inside a git repository/);
    expect(as({ agent_type: "review:code-reviewer", file_path: `${run}/raw/a\0b` }).code).toBe(2);
  });

  describe("the probe", () => {
    function freshRun() {
      const dir = `${repo}/${RUNS_DIR}/run-${Math.random().toString(36).slice(2)}`;
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${dir}/manifest.md`, "# branch-review run\n");
      return dir;
    }

    it("arms a run when the main session writes its probe", () => {
      const dir = freshRun();
      expect(as({ agent_type: undefined, file_path: `${dir}/${PROBE}` })).toMatchObject({
        code: 0,
        stderr: "",
      });
      expect(readFileSync(`${dir}/${ARMED}`, "utf8")).toMatch(/^armed /);
    });

    it("arms nothing outside a run directory, or for a fenced agent", () => {
      const notRun = `${repo}/${RUNS_DIR}/not-a-run`;
      mkdirSync(notRun, { recursive: true });
      expect(as({ agent_type: undefined, file_path: `${notRun}/${PROBE}` }).code).toBe(0);
      expect(existsSync(`${notRun}/${ARMED}`)).toBe(false);

      const dir = freshRun();
      expect(as({ agent_type: "review:code-reviewer", file_path: `${dir}/${PROBE}` }).code).toBe(0);
      expect(existsSync(`${dir}/${ARMED}`)).toBe(false);
    });

    it("refuses the marker to every caller, so only the hook writes it", () => {
      const dir = freshRun();
      for (const agent of [undefined, "review:code-reviewer", "other:agent"]) {
        const result = as({ agent_type: agent, file_path: `${dir}/${ARMED}` });
        expect(result.code, String(agent)).toBe(2);
        expect(result.stderr).toMatch(/written only by the fence itself/);
      }
    });
  });
});
