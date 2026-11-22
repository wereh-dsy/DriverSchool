import { build } from 'esbuild';
await build({ stdin: { contents: `
export { runVehicleAudioV2SelfTest } from './src/audio/VehicleAudioV2.selftest';
export { runVehicleHUDV11SelfTests } from './src/vehicle/hud/VehicleHUD.selftest';
export { runADASPreparationSelfTest } from './src/vehicle/adas/ADASPreparation.selftest';
`, resolveDir: process.cwd() }, bundle: true, platform: 'node', format: 'esm', outfile: '.tmp-startup-adas-selftests.mjs', logLevel: 'silent', define: { 'import.meta.env.DEV': 'false' } });
const tests = await import('../.tmp-startup-adas-selftests.mjs');
console.log(JSON.stringify({ preparation: await tests.runADASPreparationSelfTest(), audio: await tests.runVehicleAudioV2SelfTest(), hud: tests.runVehicleHUDV11SelfTests() }, null, 2));
