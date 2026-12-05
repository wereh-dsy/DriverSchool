import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { localWheelPositions, VEHICLE_WHEEL_IDS, type VehicleWheelId } from '../VehicleDimensions';
import { beam, mesh, polygon, path } from './BMW530Geometry';
import { buildXT5Canopy, xt5BeltX as beltX, xt5BeltY as beltY, xt5HatchGlassBase, xt5WindshieldBase } from './CadillacXT52027Canopy';
import { exteriorMirrorHousing } from './ExteriorMirrorGeometry';
import { surfaceGrid, surfaceRounded } from './SurfaceVehicleGeometry';
import { tyreDetailTexture } from './TyreDetailTexture';
import { vehicleGlass, vehiclePaint } from './VehicleMaterials';
import type { Vector3Tuple as Point, VehicleVisualConfig } from './VehicleVisualConfig';

const mix = T.MathUtils.lerp;
const sides = [-1, 1] as const;
type Side = typeof sides[number];
type Profile = readonly (readonly [number, number])[];

function at(profile: Profile, z: number): number {
  for (let i = 1; i < profile.length; i++) {
    const [before, from] = profile[i - 1]!;
    const [after, to] = profile[i]!;
    if (z <= after) return mix(from, to, T.MathUtils.clamp((z - before) / (after - before), 0, 1));
  }
  return profile[profile.length - 1]![1];
}

/** Modelled crest in the shield's local XY plane, facing +Z. */
export function buildXT5Crest(): T.Group {
  const badge = new T.Group();
  badge.name = 'XT5 Cadillac shield crest';
  const shield = (halfWidth: number, top: number, base: number, z: number): Point[] => [
    [-halfWidth, top, z], [halfWidth, top, z], [halfWidth * .79, base * .39, z],
    [halfWidth * .48, base * .80, z], [0, base, z], [-halfWidth * .48, base * .80, z], [-halfWidth * .79, base * .39, z],
  ];
  const chrome = new T.MeshStandardMaterial({ color: 0xc1c6cc, metalness: .76, roughness: .22, side: T.DoubleSide });
  const backing = new T.MeshStandardMaterial({ color: 0x13161a, roughness: .33, side: T.DoubleSide });
  badge.add(polygon('Silver shield rim', shield(.037, .018, -.024, 0), chrome),
    polygon('Enamel shield interior', shield(.033, .014, -.020, .0006), backing));
  for (const [column, color] of [0xa9233e, 0xc9b16c, 0xa5c1df, 0xc3c8cf].entries()) {
    const tiles = ([[0, .009, .060], [1, .001, .057], [2, -.007, .046], [3, -.014, .026]] as const)
      .map(([row, y, width]) => new T.PlaneGeometry(width / 4 - .0014, .0051)
        .translate(width * ((column + .5) / 4 - .5) * (row % 2 ? -1 : 1), y, .0012));
    badge.add(mesh('Crest enamel', mergeGeometries(tiles)!,
      new T.MeshStandardMaterial({ color, roughness: .32, metalness: .25, side: T.DoubleSide })));
    tiles.forEach(tile => tile.dispose());
  }
  return badge;
}

/** The showroom has no live mirror cameras or folding actuators. */
export function buildXT5ShowroomMirrors(root: T.Group, config: VehicleVisualConfig): void {
  const cap = vehiclePaint(0x17191c, { roughness: .25, clearcoat: .52, side: T.DoubleSide });
  const base = new T.MeshStandardMaterial({ color: 0x22262b, roughness: .49 });
  const glass = new T.MeshStandardMaterial({ color: 0x51606a, metalness: .85, roughness: .18 });
  for (const mirror of [config.leftMirrorTransform, config.rightMirrorTransform]) {
    const [width, height] = mirror.size;
    const assembly = new T.Group(); assembly.name = 'XT5 showroom side mirror';
    assembly.position.set(...mirror.position); assembly.rotation.set(...mirror.rotation);
    const shell = mesh('XT5 satin side mirror cap', exteriorMirrorHousing(width + .030, height + .028, mirror.housingDepth), cap);
    shell.position.z = -mirror.housingDepth * .5;
    assembly.add(shell, surfaceRounded('XT5 static side mirror glass', [width, height, .004], [0, 0, 0], glass, .014));
    root.add(assembly, beam('XT5 door mirror stem', mirror.mountPosition!, mirror.position, .023, base));
  }
}

