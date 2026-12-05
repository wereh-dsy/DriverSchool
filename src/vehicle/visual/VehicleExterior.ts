import * as THREE from 'three';
import { su7DoorSkinAnchor } from './SU7MaxExterior';
import { vehiclePaint, vehicleGlass } from './VehicleMaterials';

import type { VehicleVisualConfig } from './VehicleVisualConfig';
import { buildGolfGTIExterior } from './GolfGTIExterior';
import { addExecutiveFascia, executiveSurfaceMap, executiveNoseZ } from './ExecutiveExteriorSurfaces';
import { executiveLampHousing } from './ExecutiveLampGeometry';
import { teslaModel3DoorSkinAnchor } from './TeslaModel3Exterior';
import { teslaModelYDoorSkinAnchor } from './TeslaModelYExterior';
import { LI_I9_B_PILLAR_Z, liI9DoorSkinAnchor } from './LiI9BodyShape';
import type { VehicleAssetRegistry } from './VehicleAssetRegistry';
import { VEHICLE_RENDER_LAYERS } from './VehicleRenderLayers';
import { buildRefinedVehicleExterior } from './RefinedVehicleExterior';

// The declared dimensions include the existing lamp lips / exhaust outlets.
// Build the underlying loft inside that same envelope, rather than enlarging it
// a second time when these small exterior components are attached.
const bodyHalfLength = (config: VehicleVisualConfig): number =>
  (config.dimensions.length - (config.body.profile === 'sport-coupe' ? 0.12 : 0.0226)) * 0.5;
const bodyHalfWidth = (config: VehicleVisualConfig): number =>
  (config.dimensions.width - 0.01) * 0.5;

const roofRearZ = (config: VehicleVisualConfig): number => config.body.design === undefined
  ? config.body.profile === 'sport-coupe' ? .69 : .84
  : config.body.roofCenterZ + config.body.roofLength * .5;
const rearGlassBottomZ = (config: VehicleVisualConfig): number => config.body.design === undefined
  ? config.body.profile === 'sport-coupe' ? 1.17 : 1.04
  : bodyHalfLength(config) - config.body.trunkLength - .06;
const pillarBZ = (config: VehicleVisualConfig): number => config.body.exterior === 'li-i9' ? LI_I9_B_PILLAR_Z
  : config.body.exterior === 'tesla-model-y' ? .40
  : config.body.design === 'flow' ? .20
  : config.body.design === 'mid-supercar' ? .39
  : config.body.design === 'executive' ? .22 : config.body.design === 'formal' ? .34 : config.body.design === 'comfort' ? .25
  : config.body.profile === 'sport-coupe' ? .27 : .31;

/** Shared front-window endpoints for exterior glass and interior trim. */
export const frontWindowAnchors = (config: VehicleVisualConfig) => ({
  bottomHalfWidth: config.cabin.width * .5 + .018,
  topHalfWidth: config.body.roofWidth * .5 - .045,
  frontBottomY: config.cabin.windshieldBottomY + .025,
  frontBottomZ: config.cabin.windshieldBottomZ + .07,
  frontTopY: config.cabin.windshieldTopY - .02,
  frontTopZ: config.cabin.windshieldTopZ + .025,
  rearBottomY: config.body.design === undefined && config.body.exterior !== 'li-i9'
    ? config.body.profile === 'sport-coupe' ? .8 : .83
    : config.cabin.windshieldBottomY + .025,
  rearZ: pillarBZ(config),
  rearTopZ: pillarBZ(config) - (config.body.profile === 'sport-coupe' ? .06 : .02),
  rearTopY: THREE.MathUtils.lerp(config.cabin.windshieldTopY, config.cabin.roofY - .055, .58),
});

/** Actual top of the door skin, interpolated rather than snapped to mesh vertices. */
export const frontDoorSkinAnchor = (config: VehicleVisualConfig, z: number): THREE.Vector3 => {
  if(config.body.exterior==='xiaomi-su7')return su7DoorSkinAnchor(z);
  if (config.body.exterior === 'tesla-model-3') return teslaModel3DoorSkinAnchor(z);
  if (config.body.exterior === 'tesla-model-y') return teslaModelYDoorSkinAnchor(z);
  if (config.body.exterior === 'li-i9') return liI9DoorSkinAnchor(z);
  const stations = config.body.profile === 'sport-coupe' ? createSportsStations(config) : createSedanStations(config);
  const station = sampleStation(stations, z);
  const y = station.topY - .008;
  return new THREE.Vector3(stationHalfWidthAtY(station, y) + .001, y, z);
};

interface BodyStation {
  readonly z: number;
  readonly bottomY: number;
  readonly lowerHalfWidth: number;
  readonly shoulderY: number;
  readonly shoulderHalfWidth: number;
  readonly topY: number;
  readonly topHalfWidth: number;
}

/** Keep openings, panel skins and trim on the same calibrated wheel datum. */
const wheelArch = (config: VehicleVisualConfig) => ({
  centerY: config.body.wheelArchCenterY ?? config.dimensions.wheelRadius,
  radius: config.body.wheelArchCenterY === undefined
    ? config.dimensions.wheelRadius * 1.12
    : config.dimensions.wheelRadius + config.body.wheelArchClearance,
});

const wheelArchBottom = (config: VehicleVisualConfig, z: number): number => {
  const { centerY, radius } = wheelArch(config);
  const distance = Math.min(Math.abs(z + config.wheelBase * .5), Math.abs(z - config.wheelBase * .5));
  return distance < radius ? centerY + Math.sqrt(radius * radius - distance * distance) : 0;
};

const fitWheelArchStation = (config: VehicleVisualConfig, station: BodyStation): BodyStation => {
  if (config.body.wheelArchCenterY === undefined) return station;
  // Low authored fenders must clear the tyre at full bump instead of clipping
  // the opening against their old top. Only the wheel neighbourhood is lifted.
  return { ...station, topY: Math.max(station.topY, wheelArchBottom(config, station.z) + .018) };
};

/** The shell supplies the fender shoulders; deck overlays stay inside the tyres. */
const wheelSafeDeckHalfWidth = (config: VehicleVisualConfig, width: number, front: boolean): number =>
  config.body.wheelArchCenterY === undefined ? width : Math.min(width,
    (front ? config.dimensions.frontTrackWidth : config.dimensions.rearTrackWidth) * .5
    - config.dimensions.wheelWidth * .5 - .012);

interface ExteriorMaterials {
  readonly paint: THREE.MeshStandardMaterial;
  readonly paintDark: THREE.MeshStandardMaterial;
  readonly trim: THREE.MeshStandardMaterial;
  readonly glass: THREE.MeshPhysicalMaterial;
  readonly lamp: THREE.MeshStandardMaterial;
  readonly rearLamp: THREE.MeshStandardMaterial;
  readonly chrome: THREE.MeshStandardMaterial;
}

interface QuadPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

const stationPoints = (station: BodyStation): readonly THREE.Vector3[] => [
  new THREE.Vector3(-station.lowerHalfWidth, station.bottomY, station.z),
  new THREE.Vector3(station.lowerHalfWidth, station.bottomY, station.z),
  new THREE.Vector3(station.shoulderHalfWidth, station.shoulderY, station.z),
  new THREE.Vector3(station.topHalfWidth, station.topY, station.z),
  new THREE.Vector3(-station.topHalfWidth, station.topY, station.z),
  new THREE.Vector3(-station.shoulderHalfWidth, station.shoulderY, station.z),
];

/**
 * Creates a deliberately low-poly longitudinal shell.  The six-point body
 * sections give the flanks a sill, shoulder and tumblehome instead of the
 * rectangular cross-section used by the original placeholder body.
 */
