export const PARKING_GROUND_ID = 'parking-test-ground';
export const PARKING_GROUND_VERSION = 1;
export const GARAGE_Y = -5.2;
export const GARAGE_CEILING_Y = -.48;
export const GARAGE_CLEARANCE = 3.4;
export const PARKING_LOT = { minX: -64, maxX: 61, minZ: -53, maxZ: 73 };
export const PARKING_BOUNDS = { minX: -76, maxX: 73, minZ: -65, maxZ: 85 };
export const GARAGE = { minX: -49, maxX: 51, minZ: -47, maxZ: 13 };
export const RAMP_TOP_Z = 57;
export const RAMP_WIDTH = 5.6;
export const PARKING_RAMPS = [
  { id: 'entry', x: 26, yaw: 0 },
  { id: 'exit', x: 39, yaw: Math.PI },
] as const;

const RAMP_EASE = 7;
const RAMP_RUN = RAMP_TOP_Z - GARAGE.maxZ;
const RAMP_GRADE = -GARAGE_Y / (RAMP_RUN - RAMP_EASE);

/** Constant middle grade with tangent transitions onto both flat landings. */
export function rampHeight(z: number): number {
  const distance = Math.max(0, Math.min(RAMP_RUN, RAMP_TOP_Z - z));
  const remaining = RAMP_RUN - distance;
  if (distance < RAMP_EASE) return -RAMP_GRADE * distance ** 2 / (2 * RAMP_EASE);
  if (remaining < RAMP_EASE) return GARAGE_Y + RAMP_GRADE * remaining ** 2 / (2 * RAMP_EASE);
  return -RAMP_GRADE * (distance - RAMP_EASE / 2);
}

export function rampGrade(z: number): number {
  return RAMP_GRADE * Math.max(0, Math.min(1, (RAMP_TOP_Z - z) / RAMP_EASE, (z - GARAGE.maxZ) / RAMP_EASE));
}

export function rampAt(x: number, z: number): typeof PARKING_RAMPS[number] | undefined {
  if (z <= GARAGE.maxZ || z >= RAMP_TOP_Z) return undefined;
  return PARKING_RAMPS.find(ramp => Math.abs(x - ramp.x) <= RAMP_WIDTH / 2);
}

export type ParkingLevel = 'surface' | 'B1';
export type ParkingSpaceKind = 'parallel-left' | 'parallel-right' | 'perpendicular' | 'angled';
export type ParkingOccupancy = 'empty' | 'parked-car' | 'blocked';
export type ParkingSize = 'compact' | 'standard' | 'large';

export interface ParkingSpace {
  readonly id: string;
  readonly level: ParkingLevel;
  readonly kind: ParkingSpaceKind;
  readonly size: ParkingSize;
  /** Center and target orientation for a reverse-in or parallel maneuver. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly width: number;
  readonly length: number;
  /** Nominal direction of travel in the adjacent aisle. */
  readonly approachYaw: number;
  readonly occupancy: ParkingOccupancy;
}

const SIZES: Record<ParkingSize, { width: number; length: number; parallelLength: number }> = {
  compact: { width: 2.65, length: 5.85, parallelLength: 7.0 },
  standard: { width: 3.0, length: 6.25, parallelLength: 7.8 },
  large: { width: 3.65, length: 7.0, parallelLength: 9.0 },
};

type Bay = readonly [coordinate: number, size: ParkingSize, occupancy?: ParkingOccupancy];

function row(level: ParkingLevel, kind: ParkingSpaceKind, fixed: number, bays: readonly Bay[]): ParkingSpace[] {
  const prefix = { 'parallel-left': 'L', 'parallel-right': 'R', perpendicular: 'P', angled: 'A' }[kind];
  const parallel = prefix === 'L' || prefix === 'R';
  return bays.map(([coordinate, size, occupancy = 'empty'], index) => Object.freeze({
    id: `${level === 'surface' ? 'S' : 'B1'}-${prefix}${String(index + 1).padStart(2, '0')}`,
    level, kind, size, occupancy,
    x: parallel ? fixed : coordinate, y: level === 'surface' ? 0 : GARAGE_Y, z: parallel ? coordinate : fixed,
    yaw: parallel ? 0 : prefix === 'P' ? Math.PI : -5 * Math.PI / 6,
    approachYaw: parallel ? 0 : -Math.PI / 2,
    width: SIZES[size].width, length: parallel ? SIZES[size].parallelLength : SIZES[size].length,
  }));
}

