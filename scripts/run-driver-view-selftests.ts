import { runDriverViewSelfTest } from '../src/vehicle/visual/DriverView.selftest';
import { runMirrorGeometrySelfTest } from '../src/camera/MirrorSystem.selftest';
import { runBMW530FrontCabinSelfTest } from '../src/vehicle/visual/BMW530FrontCabin.selftest';
import { runTaycanDisplaysSelfTest } from '../src/vehicle/visual/TaycanDisplays.selftest';
import { runQinPlusVisualSelfTests } from '../src/vehicle/visual/QinPlusVisual.selftest';

// Targeted read-only runner; does not rewrite historical artifact baselines.
const results = {
  driverView: runDriverViewSelfTest(),
  mirrors: runMirrorGeometrySelfTest(),
  bmwFrontCabin: runBMW530FrontCabinSelfTest(),
  taycan: runTaycanDisplaysSelfTest(),
  qinPlus: runQinPlusVisualSelfTests(),
};
console.log(JSON.stringify(results, null, 2));
