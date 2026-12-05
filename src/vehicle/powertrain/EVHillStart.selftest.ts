import { createNeutralVehicleInputState } from '../../input/VehicleInputState';
import { VEHICLE_IDS, createVehiclePhysicsConfig } from '../VehicleCatalog';
import { isElectricConfig } from '../config/ElectricVehiclePhysicsConfig';
import { VehicleDynamics } from '../physics/VehicleDynamics';
import { ElectricPowertrain } from './ElectricPowertrain';
import type { PowertrainUpdateContext } from './Powertrain';

export function runEVHillStartSelfTest() {
  let assertions = 0;
  const assert = (ok: boolean, message: string) => {
    assertions++;
    if (!ok) throw new Error(`EV hill start: ${message}`);
  };
  const dt = 1 / 120, input = createNeutralVehicleInputState();
  const results: { id: string; selector: string; soc: number; initialSpeed: number; finalSpeed: number; fromHold: boolean }[] = [];
  for (const id of VEHICLE_IDS) {
    const config = createVehiclePhysicsConfig(id);
    if (!isElectricConfig(config)) continue;
    for (const selector of ['D', 'R'] as const) {
      const direction = selector === 'D' ? 1 : -1;
      for (const soc of [.8, 1]) {
        for (const initialSpeed of [0, -direction * .5]) {
          const car = new VehicleDynamics<ElectricPowertrain>(config,
            { driveSelector: selector, speed: initialSpeed, stateOfCharge: soc });
          // The same physical launch must work with the optional hold disabled.
          car.setAutoHoldEnabled(false);
          let invalid = false;
          for (let i = 0; i < 240; i++) {
            const s = car.stepFixed(dt, { ...input, throttle: .6 }, { gradeRadians: -direction * .12 });
            invalid ||= s.recoveredFromInvalidState;
          }
          assert(car.speed * direction > 1, `${id} ${selector} SOC ${soc} initial ${initialSpeed}: climbs, speed ${car.speed}`);
          assert(!invalid && car.powertrain.numericallyValid, `${id}: launch remains finite`);
          assert(car.powertrain.battery.stateOfCharge < soc, `${id}: propulsion consumes pack energy`);
          results.push({ id, selector, soc, initialSpeed, finalSpeed: car.speed, fromHold: false });
        }
        const held = new VehicleDynamics<ElectricPowertrain>(config, { driveSelector: selector, stateOfCharge: soc });
        held.setAutoHoldEnabled(true);
        for (let i = 0; i < 120; i++) held.stepFixed(dt, { ...input, brake: .6 }, { gradeRadians: -direction * .12 });
        assert(held.getSnapshot().autoHold.holding, `${id}: captures hydraulic hold`);
        for (let i = 0; i < 360; i++) held.stepFixed(dt, { ...input, throttle: .6 }, { gradeRadians: -direction * .12 });
        assert(held.speed * direction > 1 && !held.getSnapshot().autoHold.holding, `${id}: releases hold and climbs`);
        results.push({ id, selector, soc, initialSpeed: 0, finalSpeed: held.speed, fromHold: true });
      }

      // At fixed opposing wheel speed, more accelerator must request more
      // counter-motion torque, even below the regeneration fade threshold.
      const c: PowertrainUpdateContext = { dt, throttle: .4, brake: 0,
        vehicleSpeed: -direction * .4, vehicleLateralSpeed: 0,
        drivenWheelAngularVelocity: -direction * .4 / config.wheelRadius,
        torqueLimitFactor: 1, clutchPedal: 0 };
      const torqueAt = (throttle: number) => {
        const p = new ElectricPowertrain(config);
        p.reset({ driveSelector: selector, ev: { stateOfCharge: 1 } });
        c.throttle = throttle;
        const initialTemperature = p.motor.temperature;
        for (let i = 0; i < 120; i++) { p.prepare(c); p.update(c); p.finishStep(c.vehicleSpeed); }
        assert(p.axleOutput.drivenWheelTorque * direction > 100, `${id}: counter-motion torque at full SOC`);
        assert(p.getSnapshot().ev!.tripEnergyRecoveredKWh === 0, `${id}: rollback work is not stored in a full battery`);
        assert((p.rearDriveUnit?.electricalPower ?? 0) >= 0 && (p.frontDriveUnit?.electricalPower ?? 0) >= 0,
          `${id}: counter-motion propulsion draws copper power`);
        assert(p.motor.temperature > initialTemperature, `${id}: absorbed rollback work becomes motor heat`);
        const torque = p.axleOutput.drivenWheelTorque * direction;
        p.limitAxleRegeneration(0, 0);
        assert(p.axleOutput.drivenWheelTorque === 0, `${id}: same-step ABS retains final counter-motion torque authority`);
        return torque;
      };
      assert(torqueAt(.8) > torqueAt(.4) * 1.4, `${id}: accelerator increases torque opposing rollback`);
    }
  }
  return { assertions, scenarios: results.length, results };
}