export const PARKING_SPACES: readonly ParkingSpace[] = Object.freeze([
  ...row('surface', 'parallel-left', -42.5, [
    [32, 'standard'], [20, 'standard', 'parked-car'], [12.4, 'compact'], [4.8, 'standard', 'parked-car'],
    [-8, 'large'], [-21, 'standard'], [-34, 'large'],
  ]),
  ...row('surface', 'parallel-right', -29.5, [
    [32, 'large'], [20, 'standard'], [8, 'standard', 'parked-car'], [.4, 'compact'],
    [-7.2, 'standard', 'parked-car'], [-20, 'large'], [-34, 'standard', 'blocked'],
  ]),
  ...row('surface', 'perpendicular', -33, [
    [-19, 'large'], [-15.5, 'standard', 'parked-car'], [-12.55, 'compact'], [-9.65, 'standard', 'parked-car'],
    [-5.5, 'standard'], [-1.3, 'large'], [6.8, 'standard', 'blocked'], [10.55, 'standard'],
    [14.25, 'standard', 'parked-car'], [18.1, 'large'],
  ]),
  ...row('surface', 'angled', -3, [
    [-17, 'large'], [-11.7, 'standard', 'parked-car'], [-6.5, 'compact'], [-1.3, 'standard'],
    [4, 'large'], [9.4, 'standard', 'parked-car'], [14.6, 'standard'], [20, 'large'],
  ]),
  ...row('B1', 'parallel-left', -40, [
    [3, 'large'], [-8, 'standard', 'parked-car'], [-15.6, 'compact'], [-23.2, 'standard', 'parked-car'], [-36, 'standard'],
  ]),
  ...row('B1', 'parallel-right', -27, [
    [3, 'standard'], [-8, 'large'], [-20, 'standard', 'parked-car'], [-27.6, 'compact'], [-35.2, 'standard', 'parked-car'],
  ]),
  ...row('B1', 'perpendicular', -32, [
    [-18, 'large'], [-14.5, 'standard', 'parked-car'], [-11.55, 'compact'], [-8.65, 'standard', 'parked-car'],
    [-4.5, 'standard'], [1, 'large'], [6.2, 'standard', 'blocked'], [10, 'standard'],
    [15, 'large'], [22, 'standard'], [29, 'large'], [34, 'standard', 'parked-car'], [39, 'standard'],
  ]),
  ...row('B1', 'angled', -10, [
    [-17.5, 'large'], [-12, 'standard', 'parked-car'], [-6.8, 'compact'], [-1.6, 'standard'],
    [3.8, 'large'], [9.2, 'standard', 'parked-car'], [14.6, 'large'],
  ]),
]);

export function parkingLocalPoint(pose: Pick<ParkingSpace, 'x' | 'z' | 'yaw'>, right: number, rear: number): { x: number; z: number } {
  const c = Math.cos(pose.yaw), s = Math.sin(pose.yaw);
  return { x: pose.x + c * right + s * rear, z: pose.z - s * right + c * rear };
}

export function inParkingBounds(x: number, z: number, bounds: typeof GARAGE): boolean {
  return x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
}

export interface ParkingSolid {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly width: number;
  readonly length: number;
  readonly height: number;
  readonly appearance: 'wall' | 'pillar' | 'curb' | 'car' | 'barrier' | 'cone' | 'bollard' | 'bin' | 'stop';
}

