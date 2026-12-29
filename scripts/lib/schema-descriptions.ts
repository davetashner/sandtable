/**
 * Leaves the schema's prose out of the browser (sand-4ft.5).
 *
 * Every field in `src/packs/schema/` carries a `.describe('…')`. They are for
 * `npm run schema`, which runs from source and writes them into
 * `schema/*.schema.json`. The app parses its pack with the same schemas and
 * never reads a description, yet they were 6 kB gzip of every cold load.
 */
import { parseAst, type Plugin } from 'vite';

interface Node {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

const isNode = (v: unknown): v is Node =>
  typeof v === 'object' && v !== null && typeof (v as Node).type === 'string';

/** Text and nothing else, so dropping it drops no work. */
function isText(n: Node): boolean {
  if (n.type === 'Literal') return typeof n['value'] === 'string';
  if (n.type === 'TemplateLiteral') return (n['expressions'] as Node[]).length === 0;
  return n.type === 'BinaryExpression' && isText(n['left'] as Node) && isText(n['right'] as Node);
}

/** Blanks each `.describe('…')` out of some JavaScript, moving nothing else. */
export function stripDescriptions(code: string): string {
  let out = code;
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!isNode(value)) return;
    Object.values(value).forEach(visit);
    if (value.type !== 'CallExpression') return;
    const callee = value['callee'] as Node;
    const args = value['arguments'] as Node[];
    if (callee.type !== 'MemberExpression' || callee['computed']) return;
    if ((callee['property'] as Node)['name'] !== 'describe') return;
    if (args.length !== 1 || !isText(args[0]!)) return;
    const from = (callee['object'] as Node).end;
    const blank = out.slice(from, value.end).replace(/[^\n]/g, ' ');
    out = out.slice(0, from) + blank + out.slice(value.end);
  };
  visit(parseAst(code));
  return out;
}

export function schemaDescriptionsPlugin(): Plugin {
  return {
    name: 'sandtable-schema-descriptions',
    apply: 'build',
    transform: {
      filter: { id: /\/src\/packs\/schema\/[\w-]+\.ts$/ },
      // Every position is where it was, so the source map still holds.
      handler: (code) => ({ code: stripDescriptions(code), map: null }),
    },
  };
}
