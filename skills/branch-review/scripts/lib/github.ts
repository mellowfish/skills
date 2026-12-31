import { type Result, fromThrowable, ok, safeTry } from "../shared/result.ts";
import { type Checkout } from "./git.ts";
import { type Refusal, refuse } from "./refusal.ts";
import { failureDetail } from "./types.ts";

export interface PullRequest {
  headBranch: string;
  head: string;
  baseBranch: string;
}

export interface PendingReview {
  id: string;
  comments: { path: string; line: number | null; body: string }[];
}

const PENDING_QUERY =
  "query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){id reviews(states:PENDING,first:1){nodes{id author{login} comments(first:100){nodes{path line body}}}}}}}";

const parseJson = fromThrowable((text: string): unknown => JSON.parse(text));

function ghJson({
  checkout: { deps, repo },
  args,
  call,
}: {
  checkout: Checkout;
  args: string[];
  call: string;
}): Result<unknown, Refusal> {
  const result = deps.exec({ command: "gh", args, cwd: repo });
  if (result.code !== 0) {
    return refuse({ reason: "GH_FAILED", call, detail: failureDetail(result) });
  }
  return parseJson(result.stdout).orElse(() => refuse({ reason: "GH_NOT_JSON", call }));
}

function valueAt({ json, path }: { json: unknown; path: string[] }): unknown {
  let value = json;
  for (const key of path) {
    if (typeof value !== "object" || value === null) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

function listAt(options: { json: unknown; path: string[] }): unknown[] {
  const value = valueAt(options);
  return Array.isArray(value) ? value : [];
}

function requiredText({
  value,
  field,
}: {
  value: unknown;
  field: string;
}): Result<string, Refusal> {
  return typeof value === "string" && value
    ? ok(value)
    : refuse({ reason: "GH_FIELD_MISSING", field });
}

export function pullRequest({
  checkout,
  pr,
}: {
  checkout: Checkout;
  pr: number;
}): Result<PullRequest, Refusal> {
  return safeTry<PullRequest, Refusal>(function* () {
    const args = ["pr", "view", String(pr), "--json", "headRefName,headRefOid,baseRefName"];
    const json = yield* ghJson({ checkout, args, call: `pr view ${pr}` });
    const textAt = (field: string) =>
      requiredText({ value: valueAt({ json, path: [field] }), field });
    return ok({
      headBranch: yield* textAt("headRefName"),
      head: yield* textAt("headRefOid"),
      baseBranch: yield* textAt("baseRefName"),
    });
  });
}

function repoIdentity(checkout: Checkout): Result<{ owner: string; name: string }, Refusal> {
  return safeTry<{ owner: string; name: string }, Refusal>(function* () {
    const args = ["repo", "view", "--json", "owner,name"];
    const json = yield* ghJson({ checkout, args, call: "repo view" });
    const owner = valueAt({ json, path: ["owner"] });
    const login = typeof owner === "string" ? owner : valueAt({ json, path: ["owner", "login"] });
    return ok({
      owner: yield* requiredText({ value: login, field: "owner" }),
      name: yield* requiredText({ value: valueAt({ json, path: ["name"] }), field: "repo name" }),
    });
  });
}

function decodeComment(json: unknown): PendingReview["comments"][number] {
  const path = valueAt({ json, path: ["path"] });
  const line = valueAt({ json, path: ["line"] });
  const body = valueAt({ json, path: ["body"] });
  return {
    path: typeof path === "string" ? path : "?",
    line: typeof line === "number" ? line : null,
    body: typeof body === "string" ? body : "",
  };
}

export function pendingReview({
  checkout,
  pr,
}: {
  checkout: Checkout;
  pr: number;
}): Result<PendingReview | null, Refusal> {
  return safeTry<PendingReview | null, Refusal>(function* () {
    const { owner, name } = yield* repoIdentity(checkout);
    const variables = ["-f", `o=${owner}`, "-f", `r=${name}`, "-F", `n=${pr}`];
    const json = yield* ghJson({
      checkout,
      args: ["api", "graphql", "-f", `query=${PENDING_QUERY}`, ...variables],
      call: "api graphql (pending review)",
    });
    const path = ["data", "repository", "pullRequest", "reviews", "nodes"];
    const [review] = listAt({ json, path });
    if (review === undefined) return ok(null);
    const id = valueAt({ json: review, path: ["id"] });
    return ok({
      id: yield* requiredText({ value: id, field: "pending review id" }),
      comments: listAt({ json: review, path: ["comments", "nodes"] }).map(decodeComment),
    });
  });
}