export function buildCadillacXT52027Exterior(root: T.Group, config: VehicleVisualConfig): void {
  const { dimensions: d, body } = config;
  const center = config.collisionDimensions.centerOffsetZ ?? 0;
  // Fascia surfaces sit behind the bumper envelope to allow for trim and optics.
  const front = center - d.length / 2 + .045, rear = center + d.length / 2 - .044;
  const paint = vehiclePaint(body.color, { roughness: .39, clearcoat: .29, clearcoatRoughness: .36, side: T.DoubleSide });
  const dark = new T.MeshStandardMaterial({ color: 0x111519, roughness: .76, side: T.DoubleSide });
  const gloss = new T.MeshStandardMaterial({ color: 0x161a1e, roughness: .25, metalness: .23, side: T.DoubleSide });
  const satin = new T.MeshStandardMaterial({ color: 0x868d94, roughness: .31, metalness: .72, side: T.DoubleSide });
  const archTrim = vehiclePaint(body.color, { roughness: .56, metalness: .23, clearcoat: .08, side: T.DoubleSide });
  archTrim.color.multiplyScalar(.72);
  const red = new T.MeshStandardMaterial({ color: 0x551823, roughness: .24, metalness: .18, side: T.DoubleSide });
  const optic = new T.MeshStandardMaterial({ color: 0x222b33, roughness: .24, metalness: .34, side: T.DoubleSide });
  const glass = vehicleGlass(config.windowGlass!.color, config.windowGlass!.windowOpacity);
  const privacy = vehicleGlass(0x20292f, .72, { roughness: .18 });
  const windshield = vehicleGlass(config.windowGlass!.color, config.windowGlass!.windshieldOpacity);
  const roofGlass = new T.MeshPhysicalMaterial({ color: 0x171f25, metalness: .42, clearcoat: .8, roughness: .22, side: T.DoubleSide });
  const maximumWidth = d.width / 2;
  const rc = body.wheelArchCenterY ?? d.wheelRadius;
  const archRadius = d.wheelRadius + body.wheelArchClearance;
  const archHalf = archRadius + .018;
  function opening(z: number): number {
    const distance = Math.min(Math.abs(z + d.wheelBase / 2), Math.abs(z - d.wheelBase / 2));
    const t = T.MathUtils.clamp(distance / archHalf, 0, 1);
    return body.sillY + (rc + archRadius - body.sillY) * Math.sqrt(1 - t * t);
  }
  function sideAt(side: Side, z: number, y: number, proud = 0): Point {
    const t = T.MathUtils.clamp((y - body.sillY) / (beltY(z) - body.sillY), 0, 1);
    const flare = .025 * Math.exp(-((Math.abs(z) - d.wheelBase / 2) ** 2) / .18);
    const doorScallop = .041 * Math.exp(-((t - .525) ** 2) / .036) * Math.exp(-(z ** 2) / 1.30);
    const shoulder = .043 * Math.sin(Math.PI * T.MathUtils.smoothstep(t, .68, 1));
    const flank = (maximumWidth - .040 + flare - beltX(z)) * Math.sin(Math.PI * t) ** 1.25
      + shoulder - doorScallop - .046 * (1 - t) ** 3;
    return [side * Math.min(maximumWidth, beltX(z) + flank + proud), y, z];
  }
  function face(isFront: boolean, a: number, y: number, proud = 0): Point {
    const z = isFront ? front : rear;
    const corner = Math.abs(a) ** 5;
    const hatchSweep = isFront ? 0 : Math.max(0, y - beltY(z)) * .25;
    const fasciaSculpt = isFront ? .031 * Math.exp(-((y - .67) ** 2) / .018) * Math.exp(-((Math.abs(a) - .76) ** 2) / .02)
      - .019 * Math.sin(Math.PI * T.MathUtils.clamp((y - .3) / .71, 0, 1)) : 0;
    return [sideAt(1, z, y)[0] * a, y, z + (isFront ? 1 : -1) * (.153 * corner - proud) - hatchSweep + fasciaSculpt];
  }
  const frontCorner = front + .153, rearCorner = rear - .153;
  const sideSurface = (side: Side, u: number, y: number, proud = 0): Point => {
    const z = mix(frontCorner, rearCorner, u);
    const edgeBlend = Math.max(1 - u / .085, (u - .915) / .085, 0) ** 2;
    const [x] = sideAt(side, z, y, proud);
    return [mix(x, sideAt(side, u < .5 ? front : rear, y, proud)[0], edgeBlend), y, z];
  };
  for (const side of sides) {
    root.add(surfaceGrid('XT5 sculpted fenders and stamped doors', 142, 13, (u, v) => {
      const z = mix(frontCorner, rearCorner, u);
      const shoulder = mix(beltY(z), beltY(u < .5 ? front : rear), Math.max(1 - u / .085, (u - .915) / .085, 0) ** 2);
      return sideSurface(side, u, mix(opening(z), shoulder, v));
    }, paint));
    root.add(surfaceGrid('XT5 satin arch moulding and rocker edge', 142, 3, (u, v) => {
      const z = mix(frontCorner, rearCorner, u);
      return sideSurface(side, u, opening(z) + .040 * v, .0025 + .004 * Math.sin(Math.PI * v));
    }, archTrim));
    root.add(surfaceGrid('XT5 rocker return', 142, 2, (u, v) => {
      const z = mix(frontCorner, rearCorner, u);
      const [x, y] = sideSurface(side, u, opening(z), .0025);
      return [x - side * .066 * v, y - .016 * v, z];
    }, dark));
    for (const axleZ of [-d.wheelBase / 2, d.wheelBase / 2]) {
      root.add(surfaceGrid('XT5 moulded inner wheelhouse', 30, 5, (u, v) => {
        const z = axleZ + archHalf * (2 * u - 1), y = opening(z) + .005;
        const [x] = sideSurface(side, (z - frontCorner) / (rearCorner - frontCorner), y);
        return [mix(x - side * .013, side * .648, v), y + .046 * Math.sin(Math.PI * v), z];
      }, dark), surfaceGrid('XT5 wheelhouse inner bulkhead', 22, 2, (u, v) => {
        const z = axleZ + archHalf * (2 * u - 1);
        return [side * (axleZ > 0 ? .753 : .648), mix(body.groundClearance, opening(z) + .010, v), z];
      }, dark));
    }
    for (const anchor of [-.924, .187, 1.25]) {
      root.add(surfaceGrid('XT5 curved door shut seam', 22, 2, (u, v) => {
        const z = anchor + .044 * Math.sin(Math.PI * u) + (u - .5) * .027 + (v - .5) * .0035;
        return sideAt(side, z, mix(Math.max(body.sillY + .051, opening(z) + .028), beltY(z) - .002, u), .0020);
      }, dark));
    }
    root.add(surfaceGrid('XT5 lower door satin brightwork', 36, 3, (u, v) => {
      const z = mix(-.94, .955, u), cap = Math.sin(Math.PI * u) ** .38;
      return sideAt(side, z, .397 + cap * .019 * v, .003 + cap * .006 * Math.sin(Math.PI * v));
    }, satin));
    for (const z of [.053, .992]) {
      const y = beltY(z) - .142, [x] = sideAt(side, z, y, .005);
      root.add(surfaceRounded('XT5 conventional pull handle pocket', [.012, .038, .176], [x, y, z], gloss, .012),
        surfaceRounded('XT5 body-colour pull handle', [.025, .024, .149], [x + side * .008, y + .003, z], paint, .009));
    }
  }

  buildXT5Canopy(root, { paint, glass, privacy, windshield, roofGlass, black: gloss });
  root.add(surfaceGrid('XT5 tailgate upper deck', 8, 16, (u, v) => {
    const a = 2 * v - 1;
    const end = face(false, a, beltY(rear));
    const base = xt5HatchGlassBase(a);
    return [mix(base[0], end[0], u), mix(base[1], end[1], u), mix(base[2], end[2], u)];
  }, paint));
  root.add(surfaceRounded('XT5 visor-style rear roof spoiler', [1.395, .037, .205], [0, 1.560, 1.972], gloss, .015));
  root.add(surfaceGrid('XT5 hood with twin bonnet creases', 26, 32, (u, v) => {
    const a = 2 * v - 1, x = Math.abs(a), start = face(true, a, beltY(front)), end = xt5WindshieldBase(a);
    const edgeZ = mix(frontCorner, -1.073, u), boundU = (edgeZ - frontCorner) / (rearCorner - frontCorner);
    const frontBlend = Math.max(0, 1 - boundU / .085) ** 2;
    const shoulderY = mix(beltY(edgeZ), beltY(front), frontBlend);
    const [shoulderX] = sideSurface(1, boundU, shoulderY);
    const archWidth = shoulderX - mix(face(true, 1, beltY(front))[0], xt5WindshieldBase(1)[0], u);
    const archHeight = shoulderY - mix(beltY(front), beltY(-1.073), u);
    const crease = Math.max(0, 1 - Math.abs(x - .66) / .15);
    const bulge = Math.sin(Math.PI * u) * (.061 * (1 - x ** 4) + .015 * crease);
    return [mix(start[0], end[0], u) + a * archWidth,
      mix(start[1], end[1], u) + x ** 3 * archHeight + bulge, mix(start[2], end[2], u)];
  }, paint));

  for (const isFront of [true, false]) {
    const z = isFront ? front : rear;
    root.add(surfaceGrid('XT5 painted bumper fascia', 15, 30,
      (u, v) => face(isFront, 2 * v - 1, mix(.326, beltY(z), u)), paint),
    surfaceGrid('XT5 dark lower bumper valance', 6, 32,
      (u, v) => face(isFront, 2 * v - 1, mix(body.sillY, .366, u), .003), dark),
    surfaceGrid('XT5 bumper underside return', 3, 22, (u, v) => {
      const edge = face(isFront, 2 * v - 1, body.sillY);
      return [edge[0] * mix(1, .89, u), mix(edge[1], body.groundClearance, u), edge[2] + (isFront ? .16 : -.16) * u];
    }, dark));
  }

  type Mark = readonly [number, number];
  const lamp = (name: string, frontFace: boolean, points: readonly Mark[], radius: number,
    material: T.Material, depth: number, key?: string) => {
    const route = new T.CatmullRomCurve3(points.map(([x, y]) => new T.Vector3(x * .89, y, 0)), false, 'centripetal');
    const lens = surfaceGrid(name, Math.max(3, points.length * 5), 3, (u, v) => {
      const p = route.getPoint(u), tangent = route.getTangent(u), offset = (2 * v - 1) * radius;
      return face(frontFace, T.MathUtils.clamp((p.x - tangent.y * offset) / .89, -.998, .998),
        p.y + tangent.x * offset, depth + radius * .16 * Math.sin(Math.PI * v));
    }, material);
    if (key) lens.userData.lightingKey = key;
    lens.castShadow = false;
    root.add(lens);
  };
  const grille: readonly Mark[] = [[-.659, .976], [-.516, 1.010], [0, .999], [.516, 1.010], [.659, .976],
    [.573, .688], [.427, .610], [0, .590], [-.427, .610], [-.573, .688]];
  root.add(surfaceGrid('XT5 shield-shaped black grille', 18, 25, (u, v) => {
    const y = mix(.590, 1.010, u);
    const span = at([[.590, 0], [.610, .427], [.688, .573], [.976, .659], [1.010, .516]], y);
    const a = (2 * v - 1) * span;
    const topDip = .010 * Math.max(0, u - .90) * 10 * (1 - Math.min(1, Math.abs(a) / .516));
    return face(true, a, y - topDip, .009);
  }, dark),
    path('XT5 dark chrome shield bezel', grille.map(([x, y]) => face(true, x, y, .018)), .009, satin, true));
  const grilleTrim: T.BufferGeometry[] = [];
  for (let row = 0; row < 13; row++) {
    const y = .620 + row * .027, limit = Math.min(.62, .39 + row * .023);
    for (let x = -limit + (row % 2) * .027; x < limit; x += .055) {
      const [gx, gy, gz] = face(true, x, y, .016);
      const mark = new T.PlaneGeometry(.026, .010);
      mark.rotateZ(.26);
      mark.translate(gx, gy, gz);
      grilleTrim.push(mark);
    }
  }
  root.add(mesh('XT5 patterned grille inserts', mergeGeometries(grilleTrim)!, gloss));
  grilleTrim.forEach(g => g.dispose());
  root.add(surfaceGrid('XT5 lower cooling inlet', 5, 20, (u, v) =>
    face(true, (v * 2 - 1) * mix(.55, .62, u), mix(.391, .505, u), .010), gloss));
  for (const side of sides) root.add(surfaceGrid('XT5 angled sport valance insert', 19, 5, (u, v) => {
    const a = side * mix(.44, .981, u);
    const low = .303 + .064 * T.MathUtils.smoothstep(u, .60, 1);
    const high = low + .041 + .102 * Math.sin(Math.PI * u) ** 1.5;
    return face(true, a, mix(low, high, v), .016 + .008 * Math.sin(Math.PI * v));
  }, gloss));
  for (const side of sides) {
    const signal = side < 0 ? 'left' : 'right';
    const marks = (points: readonly Mark[]): Mark[] => points.map(([x, y]) => [side * x, y]);
    const drl = marks([[.661, .980], [.821, .993], [.967, 1.017], [.950, .932], [.920, .680]]);
    lamp('XT5 split vertical signature smoked housing', true, drl, .026, optic, .026);
    lamp('XT5 white upper-to-vertical signature', true, drl, .009, optic, .052, 'position');
    lamp('XT5 amber direction indicator', true, marks([[.689, .961], [.837, .973], [.941, .988]]), .007, optic, .053, signal);
    lamp('XT5 SlimLine inset matrix projector housing', true, marks([[.862, .911], [.858, .688]]), .027, gloss, .022);
    for (const y of [.884, .846, .808, .770, .732, .694]) {
      lamp('XT5 stacked matrix projector', true, marks([[.851, y], [.875, y]]), .008, optic, .050, 'head');
    }
    const tail = marks([[.643, 1.099], [.868, 1.116], [.972, 1.264], [.959, 1.090], [.934, .780]]);
    lamp('XT5 red vertical rear housing', false, tail, .029, red, .030);
    lamp('XT5 vertical red light guide', false, tail, .011, red, .059, 'tail');
    lamp('XT5 rear stop strip', false, marks([[.933, 1.227], [.922, 1.100], [.912, .885]]), .008, red, .057, 'brake');
    lamp('XT5 rear amber turn segment', false, marks([[.711, 1.079], [.850, 1.092]]), .007, optic, .059, signal);
    lamp('XT5 reverse segment', false, marks([[.706, .934], [.842, .941]]), .008, optic, .026, 'reverse');
    lamp('XT5 rear red reflector', false, marks([[.745, .456], [.882, .461]]), .012, red, .019);
    lamp('XT5 rear fog optic', false, marks([[.756, .452], [.839, .455]]), .006, red, .032, 'fogRear');
    const [x, y, z] = face(false, side * .697, .322, .012);
    root.add(surfaceRounded('XT5 satin rectangular tailpipe finisher', [.240, .067, .056], [x, y, z], satin, .012),
      surfaceRounded('XT5 exhaust opening', [.197, .043, .012], [x, y, z + .030], gloss, .009));
  }
  lamp('XT5 satin tailgate cross trim', false, [[-.654, 1.080], [0, 1.049], [.654, 1.080]], .009, satin, .029);
  const stop = surfaceRounded('XT5 spoiler centre stop lamp', [.332, .013, .012], [0, 1.540, 2.123], red, .004);
  stop.userData.lightingKey = 'brake'; root.add(stop);
  for (const isFront of [true, false]) {
    const badge = buildXT5Crest();
    badge.position.set(...face(isFront, 0, isFront ? .886 : .992, .030));
    if (isFront) badge.rotateY(Math.PI);
    root.add(badge);
  }
  root.add(surfaceRounded('XT5 recessed registration mount', [.360, .136, .009], [0, .806, rear + .012], gloss, .011));
}

