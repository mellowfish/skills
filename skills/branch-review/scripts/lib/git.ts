import { realpathSync } from "node:fs";
import { type Result, ok } from "../shared/result.ts";
import { type Refusal, refuse } from "./refusal.ts";
import { type Deps, type ExecResult, failureDetail } from "./types.ts";

export interface Checkout {
  deps: Deps;
  repo: string;
}

interface GitCall {
  checkout: Checkout;
  args: string[];
}

export function tryGit({ checkout, args }: GitCall): ExecResult {
  return checkout.deps.exec({ command: "git", args, cwd: checkout.repo });
}

export function git({ checkout, args }: GitCall): Result<string, Refusal> {
  const result = tryGit({ checkout, args });
  return result.code === 0
    ? ok(result.stdout.trim())
    : refuse({ reason: "GIT_FAILED", args, detail: failureDetail(result) });
}

export function openCheckout(deps: Deps): Result<Checkout, Refusal> {
  const top = deps.exec({ command: "git", args: ["rev-parse", "--show-toplevel"], cwd: deps.cwd });
  return top.code === 0
    ? ok({ deps, repo: realpathSync(top.stdout.trim()) })
    : refuse({ reason: "NOT_A_REPOSITORY" });
}

export function currentBranch(checkout: Checkout): string | undefined {
  const head = tryGit({ checkout, args: ["symbolic-ref", "--short", "-q", "HEAD"] });
  return head.code === 0 ? head.stdout.trim() : undefined;
}

export function resolves({ checkout, ref }: { checkout: Checkout; ref: string }): boolean {
  const args = ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`];
  return tryGit({ checkout, args }).code === 0;
}

export function fileAt({
  checkout,
  ref,
  path,
}: {
  checkout: Checkout;
  ref: string;
  path: string;
}): string | undefined {
  const shown = tryGit({ checkout, args: ["show", `${ref}:${path}`] });
  return shown.code === 0 ? shown.stdout : undefined;
}

export function filesAt({
  checkout,
  ref,
}: {
  checkout: Checkout;
  ref: string;
}): Result<Set<string>, Refusal> {
  return git({ checkout, args: ["ls-tree", "-r", "--name-only", "-z", ref] }).map(
    (listing) => new Set(listing.split("\0").filter(Boolean))
  );
}
