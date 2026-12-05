import type { LabState, LabTimeline } from './Timeline';
import { LAB_VEHICLE_ID } from './Timeline';

export const presetNames = ['Idle', 'Rev Sweep', 'Throttle Blip', 'Load Step', 'Overrun', 'Gear Shift', 'Startup', 'Shutdown'] as const;
export type PresetName = typeof presetNames[number];
export function createPreset(name: PresetName, configuration: LabTimeline['configuration'], idle: number, redline: number): LabTimeline {
  const base: LabState = { rpm: idle, throttle: 0, engineLoad: 0.08, boostPressureBar: 0, gearNumber: 0,
    targetGearNumber: 0, vehicleSpeed: 0, acceleration: 0, engineRunning: true, ignitionPhase: 'RUNNING',
    shiftInProgress: false, shiftProgress: 0, cockpit: true };
  const timeline: LabTimeline = { version: 1, vehicleId: LAB_VEHICLE_ID, configuration, name, duration: 8, keyframes: [] };
  const frame = (time: number, patch: Partial<LabState> = {}) => timeline.keyframes.push({ time, state: { ...base, ...patch } });
  switch (name) {
    case 'Idle': frame(0); frame(8); break;
    case 'Rev Sweep': frame(0, { throttle: 0.5, engineLoad: 0.5 }); frame(1, { throttle: 0.5, engineLoad: 0.5 });
      frame(7, { rpm: redline, throttle: 0.5, engineLoad: 0.5 }); frame(8, { rpm: redline, throttle: 0.5, engineLoad: 0.5 }); break;
    case 'Throttle Blip': frame(0); frame(1); frame(1.18, { throttle: 0.95, engineLoad: 0.4, rpm: idle + 900 });
      frame(1.5, { throttle: 0.7, engineLoad: 0.3, rpm: 4300 }); frame(1.7, { rpm: 4500 }); frame(4); frame(8); break;
    case 'Load Step':
      for (const [time, load] of [[0, 0.1], [2, 0.1], [2.05, 0.9], [5, 0.9], [5.05, 0.1], [8, 0.1]]) frame(time!, { rpm: 3000, throttle: 0.1, engineLoad: load! });
      break;
    case 'Overrun': frame(0, { rpm: 5500, throttle: 0.85, engineLoad: 0.85, gearNumber: 3, vehicleSpeed: 25 });
      frame(2, { rpm: 5500, throttle: 0.85, engineLoad: 0.85, gearNumber: 3, vehicleSpeed: 25 });
      frame(2.05, { rpm: 5500, engineLoad: 0.04, gearNumber: 3, vehicleSpeed: 25, acceleration: -2 });
      frame(8, { rpm: 1800, engineLoad: 0.04, gearNumber: 3, vehicleSpeed: 8, acceleration: -2 }); break;
    case 'Gear Shift': frame(0, { rpm: 3500, throttle: 0.6, engineLoad: 0.6, gearNumber: 2, targetGearNumber: 2, vehicleSpeed: 18 });
      frame(2, { rpm: 5000, throttle: 0.6, engineLoad: 0.6, gearNumber: 2, targetGearNumber: 3, shiftInProgress: true, vehicleSpeed: 25 });
      frame(2.3, { rpm: 3400, throttle: 0.1, engineLoad: 0.1, gearNumber: 2, targetGearNumber: 3, shiftInProgress: true, shiftProgress: 1, vehicleSpeed: 25 });
      frame(2.5, { rpm: 3400, throttle: 0.6, engineLoad: 0.6, gearNumber: 3, targetGearNumber: 3, vehicleSpeed: 25 });
      frame(8, { rpm: 5000, throttle: 0.6, engineLoad: 0.6, gearNumber: 3, targetGearNumber: 3, vehicleSpeed: 36 }); break;
    case 'Startup': frame(0, { rpm: 0, engineLoad: 0, engineRunning: false, ignitionPhase: 'OFF' });
      frame(0.5, { rpm: 0, engineLoad: 0, engineRunning: false, ignitionPhase: 'CRANKING' });
      frame(1.1, { rpm: 240, engineLoad: 0, engineRunning: false, ignitionPhase: 'CRANKING' });
      frame(1.15, { rpm: 550, engineLoad: 0.3, ignitionPhase: 'CATCH' });
      frame(1.45, { rpm: idle + 500, engineLoad: 0.3, ignitionPhase: 'CATCH' });
      frame(2.5); frame(8); break;
    case 'Shutdown': frame(0); frame(2); frame(2.01, { engineRunning: false, ignitionPhase: 'STOPPING' });
      frame(3, { rpm: 50, engineLoad: 0, engineRunning: false, ignitionPhase: 'STOPPING' });
      frame(3.2, { rpm: 0, engineLoad: 0, engineRunning: false, ignitionPhase: 'OFF' });
      frame(8, { rpm: 0, engineLoad: 0, engineRunning: false, ignitionPhase: 'OFF' }); break;
  }
  return timeline;
}
