import { build } from 'esbuild';
const result = await build({ stdin: { contents: "export {runDrivingStrategySelfTests} from './src/vehicle/adas/DrivingStrategy.selftest';", resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'esm', write: false, define: { 'import.meta.env.DEV': 'false' }, logLevel: 'silent' });
const test = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
try { console.log(JSON.stringify(test.runDrivingStrategySelfTests(), null, 2)); }
catch (e) { console.error(e.message); process.exitCode = 1; }
