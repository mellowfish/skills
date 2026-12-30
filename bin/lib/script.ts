import { pathToFileURL } from "node:url";

// A test importing the script must not run it.
export function runAsScript({ url, main }: { url: string; main: () => number }): void {
  if (process.argv[1] && url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
}

export function report({
  problems,
  failure,
  success,
}: {
  problems: string[];
  failure: string;
  success: string;
}): number {
  for (const problem of problems) console.error(problem);
  if (problems.length) {
    console.error(`\n${failure}`);
    return 1;
  }
  console.log(success);
  return 0;
}