const createLoftGeometry = (stations: readonly BodyStation[]): THREE.BufferGeometry => {
  if (stations.length < 2) throw new Error('A vehicle body loft needs at least two stations.');

  const sectionSize = 6;
  const positions: number[] = [];
  const indices: number[] = [];
  for (const station of stations) {
    for (const point of stationPoints(station)) positions.push(point.x, point.y, point.z);
  }

  for (let stationIndex = 0; stationIndex < stations.length - 1; stationIndex += 1) {
    const current = stationIndex * sectionSize;
    const next = (stationIndex + 1) * sectionSize;
    for (let edge = 0; edge < sectionSize; edge += 1) {
      const following = (edge + 1) % sectionSize;
      indices.push(
        current + edge,
        current + following,
        next + following,
        current + edge,
        next + following,
        next + edge,
      );
    }
  }

  // The section polygon is counter-clockwise when viewed from +Z.
  for (let edge = 1; edge < sectionSize - 1; edge += 1) {
    indices.push(0, edge + 1, edge);
  }
  const rear = (stations.length - 1) * sectionSize;
  for (let edge = 1; edge < sectionSize - 1; edge += 1) {
    indices.push(rear, rear + edge, rear + edge + 1);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
};

/**
 * A denser inexpensive loft opens each wheel arch rather than painting a dark
 * circle onto an uninterrupted flank. The narrow underfloor remains below
 * the cabin; only the side ring lifts above the actual wheel clearance.
 */
const createBodyGeometry = (
  stations: readonly BodyStation[],
  config: VehicleVisualConfig,
): THREE.BufferGeometry => {
  const dense: BodyStation[] = [];
  for (let index = 0; index < stations.length - 1; index += 1) {
    const from = stations[index]!;
    const to = stations[index + 1]!;
    const subdivisions = Math.ceil((to.z - from.z) / (config.body.design === 'executive' ? .045 : .085));
    for (let sample = 0; sample < subdivisions; sample += 1) {
      const t = sample / subdivisions;
      dense.push({
        z: THREE.MathUtils.lerp(from.z, to.z, t),
        bottomY: THREE.MathUtils.lerp(from.bottomY, to.bottomY, t),
        lowerHalfWidth: THREE.MathUtils.lerp(from.lowerHalfWidth, to.lowerHalfWidth, t),
        shoulderY: THREE.MathUtils.lerp(from.shoulderY, to.shoulderY, t),
        shoulderHalfWidth: THREE.MathUtils.lerp(from.shoulderHalfWidth, to.shoulderHalfWidth, t),
        topY: THREE.MathUtils.lerp(from.topY, to.topY, t),
        topHalfWidth: THREE.MathUtils.lerp(from.topHalfWidth, to.topHalfWidth, t),
      });
    }
  }
  dense.push(stations[stations.length - 1]!);
  // The body deck belongs to the bonnet/boot, not the occupied cabin. Exact
  // cut stations keep the opening at the glass boundaries without changing
  // the flanks, wheel arches, underfloor or exterior envelope.
  const cabinFrontZ = config.cabin.windshieldBottomZ;
  const cabinRearZ = rearGlassBottomZ(config);
  for (const z of [cabinFrontZ, cabinRearZ]) {
    if (!dense.some(station => Math.abs(station.z - z) < 1e-8)) dense.push(sampleStation(stations, z));
  }
  // A driver door needs exact shut-line stations so the shell opening follows
  // the hinged skin instead of a nearby interpolated quad.
  const driverAccess = config.driverAccess?.side === 'left' ? config.driverAccess : undefined;
  if (driverAccess !== undefined) {
    for (const z of [driverAccess.doorFrontZ, driverAccess.doorRearZ]) {
      if (!dense.some(station => Math.abs(station.z - z) < 1e-8)) dense.push(sampleStation(stations, z));
    }
  }
  dense.sort((a, b) => a.z - b.z);
  const positions: number[] = [];
  const indices: number[] = [];
  const clippedSide = stationHalfWidthAtY;
  for (const rawStation of dense) {
    const station = fitWheelArchStation(config, rawStation);
    const openingY = wheelArchBottom(config, station.z);
    const sideBottomY = openingY > 0 ? Math.min(station.topY - .012, openingY) : station.bottomY;
    const shoulderY = Math.max(station.shoulderY, sideBottomY);
    const bottomHalfWidth = clippedSide(station, sideBottomY);
    const shoulderHalfWidth = clippedSide(station, shoulderY);
    const points = [
      new THREE.Vector3(-station.lowerHalfWidth, station.bottomY, station.z),
      new THREE.Vector3(station.lowerHalfWidth, station.bottomY, station.z),
      new THREE.Vector3(bottomHalfWidth, sideBottomY, station.z),
      new THREE.Vector3(shoulderHalfWidth, shoulderY, station.z),
      new THREE.Vector3(station.topHalfWidth, station.topY, station.z),
      new THREE.Vector3(-station.topHalfWidth, station.topY, station.z),
      new THREE.Vector3(-shoulderHalfWidth, shoulderY, station.z),
      new THREE.Vector3(-bottomHalfWidth, sideBottomY, station.z),
    ];
    if (config.body.design === 'executive') {
      // Eight strips across the deck replace the wide, flat hood edge. The
      // original sides, wheel openings and floor remain on their physical datum.
      const top: THREE.Vector3[] = [];
      for (let i = 1; i < 8; i++) {
        const u = 1 - i / 4;
        top.push(new THREE.Vector3(station.topHalfWidth * u, station.topY + .018 * (1 - u * u), station.z));
      }
      const flankPoint = (side: number, y: number) => new THREE.Vector3(side * clippedSide(station,y),y,station.z);
      // Additional transverse stations round the flanks without scaling the
      // wheel openings, door aperture or the long A6L glasshouse.
      points.splice(7,0,flankPoint(-1,(sideBottomY+shoulderY)/2));
      points.splice(6,0,flankPoint(-1,(shoulderY+station.topY)/2));
      points.splice(5, 0, ...top);
      points.splice(4,0,flankPoint(1,(shoulderY+station.topY)/2));
      points.splice(3,0,flankPoint(1,(sideBottomY+shoulderY)/2));
      for (const point of points) point.z = executiveNoseZ(config, point.x, point.y, point.z);
    }
    for (const point of points) positions.push(point.x, point.y, point.z);
  }
  const executive = config.body.design === 'executive', ringSize = executive ? 19 : 8;
  for (let stationIndex = 0; stationIndex < dense.length - 1; stationIndex += 1) {
    const current = stationIndex * ringSize;
    const next = current + ringSize;
    const inDriverDoor = driverAccess !== undefined &&
      dense[stationIndex]!.z >= driverAccess.doorFrontZ - 1e-8 &&
      dense[stationIndex + 1]!.z <= driverAccess.doorRearZ + 1e-8;
    // The left flank's top/shoulder strips are replaced by the hinged skin.
    // Only those two edges are removed; the sill, floor and roof stay closed.
    const edges = executive ? [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17] : [0, 2, 3, 4, 5, 6];
    for (const edge of edges) {
      if (inDriverDoor && edge >= 14 && edge <= 17) continue;
      if ((executive ? edge >= 6 && edge <= 13 : edge === 4) && dense[stationIndex]!.z >= cabinFrontZ - 1e-8 &&
        dense[stationIndex + 1]!.z <= cabinRearZ + 1e-8) continue;
      const following = edge + 1;
      indices.push(current + edge, current + following, next + following,
        current + edge, next + following, next + edge);
    }
    if (config.body.design === 'executive' && wheelArchBottom(config, dense[stationIndex]!.z) === 0 &&
      wheelArchBottom(config, dense[stationIndex + 1]!.z) === 0) {
      // Close the sill-to-floor return everywhere except the actual tyre openings.
      for (const edge of [1, ringSize - 1]) {
        const following = (edge + 1) % ringSize;
        indices.push(current + edge, current + following, next + following,
          current + edge, next + following, next + edge);
      }
    }
  }
  if (executive) {
    const center = positions.length / 3, y = (dense[0]!.bottomY + dense[0]!.topY) * .5;
    positions.push(0, y, executiveNoseZ(config, 0, y, dense[0]!.z));
    for (let edge = 0; edge < ringSize; edge++) indices.push(center, (edge + 1) % ringSize, edge);
  } else for (let edge = 1; edge < ringSize - 1; edge += 1) indices.push(0, edge + 1, edge);
  const rear = (dense.length - 1) * ringSize;
  for (let edge = 1; edge < ringSize - 1; edge += 1) indices.push(rear, rear + edge, rear + edge + 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
};

const createTaperedPanelGeometry = (
  frontZ: number,
  rearZ: number,
  frontHalfWidth: number,
  rearHalfWidth: number,
  frontY: number,
  rearY: number,
  thickness: number,
): THREE.BufferGeometry => {
  const positions = [
    -frontHalfWidth, frontY, frontZ,
    frontHalfWidth, frontY, frontZ,
    rearHalfWidth, rearY, rearZ,
    -rearHalfWidth, rearY, rearZ,
    -frontHalfWidth, frontY - thickness, frontZ,
    frontHalfWidth, frontY - thickness, frontZ,
    rearHalfWidth, rearY - thickness, rearZ,
    -rearHalfWidth, rearY - thickness, rearZ,
  ];
  const indices = [
    0, 3, 2, 0, 2, 1,
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    3, 7, 6, 3, 6, 2,
    0, 4, 7, 0, 7, 3,
    1, 2, 6, 1, 6, 5,
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
};

const createQuadGeometry = (
  points: readonly [QuadPoint, QuadPoint, QuadPoint, QuadPoint],
  reverse = false,
): THREE.BufferGeometry => {
  const positions = points.flatMap((point) => [point.x, point.y, point.z]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(reverse ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
};

const createMesh = (
  name: string,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  category: string,
): THREE.Mesh => {
  geometry.name = `${name} geometry`;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.userData.vehicleBodyPart = category;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.layers.set(VEHICLE_RENDER_LAYERS.EXTERIOR);
  return mesh;
};

const createBeam = (
  name: string,
  from: THREE.Vector3,
  to: THREE.Vector3,
  radius: number,
  material: THREE.Material,
  category = 'pillar',
): THREE.Mesh => {
  const midpoint = from.clone().add(to).multiplyScalar(0.5);
  const direction = to.clone().sub(from);
  const geometry = new THREE.CylinderGeometry(radius * 0.84, radius, direction.length(), 6);
  const beam = createMesh(name, geometry, material, category);
  beam.position.copy(midpoint);
  beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  return beam;
};

const addSymmetricMeshes = (
  root: THREE.Group,
  name: string,
  geometryFactory: (side: -1 | 1) => THREE.BufferGeometry,
  material: THREE.Material,
  category: string,
): readonly [THREE.Mesh, THREE.Mesh] => {
  const left = createMesh(`Left ${name}`, geometryFactory(-1), material, category);
  const right = createMesh(`Right ${name}`, geometryFactory(1), material, category);
  root.add(left, right);
  return [left, right];
};

const addWheelArchFlares = (
  root: THREE.Group,
  config: VehicleVisualConfig,
  material: THREE.Material,
): void => {
  const sport = config.body.profile === 'sport-coupe';
  const tube = config.body.design === 'executive' ? .016 : sport ? 0.047 : 0.038;
  const archRadius = config.body.wheelArchCenterY === undefined
    ? config.wheelRadius * (sport ? 1.17 : 1.13)
    : wheelArch(config).radius + tube;
  const x = bodyHalfWidth(config) - tube - 0.006;
  const axleZ = config.wheelBase * 0.5;
  for (const side of [-1, 1] as const) {
    for (const axle of [-1, 1] as const) {
      const geometry = new THREE.TorusGeometry(archRadius, tube, 6, 18, Math.PI);
      geometry.rotateY(Math.PI / 2);
      const mesh = createMesh(
        `${side < 0 ? 'Left' : 'Right'} ${axle < 0 ? 'front' : 'rear'} wheel-arch flare`,
        geometry,
        material,
        'wheel-arch',
      );
      mesh.position.set(side * x, wheelArch(config).centerY, axle * axleZ);
      root.add(mesh);
    }
  }
  if (config.body.design === 'executive') {
    // Dark upper wheel-house returns prevent the background showing through
    // the clearance gap. One merged mesh; the wheel centres remain fully open.
    const positions: number[] = [], indices: number[] = [];
    const inner = config.wheelRadius * .97, outer = wheelArch(config).radius + .025;
    for (const side of [-1, 1]) for (const axle of [-1, 1]) {
      const track = axle < 0 ? config.dimensions.frontTrackWidth : config.dimensions.rearTrackWidth;
      const x = side * (track * .5 - config.dimensions.wheelWidth * .5 - .006), base = positions.length / 3;
      for (let i = 0; i <= 24; i++) {
        const angle = i / 24 * Math.PI;
        for (const radius of [inner, outer]) positions.push(x, wheelArch(config).centerY + Math.sin(angle) * radius,
          axle * axleZ + Math.cos(angle) * radius);
        if (i < 24) { const a = base + i * 2; indices.push(a, a + 1, a + 3, a, a + 3, a + 2); }
      }
    }
    const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices); geometry.computeVertexNormals();
    const lining = new THREE.MeshStandardMaterial({ color: 0x090b0e, roughness: 1, side: THREE.DoubleSide });
    root.add(createMesh('Executive merged upper wheel-house liners', geometry, lining, 'wheel-well'));
  }
};

const addCabinGlazingAndPillars = (
  root: THREE.Group,
  config: VehicleVisualConfig,
  materials: ExteriorMaterials,
): void => {
  const { body, cabin } = config;
  const sport = body.profile === 'sport-coupe';
  const side = cabin.width * 0.5 + 0.018;
  const topHalfWidth = body.roofWidth * 0.5 - 0.045;
  const windscreenBottomHalfWidth = cabin.width * 0.5 - 0.025;
  const glassBottomZ = rearGlassBottomZ(config);
  const rearGlassTopZ = body.design === undefined ? sport ? .62 : .79 : roofRearZ(config) - .05;
  const rearGlassBottomY = body.design === undefined ? sport ? .73 : .82 : body.trunkDeckY + .035;
  const rearGlassTopY = cabin.roofY - 0.055;

  const frontBottomLeft = new THREE.Vector3(-windscreenBottomHalfWidth, cabin.windshieldBottomY, cabin.windshieldBottomZ);
  const frontBottomRight = new THREE.Vector3(windscreenBottomHalfWidth, cabin.windshieldBottomY, cabin.windshieldBottomZ);
  const frontTopLeft = new THREE.Vector3(-topHalfWidth, cabin.windshieldTopY, cabin.windshieldTopZ);
  const frontTopRight = new THREE.Vector3(topHalfWidth, cabin.windshieldTopY, cabin.windshieldTopZ);
  const windshield = createMesh(
    'Exterior front windshield',
    createQuadGeometry([
      frontBottomLeft,
      frontBottomRight,
      frontTopRight,
      frontTopLeft,
    ], true),
    config.windowGlass ? Object.assign(materials.glass.clone(), { opacity: config.windowGlass.windshieldOpacity }) : materials.glass,
    'glass',
  );
  windshield.castShadow = false;
  windshield.renderOrder = 2;
  root.add(windshield);

  const rearBottomLeft = new THREE.Vector3(-windscreenBottomHalfWidth * 0.95, rearGlassBottomY, glassBottomZ);
  const rearBottomRight = new THREE.Vector3(windscreenBottomHalfWidth * 0.95, rearGlassBottomY, glassBottomZ);
  const rearTopLeft = new THREE.Vector3(-topHalfWidth, rearGlassTopY, rearGlassTopZ);
  const rearTopRight = new THREE.Vector3(topHalfWidth, rearGlassTopY, rearGlassTopZ);
  const rearWindow = createMesh(
    'Exterior rear window',
    createQuadGeometry([
      rearBottomLeft,
      rearBottomRight,
      rearTopRight,
      rearTopLeft,
    ]),
    materials.glass,
    'glass',
  );
  rearWindow.castShadow = false;
  rearWindow.renderOrder = 2;
  root.add(rearWindow);

  if (body.design === 'executive') {
    const frontDeck = frontDoorSkinAnchor(config, cabin.windshieldBottomZ - .075);
    const rearDeck = frontDoorSkinAnchor(config, glassBottomZ + .075);
    root.add(createMesh('Executive closed windshield cowl', createQuadGeometry([
      { x: -frontDeck.x, y: frontDeck.y + .008, z: frontDeck.z },
      { x: frontDeck.x, y: frontDeck.y + .008, z: frontDeck.z }, frontBottomRight, frontBottomLeft,
    ], true), materials.paint, 'cowl'));
    root.add(createMesh('Executive closed rear glass deck return', createQuadGeometry([
      rearBottomLeft, rearBottomRight,
      { x: rearDeck.x, y: rearDeck.y + .008, z: rearDeck.z },
      { x: -rearDeck.x, y: rearDeck.y + .008, z: rearDeck.z },
    ], true), materials.paint, 'cowl'));
  }

  for (const direction of [-1, 1] as const) {
    const opening = frontWindowAnchors(config);
    const outwardX = direction * side;
    const frontLow: QuadPoint = {
      x: outwardX,
      y: opening.frontBottomY,
      z: opening.frontBottomZ,
    };
    const frontHigh: QuadPoint = {
      x: direction * topHalfWidth,
      y: opening.frontTopY,
      z: opening.frontTopZ,
    };
    const rearHigh: QuadPoint = {
      x: direction * topHalfWidth,
      y: rearGlassTopY - 0.015,
      z: rearGlassTopZ - 0.015,
    };
    const rearLow: QuadPoint = {
      x: outwardX,
      y: rearGlassBottomY + 0.01,
      z: glassBottomZ - 0.05,
    };
    const beltY = opening.rearBottomY;
    const middleLow = new THREE.Vector3(outwardX, beltY, opening.rearZ);
    const middleHigh = new THREE.Vector3(direction * topHalfWidth,
      opening.rearTopY, opening.rearTopZ);
    const frontMiddleLow = middleLow.clone();
    const frontMiddleHigh = middleHigh.clone();
    const rearMiddleLow = middleLow.clone();
    const rearMiddleHigh = middleHigh.clone();
    frontMiddleLow.z -= 0.022;
    frontMiddleHigh.z -= 0.022;
    rearMiddleLow.z += 0.022;
    rearMiddleHigh.z += 0.022;
    // The driver window is owned by the hinged door on authored vehicles.
    const driverDoorWindow = config.driverAccess?.side === 'left' && direction < 0;
    const frontWindow = driverDoorWindow ? null : createMesh(
      `${direction < 0 ? 'Left' : 'Right'} front side window`,
      createQuadGeometry([frontLow, frontHigh, frontMiddleHigh, frontMiddleLow], direction < 0),
      materials.glass, 'glass',
    );
    const rearSideWindow = createMesh(
      `${direction < 0 ? 'Left' : 'Right'} ${sport ? 'quarter' : 'rear door'} side window`,
      createQuadGeometry([rearMiddleLow, rearMiddleHigh, rearHigh, rearLow], direction < 0),
      materials.glass, 'glass',
    );
    for (const window of [frontWindow, rearSideWindow]) {
      if (window === null) continue;
      window.castShadow = false;
      window.renderOrder = 2;
    }
    if (frontWindow !== null) root.add(frontWindow);
    root.add(rearSideWindow);

    root.add(
      createMesh(
        `${direction < 0 ? 'Left' : 'Right'} A-pillar side skin`,
        createQuadGeometry([
          direction < 0 ? frontBottomLeft : frontBottomRight,
          direction < 0 ? frontTopLeft : frontTopRight,
          frontHigh, frontLow,
        ], direction < 0), materials.paintDark, 'pillar',
      ),
      createBeam(`${direction < 0 ? 'Left' : 'Right'} front window leading frame`,
        new THREE.Vector3(frontLow.x, frontLow.y, frontLow.z),
        new THREE.Vector3(frontHigh.x, frontHigh.y, frontHigh.z), .014,
        body.design === 'executive' ? materials.chrome : materials.trim, 'window-trim'),
      createBeam(`${direction < 0 ? 'Left' : 'Right'} front window upper frame`,
        new THREE.Vector3(frontHigh.x, frontHigh.y, frontHigh.z), frontMiddleHigh,
        .014, body.design === 'executive' ? materials.chrome : materials.trim, 'window-trim'),
      createBeam(
        `${direction < 0 ? 'Left' : 'Right'} A-pillar exterior`,
        direction < 0 ? frontBottomLeft : frontBottomRight,
        direction < 0 ? frontTopLeft : frontTopRight,
        sport ? 0.027 : 0.03,
        materials.paintDark,
      ),
      createBeam(
        `${direction < 0 ? 'Left' : 'Right'} C-pillar exterior`,
        direction < 0 ? rearTopLeft : rearTopRight,
        direction < 0 ? rearBottomLeft : rearBottomRight,
        sport ? 0.075 : 0.085,
        materials.paint,
      ),
    );

    const beltline = driverDoorWindow
      ? createBeam(
        `${direction < 0 ? 'Left' : 'Right'} rear window beltline`,
        new THREE.Vector3(middleLow.x, middleLow.y - 0.015, middleLow.z),
        new THREE.Vector3(rearLow.x, rearLow.y - 0.015, rearLow.z),
        0.018,
        materials.chrome,
        'window-trim',
      )
      : createBeam(
        `${direction < 0 ? 'Left' : 'Right'} window beltline`,
        new THREE.Vector3(outwardX, frontLow.y - 0.015, frontLow.z),
        new THREE.Vector3(outwardX, rearLow.y - 0.015, rearLow.z),
        0.018,
        body.design === 'executive' ? materials.chrome : materials.trim,
        'window-trim',
      );
    root.add(beltline);

    const bPillarZ = pillarBZ(config);
    const upperY = THREE.MathUtils.lerp(cabin.windshieldTopY, rearGlassTopY, 0.52);
    root.add(createBeam(
      `${direction < 0 ? 'Left' : 'Right'} B-pillar exterior`,
      new THREE.Vector3(outwardX, beltY, bPillarZ),
      new THREE.Vector3(direction * topHalfWidth, upperY, bPillarZ - (sport ? 0.06 : 0.02)),
      sport ? 0.027 : 0.038,
      materials.trim,
    ));
    if (config.body.design === 'executive') {
      // Join every window sill to the real tapered door skin, rather than
      // leaving the raised window belt hovering above the open body deck.
      const anchors = [frontLow, frontMiddleLow, rearMiddleLow, rearLow];
      for (let i = driverDoorWindow ? 2 : 1; i < anchors.length; i++) {
        const a = anchors[i - 1]!, b = anchors[i]!;
        const sa = frontDoorSkinAnchor(config, a.z), sb = frontDoorSkinAnchor(config, b.z);
        root.add(createMesh(`${direction < 0 ? 'Left' : 'Right'} sealed window sill ${i}`,
          createQuadGeometry([{ x: direction * sa.x, y: sa.y, z: a.z },
            { x: direction * sb.x, y: sb.y, z: b.z }, b, a], direction > 0), materials.paintDark, 'window-trim'));
      }
      root.add(createMesh(`${direction < 0 ? 'Left' : 'Right'} sealed C-pillar shoulder`,
        createQuadGeometry([rearHigh, rearLow, direction < 0 ? rearBottomLeft : rearBottomRight,
          direction < 0 ? rearTopLeft : rearTopRight], direction > 0), materials.paint, 'pillar'));
      root.add(createBeam(`${direction < 0 ? 'Left' : 'Right'} rear window upper seal`,
        rearMiddleHigh, new THREE.Vector3(rearHigh.x, rearHigh.y, rearHigh.z), .012, materials.chrome, 'window-trim'));
      root.add(createBeam(`${direction < 0 ? 'Left' : 'Right'} chrome quarter-window return`,
        new THREE.Vector3(rearHigh.x, rearHigh.y, rearHigh.z), new THREE.Vector3(rearLow.x, rearLow.y, rearLow.z),
        .012, materials.chrome, 'window-trim'));
      const quarterBottom = new THREE.Vector3().lerpVectors(rearMiddleLow, new THREE.Vector3(rearLow.x, rearLow.y, rearLow.z), .72);
      const quarterTop = new THREE.Vector3().lerpVectors(rearMiddleHigh, new THREE.Vector3(rearHigh.x, rearHigh.y, rearHigh.z), .72);
      root.add(createBeam(`${direction < 0 ? 'Left' : 'Right'} rear quarter-glass divider`,
        quarterBottom, quarterTop, .009, materials.trim, 'window-trim'));
    }
  }
};

const addRoof = (
  root: THREE.Group,
  config: VehicleVisualConfig,
  material: THREE.Material,
): void => {
  const { body, cabin } = config;
  const sport = body.profile === 'sport-coupe';
  const roofFront = cabin.windshieldTopZ - 0.04;
  const roofRear = roofRearZ(config);
  const halfWidth = body.roofWidth * 0.5;
  if (body.design === 'executive') {
    // A small crowned sheet replaces the angular three-section roof. Its edge
    // follows the existing glass/frame anchors; the centre retains rated height.
    const positions: number[] = [], indices: number[] = [];
    const across = 8, along = 6;
    for (let row = 0; row <= along; row++) {
      const t = row / along, z = THREE.MathUtils.lerp(roofFront, roofRear, t);
      const edgeY = THREE.MathUtils.lerp(cabin.windshieldTopY, cabin.roofY - .055, t);
      // C8 A6L reference is 1.475m; height is measured on the loaded ground
      // datum rather than accidentally subtracting stance a second time.
      const crownY = 1.475 - (config.staticBodyOffsetY ?? 0) - .035 * (2 * t - 1) ** 2;
      const width = halfWidth - .045 + .045 * Math.sin(Math.PI * t);
      for (let column = 0; column <= across; column++) {
        const u = column / across * 2 - 1;
        positions.push(u * width, THREE.MathUtils.lerp(crownY, edgeY, u * u), z);
        if (row < along && column < across) {
          const a = row * (across + 1) + column, b = a + across + 1;
          indices.push(a, b, b + 1, a, b + 1, a + 1);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)); geometry.setIndex(indices); geometry.computeVertexNormals();
    root.add(createMesh('Sedan roof outer shell', geometry, material, 'roof'));
    return;
  }
  const stations: BodyStation[] = [
    {
      z: roofFront,
      bottomY: cabin.roofY - 0.062,
      lowerHalfWidth: halfWidth * 0.88,
      shoulderY: cabin.roofY - 0.025,
      shoulderHalfWidth: halfWidth,
      topY: cabin.roofY + 0.012,
      topHalfWidth: halfWidth * 0.82,
    },
    {
      z: body.roofCenterZ,
      bottomY: cabin.roofY - 0.055,
      lowerHalfWidth: halfWidth * 0.92,
      shoulderY: cabin.roofY - 0.01,
      shoulderHalfWidth: halfWidth,
      topY: cabin.roofY + (body.design === 'formal' ? .02 : sport ? .028 : .035),
      topHalfWidth: halfWidth * 0.8,
    },
    {
      z: roofRear,
      bottomY: cabin.roofY - 0.075,
      lowerHalfWidth: halfWidth * 0.84,
      shoulderY: cabin.roofY - 0.035,
      shoulderHalfWidth: halfWidth * 0.93,
      topY: cabin.roofY,
      topHalfWidth: halfWidth * 0.75,
    },
  ];
  root.add(createMesh(
    sport ? 'Fastback roof outer shell' : 'Sedan roof outer shell',
    createLoftGeometry(stations),
    material,
    'roof',
  ));
};

const addSedanDetails = (
  root: THREE.Group,
  config: VehicleVisualConfig,
  materials: ExteriorMaterials,
  executiveMap?: THREE.Texture,
): void => {
  const halfLength = bodyHalfLength(config);
  const halfWidth = bodyHalfWidth(config);
  const hoodFront = config.body.design === undefined ? -halfLength + .24
    : Math.max(-halfLength + .18, config.cabin.windshieldBottomZ - .1 - config.body.hoodLength);
  const hoodRear = config.cabin.windshieldBottomZ - 0.1;
  const executiveDeck = (front: boolean): THREE.BufferGeometry => {
    const positions: number[] = [], indices: number[] = [], stations = createSedanStations(config);
    const start = front ? -halfLength : rearGlassBottomZ(config) + .025, end = front ? hoodRear : halfLength;
    const zs = [...new Set([start, end, ...stations.filter(s => s.z > start && s.z < end).map(s => s.z),
      ...Array.from({ length: 11 }, (_, i) => THREE.MathUtils.lerp(start, end, (i + 1) / 12))])].sort((a, b) => a - b);
    const across = 8;
    for (let row = 0; row < zs.length; row++) {
      const z = zs[row]!;
      const station = fitWheelArchStation(config, sampleStation(stations, z));
      for (let col = 0; col <= across; col++) {
        const u = col / across * 2 - 1, x = station.topHalfWidth * u * .985;
        const y = station.topY + .018 * (1 - u * u) + .002;
        positions.push(x, y, executiveNoseZ(config, x, y, z));
        if (row < zs.length - 1 && col < across) {
          const a = row * (across + 1) + col, b = a + across + 1;
          indices.push(a, b, b + 1, a, b + 1, a + 1);
        }
      }
    }
    const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices); geometry.computeVertexNormals(); return geometry;
  };
  root.add(createMesh(
    'Sedan sculpted bonnet',
    config.body.design === 'executive' ? executiveDeck(true) : createTaperedPanelGeometry(
      hoodFront,
      hoodRear,
      wheelSafeDeckHalfWidth(config, halfWidth * .86, true),
      wheelSafeDeckHalfWidth(config, halfWidth * .91, true),
      config.body.hoodTopY - 0.055,
      config.body.hoodTopY + 0.025,
      0.045,
    ),
    materials.paint,
    'hood',
  ));

  root.add(createMesh(
    'Sedan boot lid',
    config.body.design === 'executive' ? executiveDeck(false) : createTaperedPanelGeometry(
      config.body.design === undefined ? 1.06 : rearGlassBottomZ(config) + .025,
      halfLength - 0.14,
      wheelSafeDeckHalfWidth(config, halfWidth * .87, false),
      wheelSafeDeckHalfWidth(config, halfWidth * .82, false),
      config.body.trunkDeckY + 0.025,
      config.body.trunkDeckY - 0.015,
      0.048,
    ),
    materials.paint,
    'trunk',
  ));

  if (config.body.design !== undefined) {
    addAutomaticFascia(root, config, materials, executiveMap);
  } else {
  const grille = createMesh(
    'Sedan chrome framed grille',
    new THREE.CapsuleGeometry(0.095, 0.48, 4, 12),
    materials.trim,
    'grille',
  );
  grille.rotation.z = Math.PI / 2;
  grille.scale.set(1, 1.1, 0.08);
  grille.position.set(0, 0.47, -halfLength - 0.006);
  root.add(grille);

  for (const x of [-0.55, 0.55]) {
    const headlamp = createMesh(
      `${x < 0 ? 'Left' : 'Right'} swept sedan headlamp`,
      createQuadGeometry([
        { x: x - 0.215, y: 0.575, z: -halfLength - 0.009 },
        { x: x + 0.215, y: 0.575, z: -halfLength - 0.009 },
        { x: x + 0.18, y: 0.695, z: -halfLength + 0.006 },
        { x: x - 0.19, y: 0.67, z: -halfLength + 0.006 },
      ], true),
      materials.lamp,
      'headlamp',
    );
    headlamp.castShadow = false;
    root.add(headlamp);

    const tailLamp = createMesh(
      `${x < 0 ? 'Left' : 'Right'} sedan tail lamp`,
      createQuadGeometry([
        { x: x - 0.22, y: 0.62, z: halfLength + 0.009 },
        { x: x + 0.22, y: 0.62, z: halfLength + 0.009 },
        { x: x + 0.2, y: 0.75, z: halfLength + 0.005 },
        { x: x - 0.19, y: 0.76, z: halfLength + 0.005 },
      ]),
      materials.rearLamp,
      'tail-lamp',
    );
    tailLamp.castShadow = false;
    root.add(tailLamp);
  }
  }

  // Quiet brightwork and panel breaks make the family car read as a real
  // four-door saloon without adding expensive high-resolution geometry.
  for (const side of [-1, 1] as const) {
    const sideX = side * (halfWidth - 0.008);
    for (const z of [config.body.design === undefined ? .3 : pillarBZ(config),
      config.body.design === undefined ? 1.015 : rearGlassBottomZ(config) - .055]) {
      const sideStation = sampleStation(createSedanStations(config), z);
      const lowerX = side * stationHalfWidthAtY(sideStation, 0.39);
      const gapTopY = config.body.design === 'executive' ? config.cabin.windshieldBottomY - .045 : .78;
      const upperX = side * stationHalfWidthAtY(sideStation, gapTopY);
      root.add(createBeam(
        `${side < 0 ? 'Left' : 'Right'} sedan door shut line`,
        new THREE.Vector3(lowerX, 0.39, z + 0.02),
        new THREE.Vector3(upperX, gapTopY, z - 0.015),
        config.body.design === 'executive' ? .0016 : .008,
        materials.trim,
        'panel-gap',
      ));
    }
    root.add(createBeam(
      `${side < 0 ? 'Left' : 'Right'} sedan lower chrome strip`,
      new THREE.Vector3(sideX, 0.42, -0.83),
      new THREE.Vector3(sideX, 0.43, 1.03),
      0.008,
      materials.chrome,
      'brightwork',
    ));
  }
};

const sampleStation = (stations: readonly BodyStation[], z: number): BodyStation => {
  const index = stations.findIndex((station) => station.z >= z);
  if (index <= 0) return stations[Math.max(0, index)] ?? stations[stations.length - 1]!;
  const from = stations[index - 1]!;
  const to = stations[index]!;
  const t = (z - from.z) / (to.z - from.z);
  return {
    z, bottomY: THREE.MathUtils.lerp(from.bottomY, to.bottomY, t),
    lowerHalfWidth: THREE.MathUtils.lerp(from.lowerHalfWidth, to.lowerHalfWidth, t),
    shoulderY: THREE.MathUtils.lerp(from.shoulderY, to.shoulderY, t),
    shoulderHalfWidth: THREE.MathUtils.lerp(from.shoulderHalfWidth, to.shoulderHalfWidth, t),
    topY: THREE.MathUtils.lerp(from.topY, to.topY, t),
    topHalfWidth: THREE.MathUtils.lerp(from.topHalfWidth, to.topHalfWidth, t),
  };
};

/** A few silhouette-defining surfaces, not badges or cosmetic model clutter. */
const addAutomaticFascia = (root: THREE.Group, config: VehicleVisualConfig, materials: ExteriorMaterials, executiveMap?: THREE.Texture): void => {
  const theme = config.body.design!;
  const halfLength = bodyHalfLength(config);
  const halfWidth = bodyHalfWidth(config);
  const face = (name: string, points: readonly (readonly [number, number])[], z: number,
    material: THREE.Material, category: string, front: boolean): THREE.Mesh => {
    const shape = new THREE.Shape(); shape.moveTo(points[0]![0], points[0]![1]);
    points.slice(1).forEach(([x, y]) => shape.lineTo(x, y)); shape.closePath();
    const geometry = new THREE.ShapeGeometry(shape);
    if (front) geometry.rotateY(Math.PI);
    geometry.translate(0, 0, z);
    const mesh = createMesh(name, geometry, material, category); root.add(mesh); return mesh;
  };
  if (theme === 'electric-fastback') {
    face('Electric closed nose fascia', [[-.61,.60],[.61,.60],[.55,.44],[-.55,.44]], -halfLength-.003, materials.paint, 'body', true);
    face('Electric low cooling slot', [[-.47,.34],[.47,.34],[.47,.30],[-.47,.30]], -halfLength-.005, materials.trim, 'grille', true);
    for (const sign of [-1, 1]) {
      const x = sign * halfWidth * .72;
      face('Electric slim headlamp', [[x-.17,.66],[x+.17,.66],[x+.13,.70],[x-.13,.70]], -halfLength-.006, materials.chrome, 'headlamp', true);
      face('Electric slim tail lamp', [[x-.18,.70],[x+.18,.70],[x+.16,.75],[x-.16,.75]], halfLength+.004, materials.rearLamp, 'tail-lamp', false);
    }
    return;
  }
  if (theme === 'executive') {
    addExecutiveFascia(root, config, executiveMap!);
  } else if (theme === 'flow') {
    face('Flow tapered shield grille', [[-.48,.55],[.48,.55],[.41,.36],[.24,.30],[-.24,.30],[-.41,.36]],
      -halfLength-.006, materials.trim, 'grille', true);
  } else if (theme === 'formal') {
    face('Formal horizontal grille', [[-.50,.60],[.50,.60],[.50,.44],[-.50,.44]],
      -halfLength-.006, materials.trim, 'grille', true);
    for (const y of [.47,.52,.57]) face('Horizontal grille bar', [[-.48,y],[.48,y],[.48,y+.012],[-.48,y+.012]],
      -halfLength-.007, materials.chrome, 'grille', true);
  } else {
    face('Comfort trapezoid grille', [[-.45,.60],[.45,.60],[.30,.33],[-.30,.33]],
      -halfLength-.006, materials.trim, 'grille', true);
    for (const sign of [-1,1]) face('Comfort V grille surround', [[sign*.47,.62],[sign*.43,.62],[sign*.28,.35],[sign*.32,.35]],
      -halfLength-.007, materials.chrome, 'grille', true);
  }
  for (const sign of [-1,1] as const) {
    if (theme === 'executive') {
      materials.lamp.map = executiveMap!; materials.lamp.color.set(0xffffff); materials.lamp.roughness = .18;
      materials.rearLamp.map = executiveMap!; materials.rearLamp.color.set(0xffffff); materials.rearLamp.roughness = .21;
      const head = createMesh(`${sign < 0 ? 'Left' : 'Right'} swept sedan headlamp`, executiveLampHousing(config, sign, true), materials.lamp, 'headlamp');
      const tail = createMesh(`${sign < 0 ? 'Left' : 'Right'} sedan tail lamp`, executiveLampHousing(config, sign, false), materials.rearLamp, 'tail-lamp');
      head.castShadow = tail.castShadow = false; root.add(head, tail); continue;
    }
    const x = sign * halfWidth * .66;
    const h = theme === 'flow' ? .065 : theme === 'formal' ? .09 : .13;
    const y = theme === 'flow' ? .595 : theme === 'formal' ? .675 : .655;
    const w = theme === 'formal' ? .205 : .225;
    const head = createMesh(`${sign < 0 ? 'Left' : 'Right'} swept sedan headlamp`, createQuadGeometry([
      {x:x-w,y:y-h*.5,z:-halfLength-.008}, {x:x+w,y:y-h*.5,z:-halfLength-.008},
      {x:x+w*.85,y:y+h*.5,z:-halfLength+(theme==='formal'?.025:.24)},
      {x:x-w*.8,y:y+h*(theme==='comfort'?.8:.5),z:-halfLength+.065},
    ],true), materials.lamp,'headlamp'); head.castShadow=false; root.add(head);
    const ty=config.body.trunkDeckY-.11;
    const points: readonly (readonly [number,number])[] = theme === 'flow'
      ? [[x-.22,ty],[x+.22,ty+.015],[x+.17,ty+.078],[x-.19,ty+.07]]
      : theme === 'formal'
        ? [[x-.215,ty],[x+.215,ty],[x+.215,ty+.105],[x-.215,ty+.105]]
        : [[x-.22,ty-.035],[x+.22,ty],[x+.22,ty+.14],[x+.10,ty+.09],[x-.18,ty+.07]];
    const tail=face(`${sign < 0 ? 'Left' : 'Right'} sedan tail lamp`,points,halfLength+.009,materials.rearLamp,'tail-lamp',false);
    tail.castShadow=false;
  }
};

const stationHalfWidthAtY = (station: BodyStation, y: number): number => y <= station.shoulderY
  ? THREE.MathUtils.lerp(station.lowerHalfWidth, station.shoulderHalfWidth,
    Math.sin(THREE.MathUtils.clamp((y - station.bottomY) / (station.shoulderY - station.bottomY), 0, 1)*Math.PI/2))
  : THREE.MathUtils.lerp(station.shoulderHalfWidth, station.topHalfWidth,
    THREE.MathUtils.clamp((y - station.shoulderY) / (station.topY - station.shoulderY), 0, 1)**1.35);

/** Low-resolution panel skins follow the shell exactly and retain real wheel openings. */
const addFlankPanels = (root: THREE.Group, config: VehicleVisualConfig, materials: ExteriorMaterials): void => {
  const sport = config.body.profile === 'sport-coupe';
  const stations = sport ? createSportsStations(config) : createSedanStations(config);
  const sportPanels = [
    ['front fender', -bodyHalfLength(config) + 0.23, -0.79, 'front-fender'],
    ['coupe door', -0.79, 0.64, 'door'],
    ['rear quarter panel and tail corner', 0.64, bodyHalfLength(config) - 0.12, 'rear-quarter'],
  ] as const;
  const sedanPanels = [
    ['front fender', -bodyHalfLength(config) + 0.23, -0.79, 'front-fender'],
    ['front door', -0.79, config.body.design === undefined ? .3 : pillarBZ(config), 'door'],
    ['rear door', config.body.design === undefined ? .3 : pillarBZ(config),
      config.body.design === undefined ? 1.015 : rearGlassBottomZ(config) - .055, 'door'],
    ['rear quarter panel and tail corner', config.body.design === undefined ? 1.015 : rearGlassBottomZ(config) - .055,
      bodyHalfLength(config) - 0.12, 'rear-quarter'],
  ] as const;
  for (const direction of [-1, 1] as const) {
    const driverAccess = direction < 0 && config.driverAccess?.side === 'left'
      ? config.driverAccess : undefined;
    // The driver door's front shut line follows the window/glass anchor, and
    // its skin is built with the hinge instead of this static overlay.
    const panels = sport
      ? sportPanels
      : driverAccess !== undefined
        ? [
          ['front fender', -bodyHalfLength(config) + 0.23, driverAccess.doorFrontZ, 'front-fender'],
          ['rear door', driverAccess.doorRearZ,
            config.body.design === undefined ? 1.015 : rearGlassBottomZ(config) - .055, 'door'],
          ['rear quarter panel and tail corner',
            config.body.design === undefined ? 1.015 : rearGlassBottomZ(config) - .055,
            bodyHalfLength(config) - 0.12, 'rear-quarter'],
        ] as const
        : sedanPanels;
    for (const [name, frontZ, rearZ, category] of panels) {
      const positions: number[] = [];
      const indices: number[] = [];
      const steps = Math.ceil((rearZ - frontZ) / 0.085);
      for (let step = 0; step <= steps; step += 1) {
        const z = THREE.MathUtils.lerp(frontZ, rearZ, step / steps);
        const station = fitWheelArchStation(config, sampleStation(stations, z));
        const archBottom = wheelArchBottom(config, z);
        const bottomY = Math.min(station.topY - 0.012, Math.max(0.35, archBottom));
        const middleY = Math.max(bottomY, station.shoulderY);
        for (const y of [bottomY, middleY, station.topY - 0.008]) {
          positions.push(direction * (stationHalfWidthAtY(station, y) + 0.001), y, z);
        }
      }
      for (let step = 0; step < steps; step += 1) {
        for (let strip = 0; strip < 2; strip += 1) {
          const a = step * 3 + strip;
          const b = a + 1;
          const c = b + 3;
          const d = a + 3;
          indices.push(...(direction > 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c]));
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      geometry.computeBoundingBox();
      root.add(createMesh(`${direction < 0 ? 'Left' : 'Right'} ${name}`, geometry, materials.paint, category));
    }
    for (const handleZ of sport ? [0.43] : [0.13, 0.82]) {
      // The exterior driver handle is parented to the hinged door.
      if (driverAccess !== undefined && handleZ === 0.13) continue;
      const station = sampleStation(stations, handleZ);
      const handle = createMesh(`${direction < 0 ? 'Left' : 'Right'} door handle`,
        new THREE.BoxGeometry(0.018, 0.022, 0.115), config.body.design === 'executive' ? materials.chrome : materials.trim, 'door-handle');
      const handleY = config.body.design === 'executive' ? config.cabin.windshieldBottomY - .075 : .74;
      handle.position.set(direction * (stationHalfWidthAtY(station, handleY) + 0.004), handleY, handleZ);
      root.add(handle);
    }
  }
};

const addSportsDetails = (
  root: THREE.Group,
  config: VehicleVisualConfig,
  materials: ExteriorMaterials,
): void => {
  const halfLength = bodyHalfLength(config);
  const halfWidth = bodyHalfWidth(config);
  root.add(createMesh(
    'Sports power-dome bonnet',
    createTaperedPanelGeometry(
      -halfLength + 0.17,
      config.cabin.windshieldBottomZ - 0.08,
      wheelSafeDeckHalfWidth(config, halfWidth * .83, true),
      wheelSafeDeckHalfWidth(config, halfWidth * .91, true),
      config.body.hoodTopY - 0.115,
      config.body.hoodTopY + 0.028,
      0.038,
    ),
    materials.paint,
    'hood',
  ));
  root.add(createMesh(
    'Sports bonnet centre power bulge',
    createTaperedPanelGeometry(
      -halfLength + 0.34,
      config.cabin.windshieldBottomZ - 0.14,
      0.25,
      0.31,
      config.body.hoodTopY - 0.058,
      config.body.hoodTopY + 0.052,
      0.025,
    ),
    materials.paintDark,
    'hood-contour',
  ));
  root.add(createMesh(
    'Sports short rear deck',
    createTaperedPanelGeometry(
      1.14,
      halfLength - 0.1,
      wheelSafeDeckHalfWidth(config, halfWidth * .87, false),
      wheelSafeDeckHalfWidth(config, halfWidth * .78, false),
      config.body.trunkDeckY + 0.035,
      config.body.trunkDeckY - 0.035,
      0.04,
    ),
    materials.paint,
    'trunk',
  ));

  const centreIntake = createMesh(
    'Sports central front intake',
    new THREE.CapsuleGeometry(0.12, 0.55, 4, 12),
    materials.trim,
    'grille',
  );
  centreIntake.rotation.z = Math.PI / 2;
  centreIntake.scale.set(1, 1.3, 0.075);
  centreIntake.position.set(0, 0.405, -halfLength - 0.008);
  root.add(centreIntake);

  for (const side of [-1, 1] as const) {
    const x = side * 0.62;
    const headlamp = createMesh(
      `${side < 0 ? 'Left' : 'Right'} blade sports headlamp`,
      createQuadGeometry([
        { x: x - 0.2, y: 0.55, z: -halfLength - 0.008 },
        { x: x + 0.2, y: 0.56, z: -halfLength - 0.008 },
        { x: x + 0.17, y: 0.65, z: -halfLength + 0.02 },
        { x: x - 0.14, y: 0.68, z: -halfLength + 0.025 },
      ], true),
      materials.lamp,
      'headlamp',
    );
    headlamp.castShadow = false;
    root.add(headlamp);

    const sideIntake = createMesh(
      `${side < 0 ? 'Left' : 'Right'} sports brake intake`,
      createQuadGeometry([
        { x: x - side * 0.17, y: 0.29, z: -halfLength - 0.01 },
        { x: x + side * 0.17, y: 0.3, z: -halfLength - 0.01 },
        { x: x + side * 0.13, y: 0.45, z: -halfLength + 0.002 },
        { x: x - side * 0.09, y: 0.42, z: -halfLength + 0.002 },
      ], true),
      materials.trim,
      'intake',
    );
    root.add(sideIntake);

    const tailLamp = createMesh(
      `${side < 0 ? 'Left' : 'Right'} sports tail lamp blade`,
      createQuadGeometry([
        { x: x - 0.23, y: 0.58, z: halfLength + 0.008 },
        { x: x + 0.23, y: 0.58, z: halfLength + 0.008 },
        { x: x + 0.2, y: 0.68, z: halfLength + 0.005 },
        { x: x - 0.2, y: 0.7, z: halfLength + 0.005 },
      ]),
      materials.rearLamp,
      'tail-lamp',
    );
    tailLamp.castShadow = false;
    root.add(tailLamp);

    const sillBlade = createMesh(
      `${side < 0 ? 'Left' : 'Right'} sports side blade`,
      createTaperedPanelGeometry(-0.88, 0.91, 0.035, 0.035, 0.31, 0.34, 0.075),
      materials.trim,
      'side-aero',
    );
    sillBlade.position.x = side * (halfWidth - 0.035);
    root.add(sillBlade);
  }

  const splitter = createMesh(
    'Sports front splitter',
    createTaperedPanelGeometry(
      -halfLength - 0.035,
      -halfLength + 0.25,
      halfWidth * 0.94,
      halfWidth * 0.82,
      0.205,
      0.225,
      0.025,
    ),
    materials.trim,
    'aero',
  );
  root.add(splitter);

  const diffuser = createMesh(
    'Sports rear diffuser',
    createTaperedPanelGeometry(
      halfLength - 0.25,
      halfLength + 0.025,
      halfWidth * 0.76,
      halfWidth * 0.88,
      0.24,
      0.22,
      0.07,
    ),
    materials.trim,
    'aero',
  );
  root.add(diffuser);

  const lip = createMesh(
    'Sports integrated ducktail spoiler',
    createTaperedPanelGeometry(
      halfLength - 0.27,
      halfLength - 0.08,
      halfWidth * 0.78,
      halfWidth * 0.75,
      config.body.trunkDeckY + 0.08,
      config.body.trunkDeckY + 0.13,
      0.035,
    ),
    materials.paintDark,
    'aero',
  );
  root.add(lip);

  const exhaustMaterial = materials.chrome;
  for (const x of [-0.58, 0.58]) {
    const exhaust = createMesh(
      `${x < 0 ? 'Left' : 'Right'} sports exhaust outlet`,
      new THREE.CylinderGeometry(0.055, 0.062, 0.12, 12, 1, true),
      exhaustMaterial,
      'exhaust',
    );
    exhaust.rotation.x = Math.PI / 2;
    exhaust.position.set(x, 0.29, halfLength + 0.025);
    root.add(exhaust);
  }
};

const createMaterials = (config: VehicleVisualConfig): ExteriorMaterials => ({
  paint: vehiclePaint(config.body.color),
  paintDark: vehiclePaint(new THREE.Color(config.body.color).multiplyScalar(0.67), { roughness: .39, clearcoat: .3 }),
  trim: new THREE.MeshStandardMaterial({
    color: config.body.trimColor,
    roughness: 0.73,
    metalness: 0.09,
  }),
  glass: vehicleGlass(config.windowGlass?.color ?? (config.body.profile === 'sport-coupe' ? 0x6d8794 : 0x89a8b4),
    config.windowGlass?.windowOpacity ?? (config.body.profile === 'sport-coupe' ? .32 : .25),
    { side: config.windowGlass ? THREE.DoubleSide : THREE.FrontSide }),
  lamp: new THREE.MeshStandardMaterial({
    color: 0xeaf7ff,
    emissive: 0x8ab6ca,
    emissiveIntensity: 0.72,
    roughness: 0.17,
    metalness: 0.1,
  }),
  rearLamp: new THREE.MeshStandardMaterial({
    color: 0xc01828,
    emissive: 0x4d0308,
    emissiveIntensity: 0.68,
    roughness: 0.22,
  }),
  chrome: new THREE.MeshStandardMaterial({
    color: 0xbac1c5,
    roughness: 0.24,
    metalness: 0.82,
  }),
});

const createSedanStations = (config: VehicleVisualConfig): readonly BodyStation[] => {
  const halfLength = bodyHalfLength(config);
  const halfWidth = bodyHalfWidth(config);
  if (config.body.design === 'electric-fastback') {
    return [
      [-halfLength, .43, .63, .82], [-halfLength + .28, .49, .69, .95],
      [-config.wheelBase / 2, .56, .75, 1], [-.91, .60, .76, .985],
      [.40, .63, .815, .985], [config.wheelBase / 2, .61, .83, 1],
      [halfLength - .23, .56, .80, .94], [halfLength, .50, .73, .85],
    ].map(([z, shoulder, top, breadth]) => ({ z: z!, bottomY: config.body.groundClearance,
      lowerHalfWidth: halfWidth * .74, shoulderY: shoulder!, shoulderHalfWidth: halfWidth * breadth!,
      topY: top!, topHalfWidth: halfWidth * breadth! * .92 }));
  }
  if (config.body.profile === 'suv') {
    const floor = config.body.groundClearance;
    const hood = config.body.hoodTopY;
    const belt = config.cabin.windshieldBottomY;
    return [
      [-halfLength, hood - .07, .94], [-halfLength + .20, hood - .02, .98],
      [-config.wheelBase * .5, hood, 1], [config.cabin.windshieldBottomZ - .06, hood, .99],
      [.54, belt - .02, .99], [config.wheelBase * .5, belt, 1],
      [halfLength - .20, config.body.trunkDeckY, .98], [halfLength, config.body.trunkDeckY - .03, .94],
    ].map(([z, topY, width]) => ({ z: z!, bottomY: floor,
      lowerHalfWidth: halfWidth * .78, shoulderY: floor + (topY! - floor) * .60,
      shoulderHalfWidth: halfWidth * width!, topY: topY!, topHalfWidth: halfWidth * .93 }));
  }
  if (config.body.design === 'executive') {
    return [
      { z:-halfLength, bottomY:.23, lowerHalfWidth:halfWidth*.83, shoulderY:.52, shoulderHalfWidth:halfWidth*.96, topY:.775, topHalfWidth:halfWidth*.94 },
      // The short vertical rolls use a few silhouette stations, rather than a
      // thick, box-shaped bonnet/boot sitting above the body.
      { z:-halfLength+.03, bottomY:.225, lowerHalfWidth:halfWidth*.83, shoulderY:.535, shoulderHalfWidth:halfWidth*.968, topY:.812, topHalfWidth:halfWidth*.94 },
      { z:-halfLength+.10, bottomY:.215, lowerHalfWidth:halfWidth*.83, shoulderY:.56, shoulderHalfWidth:halfWidth*.98, topY:.838, topHalfWidth:halfWidth*.94 },
      { z:-halfLength+.20, bottomY:.205, lowerHalfWidth:halfWidth*.83, shoulderY:.585, shoulderHalfWidth:halfWidth*.99, topY:.855, topHalfWidth:halfWidth*.94 },
      { z:-halfLength+.32, bottomY:.20, lowerHalfWidth:halfWidth*.83, shoulderY:.61, shoulderHalfWidth:halfWidth*.995, topY:config.body.hoodTopY, topHalfWidth:halfWidth*.94 },
      { z:-config.wheelBase*.5, bottomY:.20, lowerHalfWidth:halfWidth*.83, shoulderY:.67, shoulderHalfWidth:halfWidth, topY:config.body.hoodTopY, topHalfWidth:halfWidth*.94 },
      { z:config.cabin.windshieldBottomZ-.06, bottomY:.20, lowerHalfWidth:halfWidth*.83, shoulderY:.71, shoulderHalfWidth:halfWidth*.988, topY:config.cabin.windshieldBottomY-.025, topHalfWidth:halfWidth*.93 },
      { z:.54, bottomY:.20, lowerHalfWidth:halfWidth*.83, shoulderY:.71, shoulderHalfWidth:halfWidth*.988, topY:config.cabin.windshieldBottomY-.025, topHalfWidth:halfWidth*.93 },
      { z:config.wheelBase*.5, bottomY:.20, lowerHalfWidth:halfWidth*.83, shoulderY:.69, shoulderHalfWidth:halfWidth, topY:config.body.trunkDeckY, topHalfWidth:halfWidth*.94 },
      { z:halfLength-.32, bottomY:.22, lowerHalfWidth:halfWidth*.83, shoulderY:.63, shoulderHalfWidth:halfWidth*.99, topY:config.body.trunkDeckY, topHalfWidth:halfWidth*.93 },
      { z:halfLength-.15, bottomY:.23, lowerHalfWidth:halfWidth*.83, shoulderY:.60, shoulderHalfWidth:halfWidth*.985, topY:.883, topHalfWidth:halfWidth*.93 },
      { z:halfLength-.06, bottomY:.24, lowerHalfWidth:halfWidth*.83, shoulderY:.565, shoulderHalfWidth:halfWidth*.975, topY:.858, topHalfWidth:halfWidth*.93 },
      { z:halfLength-.02, bottomY:.247, lowerHalfWidth:halfWidth*.83, shoulderY:.535, shoulderHalfWidth:halfWidth*.965, topY:.832, topHalfWidth:halfWidth*.93 },
      { z:halfLength, bottomY:.25, lowerHalfWidth:halfWidth*.83, shoulderY:.52, shoulderHalfWidth:halfWidth*.96, topY:.800, topHalfWidth:halfWidth*.93 },
    ];
  }
  if (config.body.design !== undefined) {
    const formal = config.body.design === 'formal', flow = config.body.design === 'flow';
    const nose = flow ? .60 : formal ? .73 : .72;
    const tail = flow ? .64 : formal ? .72 : .68;
    const endWidth = formal ? .94 : flow ? .82 : .86;
    return [
      {z:-halfLength,bottomY:.23,lowerHalfWidth:halfWidth*(formal?.80:.70),shoulderY:flow?.43:.50,
        shoulderHalfWidth:halfWidth*endWidth,topY:nose,topHalfWidth:halfWidth*(formal?.91:.76)},
      {z:-halfLength+(formal?.19:flow?.30:.40),bottomY:.20,lowerHalfWidth:halfWidth*.74,
        shoulderY:.52,shoulderHalfWidth:halfWidth*.98,topY:nose+.06,topHalfWidth:halfWidth*.91},
      {z:-config.wheelBase*.5,bottomY:.20,lowerHalfWidth:halfWidth*.74,shoulderY:flow?.53:.57,
        shoulderHalfWidth:halfWidth,topY:config.body.hoodTopY-.015,topHalfWidth:halfWidth*.93},
      {z:config.cabin.windshieldBottomZ-.06,bottomY:.20,lowerHalfWidth:halfWidth*.73,shoulderY:formal?.62:.58,
        shoulderHalfWidth:halfWidth*.988,topY:config.body.hoodTopY,topHalfWidth:halfWidth*.91},
      {z:.54,bottomY:.20,lowerHalfWidth:halfWidth*.73,shoulderY:formal?.62:flow?.57:.60,
        shoulderHalfWidth:halfWidth*.988,topY:config.cabin.windshieldBottomY-.025,topHalfWidth:halfWidth*.91},
      {z:config.wheelBase*.5,bottomY:.20,lowerHalfWidth:halfWidth*.74,shoulderY:formal?.59:.55,
        shoulderHalfWidth:halfWidth,topY:config.body.trunkDeckY,topHalfWidth:halfWidth*.92},
      {z:halfLength-(formal?.17:.32),bottomY:.22,lowerHalfWidth:halfWidth*.73,shoulderY:.51,
        shoulderHalfWidth:halfWidth*(formal?.985:.95),topY:tail+.055,topHalfWidth:halfWidth*.87},
      {z:halfLength,bottomY:.25,lowerHalfWidth:halfWidth*(formal?.79:.69),shoulderY:.47,
        shoulderHalfWidth:halfWidth*endWidth,topY:tail,topHalfWidth:halfWidth*(formal?.90:.76)},
    ];
  }
  return [
    { z: -halfLength, bottomY: 0.22, lowerHalfWidth: halfWidth * 0.68, shoulderY: 0.46, shoulderHalfWidth: halfWidth * 0.86, topY: 0.62, topHalfWidth: halfWidth * 0.76 },
    { z: -halfLength + 0.27, bottomY: 0.21, lowerHalfWidth: halfWidth * 0.73, shoulderY: 0.49, shoulderHalfWidth: halfWidth * 0.97, topY: 0.69, topHalfWidth: halfWidth * 0.91 },
    { z: -config.wheelBase * 0.5, bottomY: 0.2, lowerHalfWidth: halfWidth * 0.73, shoulderY: 0.54, shoulderHalfWidth: halfWidth, topY: 0.75, topHalfWidth: halfWidth * 0.93 },
    { z: config.cabin.windshieldBottomZ - 0.06, bottomY: 0.2, lowerHalfWidth: halfWidth * 0.72, shoulderY: 0.57, shoulderHalfWidth: halfWidth * 0.988, topY: config.body.hoodTopY, topHalfWidth: halfWidth * 0.91 },
    { z: 0.54, bottomY: 0.2, lowerHalfWidth: halfWidth * 0.72, shoulderY: 0.58, shoulderHalfWidth: halfWidth * 0.985, topY: 0.8, topHalfWidth: halfWidth * 0.91 },
    { z: config.wheelBase * 0.5, bottomY: 0.2, lowerHalfWidth: halfWidth * 0.73, shoulderY: 0.55, shoulderHalfWidth: halfWidth, topY: 0.77, topHalfWidth: halfWidth * 0.92 },
    { z: halfLength - 0.2, bottomY: 0.22, lowerHalfWidth: halfWidth * 0.73, shoulderY: 0.5, shoulderHalfWidth: halfWidth * 0.96, topY: 0.72, topHalfWidth: halfWidth * 0.84 },
    { z: halfLength, bottomY: 0.25, lowerHalfWidth: halfWidth * 0.67, shoulderY: 0.45, shoulderHalfWidth: halfWidth * 0.87, topY: 0.65, topHalfWidth: halfWidth * 0.76 },
  ];
};

const createSportsStations = (config: VehicleVisualConfig): readonly BodyStation[] => {
  if (config.body.design === 'mid-supercar') return createMidSupercarStations(config);
  const halfLength = bodyHalfLength(config);
  const halfWidth = bodyHalfWidth(config);
  return [
    { z: -halfLength, bottomY: 0.19, lowerHalfWidth: halfWidth * 0.73, shoulderY: 0.39, shoulderHalfWidth: halfWidth * 0.9, topY: 0.51, topHalfWidth: halfWidth * 0.72 },
    { z: -halfLength + 0.3, bottomY: 0.18, lowerHalfWidth: halfWidth * 0.77, shoulderY: 0.44, shoulderHalfWidth: halfWidth, topY: 0.61, topHalfWidth: halfWidth * 0.89 },
    { z: -config.wheelBase * 0.5, bottomY: 0.18, lowerHalfWidth: halfWidth * 0.75, shoulderY: 0.52, shoulderHalfWidth: halfWidth, topY: 0.67, topHalfWidth: halfWidth * 0.9 },
    { z: config.cabin.windshieldBottomZ - 0.05, bottomY: 0.18, lowerHalfWidth: halfWidth * 0.73, shoulderY: 0.55, shoulderHalfWidth: halfWidth, topY: config.body.hoodTopY, topHalfWidth: halfWidth * 0.89 },
    { z: 0.54, bottomY: 0.18, lowerHalfWidth: halfWidth * 0.73, shoulderY: 0.56, shoulderHalfWidth: halfWidth, topY: 0.73, topHalfWidth: halfWidth * 0.9 },
    { z: config.wheelBase * 0.5, bottomY: 0.18, lowerHalfWidth: halfWidth * 0.76, shoulderY: 0.54, shoulderHalfWidth: halfWidth, topY: 0.69, topHalfWidth: halfWidth * 0.91 },
    { z: halfLength - 0.2, bottomY: 0.2, lowerHalfWidth: halfWidth * 0.76, shoulderY: 0.48, shoulderHalfWidth: halfWidth * 0.97, topY: 0.62, topHalfWidth: halfWidth * 0.84 },
    { z: halfLength, bottomY: 0.23, lowerHalfWidth: halfWidth * 0.7, shoulderY: 0.42, shoulderHalfWidth: halfWidth * 0.89, topY: 0.57, topHalfWidth: halfWidth * 0.75 },
  ];
};

/** Independent cab-forward mid-engine loft; shared mesh utilities only. */
const createMidSupercarStations = (config: VehicleVisualConfig): readonly BodyStation[] => {
  const w = bodyHalfWidth(config), end = bodyHalfLength(config);
  return [
    [-end, .36, .46, .72], [-end + .24, .44, .55, .91],
    [-config.wheelBase / 2, .54, .72, 1], [config.cabin.windshieldBottomZ, .55, .66, .94],
    [-.15, .57, .71, .94], [.55, .61, .78, 1],
    [config.wheelBase / 2, .61, .82, 1], [end - .25, .57, .75, .97], [end, .49, .68, .88],
  ].map(([z, shoulder, top, breadth]) => ({ z: z!, bottomY: config.body.groundClearance,
    lowerHalfWidth: w * .75, shoulderY: shoulder!, shoulderHalfWidth: w * breadth!,
    topY: top!, topHalfWidth: w * breadth! * .9 }));
};

const addMidSupercarDetails = (root: THREE.Group, config: VehicleVisualConfig, m: ExteriorMaterials): void => {
  const end = bodyHalfLength(config), w = bodyHalfWidth(config);
  root.add(createMesh('Supercar short low nose bonnet', createTaperedPanelGeometry(-end + .19,
    config.cabin.windshieldBottomZ - .04, .54, .60, .51, .665, .025), m.paint, 'hood'));
  root.add(createMesh('Mid-engine glazed engine cover', createTaperedPanelGeometry(.55, 1.69,
    .49, .54, .78, .76, .014), m.glass, 'engine-cover'));
  for (const side of [-1, 1]) {
    const intake = createMesh('Mid-engine side intake', createQuadGeometry([
      { x: side * w * .96, y: .43, z: .42 }, { x: side * w * .98, y: .48, z: .94 },
      { x: side * w * .97, y: .72, z: .85 }, { x: side * w * .94, y: .65, z: .46 },
    ], side < 0), m.trim, 'intake'); root.add(intake);
    const head = createMesh('Supercar swept vertical headlamp', createQuadGeometry([
      { x: side * .68, y: .51, z: -end + .08 }, { x: side * .82, y: .54, z: -end + .16 },
      { x: side * .79, y: .72, z: -1.53 }, { x: side * .69, y: .69, z: -1.61 },
    ], side < 0), m.lamp, 'headlamp'); root.add(head);
    const tail = createMesh('Supercar circular rear lamp', new THREE.CylinderGeometry(.065, .065, .018, 20), m.rearLamp, 'tail-lamp');
    tail.rotation.x = Math.PI / 2; tail.position.set(side * .72, .64, end - .006); root.add(tail);
    const noseIntake = createMesh('Supercar front intake', new THREE.BoxGeometry(.44, .10, .012), m.trim, 'grille');
    noseIntake.position.set(side * .38, .34, -end + .004); root.add(noseIntake);
  }
  const tray = createMesh('Supercar sealed underside', new THREE.BoxGeometry(1.20, .015, config.dimensions.length - .14), m.trim, 'underbody');
  tray.position.set(0, config.body.groundClearance + .008, 0); root.add(tray);
  const diffuser = createMesh('Supercar rear diffuser', new THREE.BoxGeometry(1.40, .12, .19), m.trim, 'diffuser');
  diffuser.position.set(0, .20, end - .10); root.add(diffuser);
  for (const x of [-.09, 0, .09]) {
    const pipe = createMesh('Supercar triple exhaust outlet', new THREE.CylinderGeometry(.033, .033, .08, 12), m.chrome, 'exhaust');
    pipe.rotation.x = Math.PI / 2; pipe.position.set(x, .35, end + .017); root.add(pipe);
  }
};

const addSUVDetails = (root: THREE.Group, config: VehicleVisualConfig, materials: ExteriorMaterials): void => {
  const halfLength = bodyHalfLength(config), halfWidth = bodyHalfWidth(config);
  const face = (name: string, y: number, height: number, width: number, front: boolean,
    material: THREE.Material, category: string, x = 0): void => {
    const z = (front ? -1 : 1) * (halfLength + .007);
    root.add(createMesh(name, createQuadGeometry([
      { x: x - width * .5, y: y - height * .5, z }, { x: x + width * .5, y: y - height * .5, z },
      { x: x + width * .5, y: y + height * .5, z }, { x: x - width * .5, y: y + height * .5, z },
    ], front), material, category));
  };
  root.add(createMesh('SUV broad bonnet', createTaperedPanelGeometry(-halfLength + .18,
    config.cabin.windshieldBottomZ - .10, wheelSafeDeckHalfWidth(config, halfWidth * .88, true),
    wheelSafeDeckHalfWidth(config, halfWidth * .92, true), config.body.hoodTopY - .04,
    config.body.hoodTopY + .02, .045), materials.paint, 'hood'));
  face('SUV broad grille', config.body.hoodTopY - .27, .31, 1.16, true, materials.trim, 'grille');
  for (let index = 0; index < 4; index++) face('SUV horizontal grille bar',
    config.body.hoodTopY - .38 + index * .07, .014, 1.13, true, materials.chrome, 'brightwork');
  face('SUV upright tailgate', config.body.trunkDeckY - .325, .65, halfWidth * 1.85, false, materials.paint, 'tailgate');
  for (const side of [-1, 1]) {
    face(`${side < 0 ? 'Left' : 'Right'} SUV headlamp`, config.body.hoodTopY - .16,
      .105, .35, true, materials.lamp, 'headlamp', side * .745);
    face(`${side < 0 ? 'Left' : 'Right'} SUV tail lamp`, config.body.trunkDeckY - .12,
      .115, .40, false, materials.rearLamp, 'tail-lamp', side * .71);
  }
  face('SUV front lower bumper', config.body.groundClearance + .14, .25, 1.79, true, materials.trim, 'bumper');
  face('SUV rear lower bumper', config.body.groundClearance + .14, .25, 1.79, false, materials.trim, 'bumper');
};

/**
 * Splits the authored driver door out of the executive shell. The lower skin,
 * exterior handle, front beltline, sill return and window glass share one
 * A-pillar hinge; the glass mount is a child so it can slide into the door.
 */
const addAuthoredDriverDoor = (
  root: THREE.Group,
  config: VehicleVisualConfig,
  materials: ExteriorMaterials,
): void => {
  const access = config.driverAccess;
  if (access === undefined || access.side !== 'left') return;
  const { doorFrontZ, doorRearZ } = access;
  const stations = createSedanStations(config);
  const hingeSkin = frontDoorSkinAnchor(config, doorFrontZ);
  const hingePosition = new THREE.Vector3(-hingeSkin.x, hingeSkin.y, doorFrontZ);

  const hinge = new THREE.Group();
  hinge.name = 'Driver door hinge';
  hinge.position.copy(hingePosition);
  hinge.userData.vehiclePart = 'driver-door-hinge';
  hinge.userData.driverDoorOpenAngle = access.openAngleRadians;
  const door = new THREE.Group();
  door.name = 'Driver door';
  door.userData.vehiclePart = 'driver-door';
  hinge.add(door);

  // Outer skin: same station loft as the static flank panel, but with the
  // complete sill-to-beltline height so it closes the shell opening.
  const positions: number[] = [];
  const indices: number[] = [];
  const steps = Math.max(1, Math.ceil((doorRearZ - doorFrontZ) / 0.085));
  for (let step = 0; step <= steps; step += 1) {
    const z = THREE.MathUtils.lerp(doorFrontZ, doorRearZ, step / steps);
    const station = fitWheelArchStation(config, sampleStation(stations, z));
    const archBottom = wheelArchBottom(config, z);
    const bottomY = Math.min(station.topY - 0.012, Math.max(station.bottomY, archBottom));
    const middleY = Math.max(bottomY, station.shoulderY);
    for (const y of [bottomY,(bottomY+middleY)/2,middleY,(middleY+station.topY)/2, station.topY - 0.008]) {
      positions.push(-(stationHalfWidthAtY(station, y) + 0.001) - hingePosition.x,
        y - hingePosition.y, z - hingePosition.z);
    }
  }
  for (let step = 0; step < steps; step += 1) {
    for (let strip = 0; strip < 4; strip += 1) {
      const a = step * 5 + strip;
      const b = a + 1;
      const c = b + 5;
      const d = a + 5;
      indices.push(a, c, b, a, d, c);
    }
  }
  const skinGeometry = new THREE.BufferGeometry();
  skinGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  skinGeometry.setIndex(indices);
  skinGeometry.computeVertexNormals();
  skinGeometry.computeBoundingBox();
  door.add(createMesh('Driver door outer skin', skinGeometry, materials.paint, 'door'));

  // One continuous glass pane. The lower edge sits slightly outboard in the
  // door slot and the upper edge follows the roof tumblehome; the belt clip
  // hides the portion inside the door so it cannot intersect the card/armrest.
  const opening = frontWindowAnchors(config);
  const side = config.cabin.width * .5 + .018;
  const topHalfWidth = config.body.roofWidth * .5 - .045;
  const glassOutboard = .028;
  const glassLowerX = -(side + glassOutboard);
  const frontLow = new THREE.Vector3(glassLowerX, opening.frontBottomY, opening.frontBottomZ);
  const frontHigh = new THREE.Vector3(-topHalfWidth, opening.frontTopY, opening.frontTopZ);
  const frontMiddleHigh = new THREE.Vector3(-topHalfWidth, opening.rearTopY, opening.rearTopZ - .022);
  const frontMiddleLow = new THREE.Vector3(glassLowerX, opening.rearBottomY, opening.rearZ - .022);
  const local = (point: THREE.Vector3): QuadPoint => ({
    x: point.x - hingePosition.x, y: point.y - hingePosition.y, z: point.z - hingePosition.z,
  });
  const glassMaterial = materials.glass.clone();
  glassMaterial.name = 'Driver window belt-clipped glass';
  glassMaterial.clipShadows = false;
  const clipPlaneLocal = new THREE.Plane(new THREE.Vector3(0, 1, 0),
    -((opening.frontBottomY + .0016) - hingePosition.y));
  const clipPlane = clipPlaneLocal.clone();
  glassMaterial.clippingPlanes = [clipPlane];
  const glass = createMesh('Driver window glass', createQuadGeometry([
    local(frontLow), local(frontHigh), local(frontMiddleHigh), local(frontMiddleLow),
  ], true), glassMaterial, 'glass');
  glass.castShadow = false;
  glass.renderOrder = 2;
  const windowMount = new THREE.Group();
  windowMount.name = 'Driver window glass mount';
  windowMount.userData.vehiclePart = 'driver-window';
  windowMount.userData.driverWindowClipPlane = clipPlane;
  windowMount.userData.driverWindowClipPlaneLocal = clipPlaneLocal;
  windowMount.userData.driverWindowTravel = access.windowTravelDistance;
  windowMount.add(glass);
  door.add(windowMount);

  // Front half of the chrome beltline and the sill return travel with the door.
  door.add(createBeam('Driver door beltline',
    new THREE.Vector3(-side, frontLow.y - .015, frontLow.z).sub(hingePosition),
    new THREE.Vector3(-side, frontMiddleLow.y - .015, frontMiddleLow.z).sub(hingePosition),
    .018, materials.chrome, 'window-trim'));
  const sillA = frontDoorSkinAnchor(config, frontLow.z);
  const sillB = frontDoorSkinAnchor(config, frontMiddleLow.z);
  // Preserve the side/window identity when this return moves onto the door.
  door.add(createMesh('Left sealed window sill 1', createQuadGeometry([
    { x: -sillA.x - hingePosition.x, y: sillA.y - hingePosition.y, z: frontLow.z - hingePosition.z },
    { x: -sillB.x - hingePosition.x, y: sillB.y - hingePosition.y, z: frontMiddleLow.z - hingePosition.z },
    { x: -side - hingePosition.x, y: opening.frontBottomY - hingePosition.y, z: frontMiddleLow.z - hingePosition.z },
    { x: -side - hingePosition.x, y: opening.frontBottomY - hingePosition.y, z: frontLow.z - hingePosition.z },
  ], false), materials.paintDark, 'window-trim'));

  const handleZ = 0.13;
  const handleY = config.cabin.windshieldBottomY - .075;
  const handleStation = sampleStation(stations, handleZ);
  const handle = createMesh('Driver door handle',
    new THREE.BoxGeometry(0.018, 0.022, 0.115), materials.chrome, 'door-handle');
  handle.position.set(-(stationHalfWidthAtY(handleStation, handleY) + 0.004) - hingePosition.x,
    handleY - hingePosition.y, handleZ - hingePosition.z);
  door.add(handle);

  root.add(hinge);
  root.userData.driverDoorHinge = hinge;
};

/** Lightweight complete exterior, authored from the shared SI vehicle envelope. */
export function buildVehicleExterior(
  root: THREE.Group,
  config: VehicleVisualConfig,
  assets?: VehicleAssetRegistry,
): void {
  if (config.body.design === 'golf-gti') { buildGolfGTIExterior(root, config, assets); return; }
  if (buildRefinedVehicleExterior(root, config)) return;
  const sport = config.body.profile === 'sport-coupe';
  const materials = createMaterials(config);
  const executiveMap = config.body.design === 'executive' ? executiveSurfaceMap(config, assets) : undefined;
  if (config.body.design === 'executive') {
    materials.paint.roughness = .23; materials.paint.metalness = .62;
    materials.paintDark.color.copy(materials.paint.color).multiplyScalar(.87);
    materials.paintDark.roughness = .28;
    // Deep privacy tint with a little specular sheen; still transparent.
    materials.glass.roughness = .08; materials.glass.metalness = .12;
    materials.lamp.color.set(0x141b23); materials.lamp.emissiveIntensity = 0;
    materials.rearLamp.color.set(0x3b1018); materials.rearLamp.emissiveIntensity = 0;
  }
  root.userData.vehicleProfile = config.body.profile;

  root.add(createMesh(
    sport ? 'Low-poly sports body shell' : config.body.profile === 'suv' ? 'Low-poly SUV body shell' : 'Low-poly sedan body shell',
    createBodyGeometry(sport ? createSportsStations(config) : createSedanStations(config), config),
    materials.paint,
    'main-shell',
  ));

  const halfLength = bodyHalfLength(config);
  const halfWidth = bodyHalfWidth(config);
  if (config.body.design === 'executive' || config.body.profile === 'suv') {
    const panel = (name: string, width: number, length: number, z: number): void => {
      const mesh = createMesh(name, new THREE.BoxGeometry(width, .018, length), materials.trim, 'underbody');
      mesh.position.set(0, config.body.groundClearance + .015, z); root.add(mesh);
    };
    // Main floor remains between tyre inner faces; end trays stop before tyre swept volumes.
    panel(config.body.profile === 'suv' ? 'SUV sealed chassis underside' : 'Executive sealed chassis underside', config.dimensions.frontTrackWidth - config.dimensions.wheelWidth - .08,
      config.dimensions.length - .12, 0);
    panel(config.body.profile === 'suv' ? 'SUV front undertray' : 'Executive front undertray', config.dimensions.width * .82, .50, -halfLength + .32);
    panel(config.body.profile === 'suv' ? 'SUV rear undertray' : 'Executive rear undertray', config.dimensions.width * .82, .50, halfLength - .32);
  }
  const formal = config.body.design === 'formal' || config.body.design === 'executive', comfort = config.body.design === 'comfort';
  const bumperLowerWidth = formal ? .86 : comfort ? .80 : .77;
  const bumperUpperY = formal ? .57 : comfort ? .55 : sport ? .47 : .52;
  root.add(
    createMesh(
      'Front bumper fascia',
      createQuadGeometry([
        { x: -halfWidth * bumperLowerWidth, y: sport ? 0.22 : 0.25, z: -halfLength - 0.004 },
        { x: halfWidth * bumperLowerWidth, y: sport ? 0.22 : 0.25, z: -halfLength - 0.004 },
        { x: halfWidth * (formal ? .94 : .88), y: bumperUpperY, z: -halfLength + 0.006 },
        { x: -halfWidth * (formal ? .94 : .88), y: bumperUpperY, z: -halfLength + 0.006 },
      ], true),
      materials.paintDark,
      'bumper',
    ),
    createMesh(
      'Rear bumper fascia',
      createQuadGeometry([
        { x: -halfWidth * (formal ? .86 : .78), y: sport ? 0.23 : 0.26, z: halfLength + 0.004 },
        { x: halfWidth * (formal ? .86 : .78), y: sport ? 0.23 : 0.26, z: halfLength + 0.004 },
        { x: halfWidth * (formal ? .94 : .88), y: sport ? 0.48 : comfort ? .55 : .51, z: halfLength - 0.006 },
        { x: -halfWidth * (formal ? .94 : .88), y: sport ? 0.48 : comfort ? .55 : .51, z: halfLength - 0.006 },
      ]),
      materials.paintDark,
      'bumper',
    ),
  );
  addRoof(root, config, materials.paint);
  addCabinGlazingAndPillars(root, config, materials);
  addWheelArchFlares(root, config, materials.paintDark);
  addFlankPanels(root, config, materials);
  addAuthoredDriverDoor(root, config, materials);

  if (config.body.design === 'mid-supercar') addMidSupercarDetails(root, config, materials);
  else if (sport) addSportsDetails(root, config, materials);
  else if (config.body.profile === 'suv') addSUVDetails(root, config, materials);
  else addSedanDetails(root, config, materials, executiveMap);

  const [leftSill, rightSill] = addSymmetricMeshes(
    root,
    'rocker sill',
    () => createTaperedPanelGeometry(-0.94, 1.04, 0.04, 0.04, 0.3, 0.32, 0.1),
    sport ? materials.trim : materials.paintDark,
    'sill',
  );
  leftSill.position.set(-bodyHalfWidth(config) + 0.035, config.body.profile === 'suv' ? config.body.sillY - .31 : 0, 0);
  rightSill.position.set(bodyHalfWidth(config) - 0.035, config.body.profile === 'suv' ? config.body.sillY - .31 : 0, 0);
  if (config.body.design === 'executive') root.traverse(object => {
    if (!(object instanceof THREE.Mesh) || !['bumper', 'headlamp', 'front-fender', 'underbody'].includes(object.userData.vehicleBodyPart)) return;
    const positions = object.geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) positions.setZ(i,
      executiveNoseZ(config, positions.getX(i) + object.position.x, positions.getY(i) + object.position.y,
        positions.getZ(i) + object.position.z) - object.position.z);
    object.geometry.computeVertexNormals(); object.geometry.computeBoundingBox();
  });
}