function buildSolids(): readonly ParkingSolid[] {
  const solids: ParkingSolid[] = [];
  const box = (id: string, appearance: ParkingSolid['appearance'], x: number, y: number, z: number,
    width: number, length: number, height: number, yaw = 0) =>
    solids.push(Object.freeze({ id, appearance, x, y, z, width, length, height, yaw }));
  for (const [name, bounds, y, height] of [
    ['surface', PARKING_LOT, 0, .72],
    ['B1', GARAGE, GARAGE_Y, -GARAGE_Y],
  ] as const) {
    const { minX, maxX, minZ, maxZ } = bounds;
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    box(name + '-north-wall', 'wall', cx, y, minZ, maxX - minX, .48, height);
    box(name + '-west-wall', 'wall', minX, y, cz, .48, maxZ - minZ, height);
    box(name + '-east-wall', 'wall', maxX, y, cz, .48, maxZ - minZ, height);
  }
  box('surface-south-wall', 'wall', -1.5, 0, PARKING_LOT.maxZ, 125, .48, .72);

  let previousX = GARAGE.minX;
  for (const ramp of PARKING_RAMPS) {
    const left = ramp.x - RAMP_WIDTH / 2, right = ramp.x + RAMP_WIDTH / 2;
    const z = (GARAGE.maxZ + RAMP_TOP_Z) / 2;
    const length = RAMP_TOP_Z - GARAGE.maxZ;
    box(ramp.id + '-left-retaining-wall', 'wall', left - .23, GARAGE_Y, z, .46, length, -GARAGE_Y + .82);
    box(ramp.id + '-right-retaining-wall', 'wall', right + .23, GARAGE_Y, z, .46, length, -GARAGE_Y + .82);
    box(ramp.id + '-portal-wing', 'wall', (previousX + left) / 2, GARAGE_Y, GARAGE.maxZ, left - previousX, .48, -GARAGE_Y);
    box(ramp.id + '-clearance-beam', 'pillar', ramp.x, GARAGE_Y + GARAGE_CLEARANCE, GARAGE.maxZ - .35,
      RAMP_WIDTH, .72, -(GARAGE_Y + GARAGE_CLEARANCE));
    box(ramp.id + '-upper-guard', 'wall', ramp.x, 0, GARAGE.maxZ, RAMP_WIDTH + .9, .48, .9);
    previousX = right;
  }
  box('B1-south-wall', 'wall', (previousX + GARAGE.maxX) / 2, GARAGE_Y, GARAGE.maxZ, GARAGE.maxX - previousX, .48, -GARAGE_Y);

  for (const [x, z] of [[-44.5, -36], [-44.5, -11], [-44.5, 8], [-22.5, -32], [-2, -32], [12.5, -32],
    [25.5, -31.5], [45, -31.5], [-22.5, -12], [19, -14], [-18, -43], [4, -43], [27, -43], [44, -43]]) {
    box(`B1-column-${x}-${z}`, 'pillar', x!, GARAGE_Y, z!, .78, .78, GARAGE_CEILING_Y - GARAGE_Y);
  }

  for (const space of PARKING_SPACES) {
    const { id, x, y, z, yaw, width, length, kind, occupancy } = space;
    if (occupancy === 'parked-car') {
      const offset = id.endsWith('04') ? -.12 : .1;
      const center = parkingLocalPoint(space, offset, 0);
      box(id + '-vehicle', 'car', center.x, y, center.z, 1.86, 4.65, 1.48, yaw);
    } else if (occupancy === 'blocked') {
      box(id + '-barrier', 'barrier', x, y, z, width - .22, .55, .88, yaw);
      const cone = parkingLocalPoint(space, .72, -length / 2 + .8);
      box(id + '-cone', 'cone', cone.x, y, cone.z, .39, .39, .53);
    }
    if (kind === 'perpendicular' && (space.level === 'B1' || x > 7)) {
      const stop = parkingLocalPoint(space, 0, length / 2 + .16);
      box(id + '-stop', 'stop', stop.x, y, stop.z, Math.min(1.85, width), .26, .21, yaw);
    }
  }

  box('S-left-island-curb', 'curb', -45.05, 0, -6, 1.2, 29, .24);
  box('S-right-island-curb', 'curb', -26.8, 0, -25, 1.0, 14.5, .24);
  box('S-P06-back-wall', 'wall', -.4, 0, -37.35, 10, .43, 1.15);
  box('S-P08-bollard', 'bollard', 8.8, 0, -30.8, .22, .22, .82);
  box('S-A07-cone', 'cone', 17, 0, -.4, .39, .39, .53);
  box('B1-bin', 'bin', 12.55, GARAGE_Y, -34.7, .72, .76, 1.05);
  box('B1-blind-corner-barrier', 'barrier', 47, GARAGE_Y, -13, 1.25, 2.8, .82);
  box('B1-cone', 'cone', 17.7, GARAGE_Y, -6.9, .39, .39, .53);
  for (const ramp of PARKING_RAMPS) {
    box(ramp.id + '-sign-post', 'bollard', ramp.x + 3.7, 0, RAMP_TOP_Z + .4, .22, .22, 2.55);
  }
  box('site-directory-post', 'bollard', 3, 0, 44.5, .22, .22, 2.55);
  return Object.freeze(solids);
}

export const PARKING_SOLIDS = buildSolids();
