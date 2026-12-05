import { build } from 'esbuild';

const result = await build({
  stdin: { contents: "export { generate } from './scripts/engine-sound/generator.ts'",
    resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { generate } = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
try { await generate(process.argv.slice(2)); }
catch (error) { console.error(error.message); process.exitCode = 1; }
