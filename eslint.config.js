import { builtinModules } from "node:module";
import js from "@eslint/js";
import tseslint from "@typescript-eslint/eslint-plugin";
import { meta, parseForESLint } from "@typescript-eslint/parser";
import globals from "globals";
import { camelCaseFileName } from "./bin/lint/camelCaseFileName.ts";
import { noIgnoredResult } from "./bin/lint/noIgnoredResult.ts";
import { onePositionalParameter } from "./bin/lint/onePositionalParameter.ts";

const REFUSED_ABBREVIATIONS = [
  "acct",
  "accts",
  "br",
  "cands",
  "cfg",
  "cmd",
  "conf",
  "cont",
  "ctx",
  "cur",
  "def",
  "det",
  "ev",
  "fmt",
  "idx",
  "msg",
  "occ",
  "opts",
  "pred",
  "prev",
  "prim",
  "rec",
  "recs",
  "reg",
  "rel",
  "seg",
  "sel",
  "sess",
  "sib",
  "st",
  "wt",
  "wts",
].flatMap((short) => [short, short.charAt(0).toUpperCase() + short.slice(1)]);

const MAX_FUNCTION_LINES = 40;

// `id-length` misses the names TypeScript adds.
const SINGLE_LETTER_TYPE_NAME =
  ":matches(TSCallSignatureDeclaration, TSConstructorType, TSConstructSignatureDeclaration, " +
  "TSDeclareFunction, TSEmptyBodyFunctionExpression, TSEnumDeclaration, TSEnumMember, " +
  "TSFunctionType, TSIndexSignature, TSInterfaceDeclaration, TSMappedType, TSMethodSignature, " +
  "TSNamedTupleMember, TSPropertySignature, TSTypeAliasDeclaration)" +
  " > Identifier[name=/^[^_]$/]";

const SINGLE_LETTER_TYPE_PARAMETER =
  "TSTypeParameter > Identifier[name=/^[^_]$/]" +
  ":not(TSTypeParameterDeclaration[params.length=1] > TSTypeParameter > Identifier[name='T'])";

const NAMESPACE_IMPORT = "ImportNamespaceSpecifier";

const ESCAPED_PATHS =
  "ArrayExpression:has(> Literal[value='--name-only']):not(:has(> Literal[value='-z']))";

const BUILT_IN_NAMES = builtinModules.join("|").replaceAll("/", "\\/");

const DEFAULT_IMPORT_OF_NAMED_EXPORTS =
  `ImportDeclaration[source.value=/^(node:|\\.|(${BUILT_IN_NAMES})$)/]` +
  " > ImportDefaultSpecifier";

const PACKAGE_IMPORT = "^(?!node:|\\.)";

// Scripts sit at most one folder below `scripts/`, so none needs to climb twice.
const IMPORT_TWO_FOLDERS_UP = "\\.\\./.*\\.\\./";

export default [
  {
    // `.ai/workflow.md` says why each of these is skipped.
    ignores: ["node_modules/", "coverage/", ".ai/local/", ".claude/", "tmp/", ".branch-review/"],
  },
  js.configs.recommended,
  {
    files: ["**/*.ts"],
    languageOptions: {
      parser: { meta, parseForESLint },
      parserOptions: { ecmaVersion: "latest", sourceType: "module", projectService: true },
      globals: globals.node,
    },
    plugins: { "@typescript-eslint": tseslint },
    rules: {
      ...tseslint.configs.recommended.rules,
      // It cannot see type-only names, and the compiler already checks the rest.
      "no-undef": "off",
      // It mistakes overloads, and a type sharing a value's name, for duplicates.
      "no-redeclare": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "error",
    },
  },
  {
    files: ["**/*.ts"],
    plugins: {
      local: {
        rules: {
          "camel-case-file-name": camelCaseFileName,
          "no-ignored-result": noIgnoredResult,
          "one-positional-parameter": onePositionalParameter,
        },
      },
    },
    rules: {
      "id-length": ["error", { min: 2, exceptions: ["_"] }],
      "id-denylist": ["error", ...REFUSED_ABBREVIATIONS],
      "no-restricted-syntax": [
        "error",
        { selector: SINGLE_LETTER_TYPE_NAME, message: "Name this with a word, not a letter." },
        {
          selector: SINGLE_LETTER_TYPE_PARAMETER,
          message: "Name this with a word; only a type parameter on its own may be `T`.",
        },
        {
          selector: ESCAPED_PATHS,
          message: "Add `-z` and split on NUL: without it git escapes a non-ASCII path.",
        },
        { selector: NAMESPACE_IMPORT, message: "Import what you use by name." },
        { selector: DEFAULT_IMPORT_OF_NAMED_EXPORTS, message: "Import what you use by name." },
      ],
      "no-restricted-exports": [
        "error",
        {
          restrictDefaultExports: {
            direct: true,
            named: true,
            defaultFrom: true,
            namedFrom: true,
            namespaceFrom: true,
          },
        },
      ],
      "max-lines-per-function": [
        "error",
        { max: MAX_FUNCTION_LINES, skipBlankLines: true, skipComments: true },
      ],
      // Alone in catching a `Result` used as a condition, which is always true.
      "@typescript-eslint/no-unnecessary-condition": "error",
      "local/camel-case-file-name": "error",
      "local/no-ignored-result": "error",
      "local/one-positional-parameter": "error",
    },
  },
  {
    // A `describe` block is one function, and so is the fake machine.
    files: ["**/*.test.ts", "skills/spawn/scripts/test/machine.ts"],
    rules: { "max-lines-per-function": "off" },
  },
  {
    files: ["**/*.config.ts"],
    rules: { "no-restricted-exports": "off" },
  },
  {
    // An installed skill is only its own folder; `.ai/stack.md` has the rule.
    files: ["skills/**/*.ts", "lib/skill-safe/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: PACKAGE_IMPORT,
              message: "An installed skill has no packages; import a `node:` built-in or a copy.",
            },
            {
              regex: IMPORT_TWO_FOLDERS_UP,
              message: "This can leave the skill's folder; import the copy in `scripts/shared/`.",
            },
          ],
        },
      ],
    },
  },
  {
    // It copies neverthrow's signatures.
    files: ["lib/skill-safe/result.ts", "skills/*/scripts/shared/result.ts"],
    rules: {
      "local/one-positional-parameter": "off",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
];
