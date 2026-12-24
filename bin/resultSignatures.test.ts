import { readFileSync } from "node:fs";
import {
  ScriptTarget,
  SyntaxKind,
  createScanner,
  createSourceFile,
  forEachChild,
  isClassDeclaration,
  isConstructorDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isParameter,
  isTypeAliasDeclaration,
  isTypeParameterDeclaration,
} from "typescript";
import type { Node } from "typescript";
import { describe, expect, it } from "vitest";

const OURS = readFileSync("skills/spawn/scripts/lib/result.ts", "utf8");
const NEVERTHROW = readFileSync("node_modules/neverthrow/dist/index.d.ts", "utf8");

// Ours is written more simply, so `result.test.ts` compares what it infers instead.
const COMPARED_BY_INFERENCE = "CombineResults";

const CLOSING = [
  SyntaxKind.CloseParenToken,
  SyntaxKind.CloseBracketToken,
  SyntaxKind.GreaterThanToken,
];

interface Declaration {
  name: string;
  signature: string;
  hasBody: boolean;
}

function namesDeclaredIn(node: Node): string[] {
  const names: string[] = [];
  const visit = (child: Node): void => {
    if ((isParameter(child) || isTypeParameterDeclaration(child)) && isIdentifier(child.name)) {
      names.push(child.name.text);
    }
    forEachChild(child, visit);
  };
  visit(node);
  return names;
}

function bodyOf(node: Node): Node | undefined {
  const canHaveBody =
    isFunctionDeclaration(node) || isMethodDeclaration(node) || isConstructorDeclaration(node);
  return canHaveBody ? node.body : undefined;
}

function signatureText(node: Node): string {
  const start =
    isFunctionDeclaration(node) || isMethodDeclaration(node) ? node.name?.end : undefined;
  return node
    .getSourceFile()
    .text.slice(start ?? node.getStart(), bodyOf(node)?.getStart() ?? node.end)
    .replace(/^(export |declare )*/, "");
}

/** Numbers the names a signature declares, since what a parameter is called is not interface. */
function numberNames({ text, names }: { text: string; names: string[] }): string {
  const places = [...new Set(names)];
  const scanner = createScanner(ScriptTarget.ESNext, true);
  scanner.setText(text);
  const words: string[] = [];
  let kind = scanner.scan();
  while (kind !== SyntaxKind.EndOfFileToken) {
    if (CLOSING.includes(kind) && words.at(-1) === ",") words.pop();
    const word = scanner.getTokenText();
    words.push(places.includes(word) ? `$${places.indexOf(word)}` : word);
    kind = scanner.scan();
  }
  if (words.at(-1) === ";") words.pop();
  return words.join(" ");
}

function declarationsIn(text: string): Declaration[] {
  const declarations: Declaration[] = [];

  function add({
    name,
    node,
    outerNames = [],
  }: {
    name: string;
    node: Node;
    outerNames?: string[];
  }): void {
    const names = [...outerNames, ...namesDeclaredIn(node)];
    const signature = numberNames({ text: signatureText(node), names });
    declarations.push({ name, signature, hasBody: bodyOf(node) !== undefined });
  }

  function visit(node: Node): void {
    if (isClassDeclaration(node) && node.name) {
      const outerNames = (node.typeParameters ?? []).map((parameter) => parameter.name.text);
      for (const member of node.members) {
        const memberName = member.name?.getText() ?? "constructor";
        add({ name: `${node.name.text}.${memberName}`, node: member, outerNames });
      }
    } else if ((isFunctionDeclaration(node) || isTypeAliasDeclaration(node)) && node.name) {
      add({ name: node.name.text, node });
    } else {
      forEachChild(node, visit);
    }
  }

  visit(createSourceFile("signatures.ts", text, ScriptTarget.ESNext, true));
  return declarations;
}

function signaturesByName(text: string): Map<string, string[]> {
  const byName = Map.groupBy(declarationsIn(text), ({ name }) => name);
  return new Map(
    [...byName].map(([name, declarations]) => {
      const overloads = declarations.filter(({ hasBody }) => !hasBody);
      const callable = overloads.length > 0 ? overloads : declarations;
      return [name, callable.map(({ signature }) => signature)];
    })
  );
}

function differingFromNeverthrow(text: string): string[] {
  const theirs = signaturesByName(NEVERTHROW);
  return [...signaturesByName(text)]
    .filter(([name]) => name !== COMPARED_BY_INFERENCE)
    .filter(([name, signatures]) => {
      const synchronous = theirs.get(name)?.filter((signature) => !signature.includes("Async"));
      return JSON.stringify(signatures) !== JSON.stringify(synchronous);
    })
    .map(([name]) => name);
}

describe("the signatures in `result.ts`", () => {
  it("are neverthrow's", () => {
    expect(differingFromNeverthrow(OURS)).toEqual([]);
  });

  it.each([
    {
      change: "a parameter's type",
      name: "Ok.unwrapOr",
      before: "(_fallback: Fallback)",
      after: "(_fallback: unknown)",
    },
    {
      change: "a return type",
      name: "Ok.isOk",
      before: "isOk(): this is Ok<Value, Failure>",
      after: "isOk(): boolean",
    },
    {
      change: "a method neverthrow lacks",
      name: "Ok.unwrap",
      before: "  isOk()",
      after: "  unwrap(): Value {\n    return this.value;\n  }\n\n  isOk()",
    },
    {
      change: "a dropped overload",
      name: "ok",
      before:
        "export function ok<Value extends void = void, Failure = never>(value: void): Ok<void, Failure>;\n",
      after: "",
    },
    {
      change: "a helper type",
      name: "InferErrTypes",
      before: "? Failure : never",
      after: "? Failure : unknown",
    },
  ])("cannot change unnoticed: $change", ({ name, before, after }) => {
    expect(OURS).toContain(before);
    expect(differingFromNeverthrow(OURS.replace(before, after))).toEqual([name]);
  });
});
