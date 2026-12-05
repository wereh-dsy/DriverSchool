import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';

// Run the existing bounded ADAS benchmark independently of scenario failures.
// Its fixture, step count, timing collection and budget assertion stay intact.
const file = 'src/vehicle/adas/ADASSystem.selftest.ts';
const source = (await readFile(file, 'utf8')).replace(/\r\n/g, '\n');
const start = source.indexOf('  // Performance benchmark:');
const finish = source.indexOf('\n  return {\n    passed: scenarios.filter', start);
if (start < 0 || finish < start) throw new Error('Existing ADAS benchmark was not found');
const benchmark = source.slice(start, finish);
const result = await build({ stdin: { contents: `export { runADASPerformanceOnly } from './${file}';`, resolveDir: process.cwd() },
  plugins: [{ name: 'existing-adas-performance', setup(b) {
    b.onLoad({ filter: /ADASSystem\.selftest\.ts$/ }, () => ({ loader: 'ts', contents: source +
      `\nexport function runADASPerformanceOnly() {\n${benchmark}\nreturn {totalSteps, avgStepUs, maxStepUs, avgPlannerUs, avgPerceptionUs};\n}` }));
  } }], bundle: true, platform: 'node', format: 'esm', write: false,
  define: { 'import.meta.env.DEV': 'false' }, logLevel: 'silent' });
const module = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
try { console.log(JSON.stringify(module.runADASPerformanceOnly(), null, 2)); }
catch (e) { console.error(e.message); process.exitCode = 1; }
