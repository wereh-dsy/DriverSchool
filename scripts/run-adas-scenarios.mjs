import { build } from 'esbuild';

const scenarioIds = process.argv.slice(2);
if (scenarioIds.length === 0) throw new Error('Pass one or more exact ADAS scenario IDs; this runner never defaults to the full suite.');
const result = await build({
  stdin: { contents: "export { runADASV1SelfTests } from './src/vehicle/adas/ADASSystem.selftest'; export { runADASBrakeAttributionSelfTest } from './src/vehicle/adas/ADASCorrectness.selftest';", resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent',
  define: { 'import.meta.env.DEV': 'false' },
});
try {
  const tests = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
  console.log(JSON.stringify({ ...tests.runADASV1SelfTests({ scenarioIds }), brakeAttribution: tests.runADASBrakeAttributionSelfTest() }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
