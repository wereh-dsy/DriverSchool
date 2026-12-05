import { runSpecialDrivingConditionsSelfTests } from '../src/world/special/SpecialDrivingConditions.selftest';
import { runSpecialMapRepairSelfTests } from '../src/world/special/SpecialMapRepair.selftest';
import { runSpecialStreetScenarioSelfTests } from '../src/world/special/SpecialStreetScenarios.selftest';
import { runSpecialCycleBypassSelfTests } from '../src/world/special/SpecialCycleBypass.selftest';
import { runSpecialStreetPassingSelfTests } from '../src/world/special/SpecialStreetPassing.selftest';
console.log(JSON.stringify({scenarios:runSpecialDrivingConditionsSelfTests(),repairs:runSpecialMapRepairSelfTests(),cycles:runSpecialCycleBypassSelfTests(),street:runSpecialStreetScenarioSelfTests(),passing:runSpecialStreetPassingSelfTests()},null,2));
