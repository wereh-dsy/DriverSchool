import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
const result = await build({ stdin: { contents: `
export {runADASV1SelfTests} from './src/vehicle/adas/ADASSystem.selftest';
export {runADASCorrectnessSelfTests} from './src/vehicle/adas/ADASCorrectness.selftest';
export {runADASVisualizationSelfTests} from './src/vehicle/adas/visualization/ADASVisualization.selftest';
export {runVehicleInputSystemSelfTest} from './src/input/VehicleInputSystem.selftest';
export {runScenarioDebuggerSelfTests} from './src/vehicle/adas/debugger/ScenarioDebugger.selftest';
export {runDrivingStrategySelfTests} from './src/vehicle/adas/DrivingStrategy.selftest';`, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'esm', write: false, define: { 'import.meta.env.DEV': 'false' }, logLevel: 'silent' });
const module = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
const source = await readFile('src/vehicle/adas/ADASSystem.selftest.ts', 'utf8');
const scenarios = [...source.matchAll(/\brun\('([^']+)'/g)].map(m => m[1]);
let failed = 0;
// Existing case selection lets every original assertion run even when an
// earlier case fails. Failures remain failures and make this runner exit 1.
for (const id of scenarios) {
  try { module.runADASV1SelfTests({ scenarioIds: [id] }); console.log(JSON.stringify({ id, passed: true })); }
  catch (e) { failed++; console.log(JSON.stringify({ id, passed: false, error: e.message })); }
}
for (const name of ['runADASCorrectnessSelfTests', 'runADASVisualizationSelfTests', 'runVehicleInputSystemSelfTest', 'runScenarioDebuggerSelfTests', 'runDrivingStrategySelfTests']) {
  try { const result = module[name](); console.log(JSON.stringify({ id: name, passed: true, result })); }
  catch (e) { failed++; console.log(JSON.stringify({ id: name, passed: false, error: e.message })); }
}
console.log(JSON.stringify({ total: scenarios.length + 5, failed }));
if (failed) process.exitCode = 1;
