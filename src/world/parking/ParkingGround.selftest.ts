import { createNeutralVehicleInputState } from '../../input/VehicleInputState';
import { createVehiclePhysicsConfig, getVehicleDescriptor, VEHICLE_CATALOG, type VehicleId } from '../../vehicle/VehicleCatalog';
import { VehicleCollisionSystem, type CollisionDimensions, type CollisionPose } from '../../vehicle/physics/CollisionSystem';
import { VehicleContactSystem } from '../../vehicle/physics/VehicleContactSystem';
import { VehicleDynamics } from '../../vehicle/physics/VehicleDynamics';
import type { Powertrain } from '../../vehicle/powertrain/Powertrain';
import { ParkingGround } from './ParkingGround';
import { GARAGE, GARAGE_CLEARANCE, GARAGE_Y, PARKING_RAMPS, RAMP_TOP_Z, rampGrade, rampHeight } from './ParkingLayout';

const DT = 1 / 120;

type RearAxlePose = { x: number; z: number; yaw: number };

function sweepTurn(start: RearAxlePose, angle: number, wheelBase: number,
  sample: (pose: Required<Pick<CollisionPose, 'x' | 'z' | 'yaw'>>) => void): RearAxlePose {
  const curvature = Math.sign(angle) / 8;
  let { x, z, yaw } = start;
  for (let i = 0; i < 40; i++) {
    const nextYaw = yaw + angle / 40;
    x += (Math.cos(nextYaw) - Math.cos(yaw)) / curvature;
    z -= (Math.sin(nextYaw) - Math.sin(yaw)) / curvature;
    yaw = nextYaw;
    sample({ x: x - Math.sin(yaw) * wheelBase / 2, z: z - Math.cos(yaw) * wheelBase / 2, yaw });
  }
  return { x, z, yaw };
}

export function runParkingGroundSelfTest(): number {
  let assertions = 0;
  const check = (condition: boolean, message: string): void => {
    assertions++;
    if (!condition) throw new Error('Parking ground: ' + message);
  };
  const ground = new ParkingGround(false);
  const { parkingSpaces: spaces, colliders } = ground;
  const collisions = new VehicleCollisionSystem(colliders);
  const hit = (pose: CollisionPose, dimensions: CollisionDimensions) => collisions.resolve({
    previousPose: pose, pose, dimensions, velocity: { x: 0, z: 0 }, dt: DT,
  }).contacts[0]?.colliderId;
  try {
    check(new Set(spaces.map(space => space.id)).size === spaces.length, 'unique bay IDs');
    check(new Set(colliders.map(collider => collider.id)).size === colliders.length, 'unique solid IDs');
    for (const space of spaces) {
      ground.setSurfaceReferenceHeight(space.y);
      check(ground.getRoadHeightAt(space.x, space.z) === space.y, space.id + ' on its declared level');
      const pose = { ...space, yaw: space.yaw };
      for (const vehicle of VEHICLE_CATALOG) {
        const dims = vehicle.visualConfig.collisionDimensions;
        if (space.occupancy === 'empty') {
          check(space.width >= dims.width + .50 && space.length >= dims.length + .35,
            space.id + ' fits ' + vehicle.id);
          const obstacle = hit(pose, dims);
          check(!obstacle, space.id + ' target overlaps ' + obstacle + ' for ' + vehicle.id);
        } else {
          check(hit(pose, dims)?.startsWith(space.id) === true, space.id + ' has a solid obstruction');
        }
      }
    }

    // Egress is the time reversal of a reverse-in maneuver. Exercise empty
    // large bays for every layout and vehicle with an axle-based path.
    const examples = ['S-L05', 'S-R06', 'S-P06', 'S-A05', 'B1-L01', 'B1-R02', 'B1-P06', 'B1-A05'];
    for (const id of examples) {
      const space = spaces.find(candidate => candidate.id === id)!;
      check(space.occupancy === 'empty' && space.size === 'large', id + ' large test bay');
      for (const { id: vehicleId, visualConfig: { collisionDimensions: dims }, physicsConfig } of VEHICLE_CATALOG) {
        const fail = (pose: CollisionPose): void => {
          const obstacle = hit(pose, dims);
          if (obstacle) throw new Error(`Parking ground: ${id} egress for ${vehicleId} hits ${obstacle}`);
        };
        if (!space.kind.startsWith('parallel')) {
          for (let d = 0; d <= 8; d += .2) {
            fail({ ...space, x: space.x - d * Math.sin(space.yaw), z: space.z - d * Math.cos(space.yaw) });
          }
        } else {
          const radius = 8;
          check(Math.atan(physicsConfig.wheelBase / radius) <= physicsConfig.steering.maxRoadWheelAngle,
            vehicleId + ' can follow the parking turn radius');
          const angle = Math.acos(1 - 6.5 / (2 * radius));
          const turn = space.kind === 'parallel-left' ? -1 : 1;
          const start = { x: space.x, z: space.z + physicsConfig.wheelBase / 2, yaw: space.yaw };
          const sample = (pose: RearAxlePose) => fail({ ...pose, y: space.y });
          const middle = sweepTurn(start, turn * angle, physicsConfig.wheelBase, sample);
          sweepTurn(middle, -turn * angle, physicsConfig.wheelBase, sample);
        }
        assertions++;
      }
    }

    for (const ramp of PARKING_RAMPS) {
      check(rampHeight(GARAGE.maxZ) === GARAGE_Y && rampHeight(RAMP_TOP_Z) === 0, ramp.id + ' ramp joins both floors');
      check(rampGrade(GARAGE.maxZ) === 0 && rampGrade(RAMP_TOP_Z) === 0, ramp.id + ' landings are tangent');
      check(Math.abs(ground.getRoadPitchAt(ramp.x, 35, ramp.yaw)) < Math.atan(.15), ramp.id + ' ramp grade below 15%');
      for (const { id, visualConfig: { collisionDimensions: dims }, physicsConfig: { wheelBase } } of VEHICLE_CATALOG) {
        check(dims.height + .30 < GARAGE_CLEARANCE, id + ' height fits at the portal');
        const travel = ramp.id === 'entry' ? -1 : 1;
        for (let z = 6; z <= 64; z += .2) {
          const p = { x: ramp.x, z, y: rampHeight(z), yaw: ramp.yaw, pitch: Math.atan(travel * rampGrade(z)) };
          const obstacle = hit(p, dims);
          if (obstacle) throw new Error(`Parking ground: ${ramp.id} clearance for ${id} at ${z} hits ${obstacle}`);
        }
        assertions++;
        const entry = ramp.id === 'entry';
        const turns = [
          { x: ramp.x - (entry ? 8 : 0), z: entry ? 66 : 58, yaw: entry ? -Math.PI / 2 : -Math.PI,
            angle: Math.PI / 2, y: 0 },
          { x: ramp.x - (entry ? 0 : 8), z: entry ? 10 : 2, yaw: entry ? 0 : -Math.PI / 2,
            angle: (entry ? 1 : -1) * Math.PI / 2, y: GARAGE_Y },
        ];
        for (const turn of turns) {
          sweepTurn(turn, turn.angle, wheelBase, pose => {
            const y = turn.y === 0 ? rampHeight(pose.z) : GARAGE_Y;
            const obstacle = hit({ ...pose, y }, dims);
            if (obstacle) throw new Error(`Parking ground: ${ramp.id} turn for ${id} at ${y} hits ${obstacle}`);
          });
          assertions++;
        }
      }
      for (const id of ['koenigsegg-jesko-attack', 'li-i9-home-2026'] as const) {
        driveRamp(ground, ramp, id, check);
      }
    }
    return assertions;
  } finally {
    ground.dispose();
  }
}

