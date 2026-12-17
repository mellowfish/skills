import js from "@eslint/js";
import tseslint from "@typescript-eslint/eslint-plugin";
import tsparser from "@typescript-eslint/parser";
import globals from "globals";
import { execFileSync } from "node:child_process";

// Whatever git ignores is not ours to lint either: ESLint reads no .gitignore on its own, and a
// folder can ignore itself with a `*` .gitignore inside it that no root pattern can see.
const gitIgnored = execFileSync(
  "git",
  ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory"],
  { encoding: "utf8" }
)
  .split("\n")
  .filter(Boolean);

export default [
  {
    // `.ai/local/` reaches outside this repo through symlinks, and `.claude/worktrees/`
    // holds other branches' working copies; neither is ours to lint.
    ignores: ["node_modules/", "coverage/", ".ai/local/", ".claude/", ...gitIgnored],
  },
  js.configs.recommended,
  {
    files: ["**/*.ts"],
    languageOptions: {
      parser: tsparser,
      parserOptions: { ecmaVersion: "latest", sourceType: "module" },
      globals: globals.node,
    },
    plugins: { "@typescript-eslint": tseslint },
    rules: {
      ...tseslint.configs.recommended.rules,
      // The compiler already checks every file lint does, and this rule cannot see
      // type-only names, so it only produces false positives on TypeScript.
      "no-undef": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "error",
    },
  },
];
