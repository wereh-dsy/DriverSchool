import { WHEEL_IDS } from '../physics/WheelContact';
import type { BrakeSystem } from '../physics/BrakeSystem';
import type { VehicleRuntimeSnapshot } from '../physics/VehicleDynamics';
import type { ADASExecutionDiagnostics } from './ADASTypes';

/** Samples actual post-physics actuators into the borrowed diagnostic object.
 * Does not infer physical braking from a controller's desired acceleration. */
export function recordADASPhysicalExecution(out: ADASExecutionDiagnostics, brakes: BrakeSystem,
  snapshot: Readonly<VehicleRuntimeSnapshot>, simulationTime: number, actualRegenerativeTorqueNm = 0): void {
  out.physicalTimestamp = simulationTime;
  out.hydraulicPressure = brakes.hydraulicPressure;
  out.residualPressure = out.finalBrake <= .001 ? brakes.hydraulicPressure : 0;
  out.autoHoldPressure = snapshot.autoHold.pressure; out.epbFraction = snapshot.parkingBrake.fraction;
  out.powertrainStopPressure = brakes.stopPressure;
  out.regenerativeTorqueNm = Math.max(0, actualRegenerativeTorqueNm, brakes.regenerativeCreditNm);
  let drive = 0, brake = 0;
  for (const id of WHEEL_IDS) {
    const wheel = snapshot.wheels[id];
    drive += wheel.driveTorque;
    brake += wheel.appliedBrakeTorque + wheel.appliedHandbrakeTorque;
  }
  out.wheelDriveTorqueNm = drive; out.wheelBrakeTorqueNm = brake;
  out.physicalSource = out.epbFraction > .01 ? 'EPB' : out.autoHoldPressure > .01 ? 'AUTO_HOLD' :
    out.powertrainStopPressure > .01 ? 'POWERTRAIN_STOP' : out.residualPressure > .01 ? 'RESIDUAL_HYDRAULIC' :
    out.hydraulicPressure > .01 ? 'HYDRAULIC' : out.regenerativeTorqueNm > 1 ? 'REGENERATION' :
    brake > 1 ? 'STABILITY_OR_TRACTION' : 'NONE';
}