export function buildCadillacXT52027Wheels(root: T.Group, config: VehicleVisualConfig) {
  const pivots = {} as Record<VehicleWheelId, T.Group>, wheels: T.Mesh[] = [];
  const { wheelRadius: radius, wheelWidth: width } = config.dimensions;
  const rimRadius = 21 * .0254 / 2;
  const rubber = new T.MeshStandardMaterial({ map: tyreDetailTexture(width, 0x18191b), roughness: .95 });
  const graphite = new T.MeshStandardMaterial({ color: 0x1d2024, metalness: .56, roughness: .34, side: T.DoubleSide });
  const silver = new T.MeshStandardMaterial({ color: 0xa1a8af, metalness: .78, roughness: .29, side: T.DoubleSide });
  const steel = new T.MeshStandardMaterial({ color: 0x777c82, metalness: .74, roughness: .46 });
  const red = new T.MeshStandardMaterial({ color: 0xa21523, metalness: .26, roughness: .32 });
  const profile = [[rimRadius, -.40], [rimRadius + .040, -.50], [radius - .026, -.48], [radius - .009, -.43],
    [radius, -.33], [radius, .33], [radius - .009, .43], [radius - .026, .48],
    [rimRadius + .040, .50], [rimRadius, .40], [rimRadius, -.40]] as const;
  const tyre = new T.LatheGeometry(profile.map(([r, x]) => new T.Vector2(r, x * width)), 48);
  tyre.rotateZ(Math.PI / 2);
  const positions = localWheelPositions(config.dimensions);
  for (const id of VEHICLE_WHEEL_IDS) {
    const p = positions[id], side = Math.sign(p.x), front = id.startsWith('front'), face = side * width * .424;
    const pivot = new T.Group(); pivot.name = `${id} XT5 wheel pivot`; pivot.userData.wheelId = id;
    pivot.position.set(p.x, p.y - (config.staticBodyOffsetY ?? 0), p.z);
    const wheel = mesh('XT5 265/45 R21 tyre', tyre, rubber);
    pivot.add(wheel); root.add(pivot); pivots[id] = pivot; wheels.push(wheel);
    const rim = mesh('XT5 21-inch machined rim lip', new T.TorusGeometry(rimRadius + .002, .008, 8, 48), silver);
    rim.rotateY(Math.PI / 2); rim.position.x = face;
    const discRadius = front ? .189 : .169;
    const disc = mesh('XT5 ventilated brake disc', new T.CylinderGeometry(discRadius, discRadius, .017, 32), steel);
    disc.rotateZ(Math.PI / 2); disc.position.x = face - side * .061;
    const hub = mesh('XT5 dark alloy centre cap', new T.CylinderGeometry(.055, .055, .025, 26), graphite);
    hub.rotateZ(Math.PI / 2); hub.position.x = face;
    wheel.add(rim, disc, hub);
    const backs: T.BufferGeometry[] = [], machined: T.BufferGeometry[] = [];
    const faceGeometry = (outline: readonly (readonly [number, number])[], angle: number, offset: number) => {
      const shape = new T.Shape(outline.map(p => new T.Vector2(...p)));
      const geometry = new T.ShapeGeometry(shape);
      geometry.rotateY(Math.PI / 2); geometry.rotateX(angle); geometry.translate(offset, 0, 0);
      return geometry;
    };
    for (let i = 0; i < 6; i++) {
      const angle = 2 * Math.PI * i / 6;
      backs.push(faceGeometry([[-.020, .049], [-.049, .180], [-.088, .251], [-.058, .266], [.057, .266],
        [.087, .251], [.044, .180], [.021, .049]], angle, face - side * .013));
      for (const sign of sides) {
        const edge = [[.005, .052], [.016, .148], [.032, .207], [.049, .251], [.070, .263], [.040, .267],
          [.018, .236], [.006, .172], [-.003, .059]] as const;
        machined.push(faceGeometry(edge.map(([u, v]) => [u * sign, v]), angle, face - side * .002));
      }
    }
    const backing = mergeGeometries(backs)!, bright = mergeGeometries(machined)!;
    wheel.add(mesh('XT5 shaped gloss spoke webs', backing, graphite), mesh('XT5 split-spoke machined faces', bright, silver));
    [...backs, ...machined].forEach(g => g.dispose());
    const caliper = surfaceRounded(front ? 'XT5 red six-piston front caliper' : 'XT5 rear brake caliper',
      [.049, .080, front ? .153 : .098], [face - side * .041, discRadius - .007, -.026], front ? red : graphite, .015);
    pivot.add(caliper);
  }
  return { pivots, wheels };
}
