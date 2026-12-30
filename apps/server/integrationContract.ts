import ts from 'typescript';
import type { Source } from './analysisPolicy.ts';

// Accept only a direct producer -> consumer call. Do not infer interaction from
// a label, a source string or two separate passing assertions.
function modulePath(call: ts.Expression) {
  if (
    !ts.isCallExpression(call) ||
    call.questionDotToken ||
    !ts.isPropertyAccessExpression(call.expression) ||
    call.expression.questionDotToken
  )
    return;
  const target = call.expression.expression;
  if (
    !ts.isCallExpression(target) ||
    target.questionDotToken ||
    !ts.isIdentifier(target.expression) ||
    target.expression.text !== 'load' ||
    target.arguments.length !== 1
  )
    return;
  const path = target.arguments[0];
  if (ts.isStringLiteral(path)) return path.text;
}
export function contractPair(source: string) {
  if (!source.includes('load')) return;
  const file = ts.createSourceFile(
    'contract.js',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  const first = file.statements[0];
  if (file.statements.length !== 1 || !first || !ts.isExpressionStatement(first)) return;
  const eq = first.expression;
  if (!ts.isBinaryExpression(eq) || eq.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken)
    return;
  const outer = eq.left;
  if (!ts.isCallExpression(outer) || outer.arguments.length !== 1) return;
  const inner = outer.arguments[0];
  if (!ts.isCallExpression(inner)) return;
  const producer = modulePath(inner),
    consumer = modulePath(outer);
  if (!producer || !consumer || producer === consumer) return;
  try {
    const input = inner.arguments.map((arg) => JSON.parse(arg.getText(file)));
    const expected = JSON.parse(eq.right.getText(file));
    if (expected !== null && !['string', 'number', 'boolean'].includes(typeof expected)) return;
    return {
      producer,
      consumer,
      route: JSON.stringify([
        producer,
        inner.expression.getText(file),
        consumer,
        outer.expression.getText(file),
      ]),
      input: JSON.stringify(input),
      expected,
    };
  } catch {
    return;
  }
}

// Both examples already passed in fresh isolated contexts. A missing module
// alone cannot demonstrate that the consumer uses its input.
export function provesConnection(
  expressions: string[],
  original: Source[],
  current: Source[],
  owners: string[][],
  passes: (files: Source[], expression: string) => boolean,
) {
  const pairs = expressions.map((expression) => ({ expression, pair: contractPair(expression) }));
  return pairs.some(({ expression, pair }) => {
    if (
      !pair ||
      !pairs.some(
        ({ pair: other }) =>
          other &&
          other.route === pair.route &&
          other.input !== pair.input &&
          other.expected !== pair.expected,
      )
    )
      return false;
    const owner = (path: string) => owners.findIndex((files) => files.includes(path));
    if (
      owners.length > 1 &&
      (owner(pair.consumer) < 0 ||
        owner(pair.producer) < 0 ||
        owner(pair.producer) === owner(pair.consumer))
    )
      return false;
    return [pair.producer, pair.consumer].every((path) => {
      const next = current.find((f) => f.path === path);
      const prior = original.find((f) => f.path === path);
      if (!next || next.text === prior?.text) return false;
      const control = current.filter((f) => f.path !== path);
      if (prior) control.push(prior);
      return !passes(control, expression);
    });
  });
}
