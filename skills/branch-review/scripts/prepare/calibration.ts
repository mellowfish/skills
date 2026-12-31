import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Checkout, fileAt, resolves } from "../lib/git.ts";
import { type Refusal, refuse } from "../lib/refusal.ts";
import { type Result, ok } from "../shared/result.ts";

const CALIBRATION_FILE = ".ai/review-calibration.md";

export function readCalibration({
  checkout,
  ref,
}: {
  checkout: Checkout;
  ref: string | undefined;
}): Result<string | null, Refusal> {
  if (ref === undefined) {
    const file = join(checkout.repo, CALIBRATION_FILE);
    return ok(existsSync(file) ? readFileSync(file, "utf8") : null);
  }
  if (!resolves({ checkout, ref })) return refuse({ reason: "CALIBRATION_REF_NOT_FOUND", ref });
  const calibration = fileAt({ checkout, ref, path: CALIBRATION_FILE });
  return calibration === undefined
    ? refuse({ reason: "NO_CALIBRATION_AT_REF", ref })
    : ok(calibration);
}
