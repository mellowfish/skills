// ESLint loads this through Node's type stripping, so only erasable syntax works here.
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";

type SignatureNode =
  | TSESTree.ArrowFunctionExpression
  | TSESTree.FunctionDeclaration
  | TSESTree.FunctionExpression
  | TSESTree.TSCallSignatureDeclaration
  | TSESTree.TSConstructorType
  | TSESTree.TSConstructSignatureDeclaration
  | TSESTree.TSDeclareFunction
  | TSESTree.TSEmptyBodyFunctionExpression
  | TSESTree.TSFunctionType
  | TSESTree.TSMethodSignature;

const isThisParameter = (parameter: TSESTree.Parameter) =>
  parameter.type === "Identifier" && parameter.name === "this";

function parameterType(parameter: TSESTree.Parameter): TSESTree.TypeNode | undefined {
  if (parameter.type === "TSParameterProperty") return parameterType(parameter.parameter);
  if (parameter.type === "AssignmentPattern") return parameter.left.typeAnnotation?.typeAnnotation;
  return parameter.typeAnnotation?.typeAnnotation;
}

function elementType(type: TSESTree.TypeNode | undefined): TSESTree.TypeNode | undefined {
  if (type?.type === "TSArrayType") return type.elementType;
  if (type?.type === "TSTypeOperator" && type.operator === "readonly") {
    return elementType(type.typeAnnotation);
  }
  if (
    type?.type === "TSTypeReference" &&
    type.typeName.type === "Identifier" &&
    ["Array", "ReadonlyArray"].includes(type.typeName.name)
  ) {
    return type.typeArguments?.params[0];
  }
  return undefined;
}

function returnTypeIsDeclared(statement: TSESTree.ReturnStatement): boolean {
  let ancestor: TSESTree.Node | undefined = statement.parent;
  while (ancestor) {
    if (
      ancestor.type === "FunctionDeclaration" ||
      ancestor.type === "FunctionExpression" ||
      ancestor.type === "ArrowFunctionExpression"
    ) {
      return ancestor.returnType !== undefined;
    }
    ancestor = ancestor.parent;
  }
  return false;
}

const isConstAssertion = (type: TSESTree.TypeNode) =>
  type.type === "TSTypeReference" &&
  type.typeName.type === "Identifier" &&
  type.typeName.name === "const";

function typeIsSetElsewhere(expression: TSESTree.Node): boolean {
  const parent = expression.parent;
  switch (parent?.type) {
    case "CallExpression":
    case "NewExpression":
      return parent.callee !== expression;
    case "VariableDeclarator":
      return parent.id.typeAnnotation !== undefined;
    case "PropertyDefinition":
      return parent.typeAnnotation !== undefined;
    case "AssignmentExpression":
      return true;
    case "ArrowFunctionExpression":
      return parent.returnType !== undefined;
    case "ReturnStatement":
      return returnTypeIsDeclared(parent);
    case "TSAsExpression":
    case "TSSatisfiesExpression":
      return !isConstAssertion(parent.typeAnnotation) || typeIsSetElsewhere(parent);
    case "Property":
    case "ObjectExpression":
    case "ArrayExpression":
    case "ConditionalExpression":
    case "LogicalExpression":
      return typeIsSetElsewhere(parent);
    default:
      return false;
  }
}

export const onePositionalParameter: TSESLint.RuleModule<"tooMany"> = {
  meta: {
    type: "suggestion",
    docs: { description: "Allow one positional parameter, or one object of named parameters" },
    messages: {
      tooMany:
        "This takes {{count}} positional parameters. Take one, or one object of named parameters.",
    },
    schema: [],
  },
  defaultOptions: [],

  create(context) {
    function isListOfOneType(parameters: TSESTree.Parameter[]): boolean {
      const last = parameters.at(-1);
      if (last?.type !== "RestElement") return false;
      const item = elementType(parameterType(last));
      if (!item) return false;
      const itemText = context.sourceCode.getText(item);
      return parameters.slice(0, -1).every((parameter) => {
        const type = parameterType(parameter);
        return type !== undefined && context.sourceCode.getText(type) === itemText;
      });
    }

    function check(node: SignatureNode): void {
      const parameters = node.params.filter((parameter) => !isThisParameter(parameter));
      if (parameters.length <= 1 || isListOfOneType(parameters)) return;
      context.report({ node, messageId: "tooMany", data: { count: parameters.length } });
    }

    function checkExpression(
      node: TSESTree.ArrowFunctionExpression | TSESTree.FunctionExpression
    ): void {
      if (!typeIsSetElsewhere(node)) check(node);
    }

    return {
      ArrowFunctionExpression: checkExpression,
      FunctionDeclaration: check,
      FunctionExpression: checkExpression,
      TSCallSignatureDeclaration: check,
      TSConstructorType: check,
      TSConstructSignatureDeclaration: check,
      TSDeclareFunction: check,
      TSEmptyBodyFunctionExpression: check,
      TSFunctionType: check,
      TSMethodSignature: check,
    };
  },
};
