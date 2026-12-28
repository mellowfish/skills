// ESLint loads this through Node's type stripping, so only erasable syntax works here.
import { ESLintUtils } from "@typescript-eslint/utils";
import type {
  ParserServicesWithTypeInformation,
  TSESLint,
  TSESTree,
} from "@typescript-eslint/utils";
import { TypeFlags } from "typescript";
import type { Expression, Type, TypeChecker } from "typescript";

const RESULT_METHODS = ["andThen", "mapErr", "unwrapOr"];

type FunctionExpression = TSESTree.ArrowFunctionExpression | TSESTree.FunctionExpression;

function holdsResult({ type, checker }: { type: Type; checker: TypeChecker }): boolean {
  if (type.isUnion()) return type.types.some((member) => holdsResult({ type: member, checker }));
  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    return checker
      .getTypeArguments(type as never)
      .some((item) => holdsResult({ type: item, checker }));
  }
  return RESULT_METHODS.every((method) => type.getProperty(method) !== undefined);
}

function callerIgnoresReturn({
  node,
  services,
}: {
  node: TSESTree.Expression;
  services: ParserServicesWithTypeInformation;
}): boolean {
  const checker = services.program.getTypeChecker();
  const expected = checker.getContextualType(
    services.esTreeNodeToTSNodeMap.get(node) as Expression
  );
  const signatures = expected ? checker.getNonNullableType(expected).getCallSignatures() : [];
  return (
    signatures.length > 0 &&
    signatures.every((signature) => (signature.getReturnType().flags & TypeFlags.Void) !== 0)
  );
}

export const noIgnoredResult: TSESLint.RuleModule<"ignored" | "ignoredByCaller"> = {
  meta: {
    type: "problem",
    docs: { description: "Refuse a returned `Result` that nothing looks at" },
    messages: {
      ignored: "This `Result` is dropped, and a failure in it with it. Return it or `match` it.",
      ignoredByCaller:
        "This returns a `Result` to a caller that ignores what it returns. `match` it in here.",
    },
    schema: [],
  },
  defaultOptions: [],

  create(context) {
    const services = ESLintUtils.getParserServices(context);
    const checker = services.program.getTypeChecker();

    const isResult = (type: Type) => holdsResult({ type, checker });

    function checkStatement({ expression }: TSESTree.ExpressionStatement): void {
      if (expression.type === "AssignmentExpression") return;
      const dropped =
        expression.type === "UnaryExpression" && expression.operator === "void"
          ? expression.argument
          : expression;
      if (isResult(services.getTypeAtLocation(dropped))) {
        context.report({ node: expression, messageId: "ignored" });
      }
    }

    function checkCallback(node: TSESTree.Expression): void {
      const returnsResult = services
        .getTypeAtLocation(node)
        .getCallSignatures()
        .some((signature) => isResult(signature.getReturnType()));
      if (returnsResult && callerIgnoresReturn({ node, services })) {
        context.report({ node, messageId: "ignoredByCaller" });
      }
    }

    function checkNamedCallback(node: TSESTree.Node): void {
      if (node.type === "Identifier" || node.type === "MemberExpression") checkCallback(node);
    }

    return {
      ExpressionStatement: checkStatement,
      "ArrowFunctionExpression, FunctionExpression": (node: FunctionExpression) =>
        checkCallback(node),
      CallExpression: (node) => node.arguments.forEach(checkNamedCallback),
      NewExpression: (node) => node.arguments.forEach(checkNamedCallback),
      "ObjectExpression > Property": (node: TSESTree.Property) => checkNamedCallback(node.value),
    };
  },
};