function driveRamp(ground: ParkingGround, ramp: typeof PARKING_RAMPS[number], id: VehicleId,
  check: (ok: boolean, message: string) => void): void {
  const descending = ramp.id === 'entry';
  const z = descending ? 62 : 6;
  ground.spawnPose.position.set(ramp.x, rampHeight(z) + .04, z);
  const car = new VehicleDynamics<Powertrain>(createVehiclePhysicsConfig(id), {
    x: ramp.x, z, yaw: ramp.yaw, speed: 2, gear: 1, driveSelector: 'D', engineRunning: true, vehicleOperational: true,
  });
  const contacts = new VehicleContactSystem(ground, getVehicleDescriptor(id).visualConfig.collisionDimensions);
  const input = createNeutralVehicleInputState('normal', 0);
  input.driveSelector = 'D';
  let state = contacts.synchronize(car);
  let lostSupport = false, impact: string | undefined;
  const finished = () => descending ? state.z < 7 : state.z > 63;
  for (let i = 0; i < 30 / DT && !finished() && !impact; i++) {
    const error = 3.2 - state.speed;
    input.throttle = Math.max(0, Math.min(.36, .07 + error * .25));
    input.brake = Math.max(0, Math.min(.45, -error * .28));
    state = contacts.step(DT, input, car);
    impact = contacts.collision?.contacts[0]?.colliderId;
    lostSupport ||= Object.values(contacts.wheelContacts!).some(wheel => wheel.supportValid === false);
  }
  check(!impact && finished(), `${id} traverses ${ramp.id} at low speed (${state.z.toFixed(2)}; ${impact ?? 'clear'})`);
  check(!lostSupport, id + ' keeps wheel support across ' + ramp.id);
  const expected = descending ? GARAGE_Y : 0;
  check(Object.values(contacts.wheelContacts!).every(wheel => Math.abs(wheel.height - expected) < .001),
    id + ' reaches the correct floor via ' + ramp.id);
}
