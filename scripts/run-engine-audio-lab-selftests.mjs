import { build } from 'esbuild';

// In-memory bundle: no generated test files, maps, game build or artifact baselines.
const result = await build({
  stdin: { contents: `
    import { runLabSelftest } from './dev/engine-audio-lab/Lab.selftest';
    import { runVehicleAudioV2SelfTest } from './src/audio/VehicleAudioV2.selftest';
    try { console.log(JSON.stringify({ status: 'PASS', lab: await runLabSelftest(), v2: await runVehicleAudioV2SelfTest() }, null, 2)); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
  `, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent',
});
try { await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`); }
catch (error) { console.error(error.message); process.exitCode = 1; }
