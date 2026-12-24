// ESLint loads this through Node's type stripping, so only erasable syntax works here.
import { basename } from "node:path";
import type { TSESLint } from "@typescript-eslint/utils";

const CAMEL_CASE = /^[a-z][a-zA-Z0-9]*$/;

export const camelCaseFileName: TSESLint.RuleModule<"notCamelCase"> = {
  meta: {
    type: "suggestion",
    docs: { description: "Require camelCase file names" },
    messages: { notCamelCase: "The file name '{{fileName}}' is not camelCase." },
    schema: [],
  },
  defaultOptions: [],

  create(context) {
    return {
      Program(node) {
        const fileName = basename(context.filename);
        if (fileName.split(".").every((part) => CAMEL_CASE.test(part))) return;
        context.report({ node, messageId: "notCamelCase", data: { fileName } });
      },
    };
  },
};
