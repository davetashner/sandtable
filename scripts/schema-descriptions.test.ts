// @vitest-environment node
import { resolve } from 'node:path';
import { build, type Rollup } from 'vite';
import { expect, it } from 'vitest';
import { schemaDescriptionsPlugin, stripDescriptions } from './lib/schema-descriptions.js';

const squash = (code: string) => stripDescriptions(code).replace(/\s+/g, '');

it('drops a description and keeps the schema around it', () => {
  expect(squash(`z.object({ a: z.string().describe('one') }).describe('two').strict()`)).toBe(
    'z.object({a:z.string()}).strict()',
  );
  expect(squash("a.describe('x (y) ' + `z`)")).toBe('a');
});

it('leaves everything it is not sure of', () => {
  for (const code of [
    'a.describe(text())',
    'a.describe(`${b}`)',
    'describe("a",b)',
    '".describe()"',
  ])
    expect(squash(code)).toBe(code);
});

it('moves nothing, so the source map still holds', () => {
  const code = "a.describe(\n  'x',\n);\nb();";
  const out = stripDescriptions(code);
  expect(out).toHaveLength(code.length);
  expect(out.indexOf('b()')).toBe(code.indexOf('b()'));
  expect(out.split('\n')).toHaveLength(4);
});

it('takes the schema’s prose out of a build', async () => {
  const bundle = async (plugins: ReturnType<typeof schemaDescriptionsPlugin>[]) => {
    const [out] = (await build({
      configFile: false,
      publicDir: false,
      logLevel: 'silent',
      plugins,
      build: {
        write: false,
        minify: false,
        lib: { entry: resolve('src/packs/schema/entities.ts'), formats: ['es'] },
        rollupOptions: { external: ['zod'] },
      },
    })) as Rollup.RollupOutput[];
    return (out!.output[0] as Rollup.OutputChunk).code;
  };
  const [whole, stripped] = await Promise.all([bundle([]), bundle([schemaDescriptionsPlugin()])]);
  expect(whole).toContain('.describe(');
  expect(stripped).not.toContain('.describe(');
  expect(stripped).toContain('BeatFrontMatter');
});
