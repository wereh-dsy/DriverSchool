import { build } from 'esbuild';

const result = await build({
  stdin: { contents: `export {runADASCorrectnessSelfTests} from './src/vehicle/adas/ADASCorrectness.selftest';`, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'esm', write: false,
  define: { 'import.meta.env.DEV': 'false' }, logLevel: 'silent',
});
try {
  const test = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
  console.log(JSON.stringify(test.runADASCorrectnessSelfTests(), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
