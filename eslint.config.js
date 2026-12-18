import js from "@eslint/js";
import tseslint from "@typescript-eslint/eslint-plugin";
import tsparser from "@typescript-eslint/parser";
import globals from "globals";

export default [
  {
    // `.ai/local/` reaches outside this repo through symlinks, and `.claude/worktrees/`
    // holds other branches' working copies; neither is ours to lint. `tmp/` and `.branch-review/`
    // are never committed: local scratch and private data, and the review skill's run directories.
    ignores: ["node_modules/", "coverage/", ".ai/local/", ".claude/", "tmp/", ".branch-review/"],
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
