import { mkdirSync, writeFileSync } from 'node:fs';
import { runEVHillStartSelfTest } from '../src/vehicle/powertrain/EVHillStart.selftest';
import { runElectricPowertrainSelfTest } from '../src/vehicle/powertrain/ElectricPowertrain.selftest';
import { runEVPlatformV2SelfTest } from '../src/vehicle/powertrain/EVPlatformV2.selftest';

const results = { hillStart: runEVHillStartSelfTest(), electric: runElectricPowertrainSelfTest(), evPlatformV2: runEVPlatformV2SelfTest() };
mkdirSync('artifacts/ev-hill-start-2026-12-02', { recursive: true });
writeFileSync('artifacts/ev-hill-start-2026-12-02/targeted-checks.json', JSON.stringify(results, null, 2) + '\n');
console.log(JSON.stringify({ hillStart: { assertions: results.hillStart.assertions, scenarios: results.hillStart.scenarios },
  electric: results.electric, evPlatformV2: results.evPlatformV2 }, null, 2));
