import * as T from 'three';
import { mesh } from './BMW530Geometry';
import { surfaceRounded } from './SurfaceVehicleGeometry';
import { xt5Legend } from './CadillacXT52027CabinMaterials';
import type { Cockpit } from './Cockpit';
import crestUrl from './assets/xt5/steering-crest.png';

/** The wide, continuous control bridge sits behind the padded horn, rather than framing each wing. */
export function buildXT5SteeringWheel(root: Cockpit, grain: T.Texture, backlight: T.MeshStandardMaterial): void {
  const c = root.config, wheel = root.steeringWheelRotationGroup, column = root.steeringWheelBase;
  column.position.set(...c.steeringWheelPosition); column.rotation.set(...c.steeringWheelRotation);
  const leather = new T.MeshStandardMaterial({ color: 0x151517, roughness: .57, bumpMap: grain, bumpScale: .00022 });
  const piano = new T.MeshPhysicalMaterial({ color: 0x08090b, roughness: .20, metalness: .10, clearcoat: .65 });
  const satin = new T.MeshStandardMaterial({ color: 0x9c9ea0, metalness: .78, roughness: .30 });
  const rear = new T.MeshStandardMaterial({ color: 0x171719, roughness: .76 });
  const rim = new T.CatmullRomCurve3(Array.from({ length: 16 }, (_, i) => {
    const a = i / 16 * Math.PI * 2, x = Math.sin(a), y = Math.cos(a);
    return new T.Vector3(x * c.steeringWheelRadius, Math.max(-.965, y) * c.steeringWheelRadius, .003 * (1 - y));
  }), true, 'centripetal');
  wheel.add(mesh('XT5 round stitched Nappa steering rim', new T.TubeGeometry(rim, 72, c.steeringWheelRimTubeRadius, 12, true), leather));
  const stitches: number[] = [], stitchIndices: number[] = [];
  for (let i = 0; i < 150; i++) {
    const p = rim.getPoint(i / 150), tangent = rim.getTangent(i / 150);
    const inset = 1 - .010 / c.steeringWheelRadius;
    for (const sign of [-1, 1]) for (const across of [-1, 1]) {
      stitches.push(p.x * inset + tangent.x * .0011 * sign - tangent.y * .00017 * across,
        p.y * inset + tangent.y * .0011 * sign + tangent.x * .00017 * across, p.z + .014 + .0004 * sign);
    }
    const a = i * 4; stitchIndices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const stitchGeometry = new T.BufferGeometry(); stitchGeometry.setAttribute('position', new T.Float32BufferAttribute(stitches, 3));
  stitchGeometry.setIndex(stitchIndices); stitchGeometry.computeVertexNormals();
  // A single mesh also follows the existing vehicle geometry/material disposal path.
  const seam = mesh('XT5 subtle inner rim saddle stitches', stitchGeometry,
    new T.MeshStandardMaterial({ color: 0x49494c, roughness: .86, side: T.DoubleSide }));
  seam.castShadow = seam.receiveShadow = false;
  // Decorative thread does not own a cockpit click target.
  seam.raycast = () => {};
  wheel.add(seam);

  const bridge = new T.Shape();
  bridge.moveTo(-.146, -.048); bridge.quadraticCurveTo(-.156, -.047, -.153, -.036);
  bridge.lineTo(-.139, .015); bridge.quadraticCurveTo(-.133, .035, -.116, .038);
  bridge.quadraticCurveTo(0, .053, .116, .038); bridge.quadraticCurveTo(.133, .035, .139, .015);
  bridge.lineTo(.153, -.036); bridge.quadraticCurveTo(.156, -.047, .146, -.048);
  bridge.quadraticCurveTo(0, -.073, -.146, -.048);
  const plate = (name: string, shape: T.Shape, material: T.Material, z: number, depth: number, bevel = .0012) => {
    const g = new T.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel,
      bevelSegments: 2, curveSegments: 8, steps: 1 });
    g.translate(0, 0, z - depth);
    const part = mesh(name, g, material); wheel.add(part); return part;
  };
  plate('XT5 continuous satin control bridge perimeter', bridge, satin, .020, .015);
  const face = plate('XT5 recessed black control bridge', bridge, piano, .022, .009);
  face.scale.set(.973, .927, 1);
  const lower = new T.Shape();
  lower.moveTo(-.052, -.056); lower.quadraticCurveTo(0, -.063, .052, -.056);
  lower.lineTo(.032, -.137); lower.quadraticCurveTo(.028, -.149, .016, -.150);
  lower.lineTo(-.016, -.150); lower.quadraticCurveTo(-.028, -.149, -.032, -.137); lower.closePath();
  plate('XT5 rounded lower spoke satin edge', lower, satin, .011, .018);
  const lowerFace = plate('XT5 recessed piano black lower spoke', lower, piano, .013, .012);
  lowerFace.scale.set(.934, .950, 1); lowerFace.position.y = -.004;

  const hubOutline = new T.CatmullRomCurve3([
    [-.070, .048], [-.035, .053], [.035, .053], [.070, .048], [.083, .036], [.076, .008],
    [.057, -.038], [.041, -.052], [-.041, -.052], [-.057, -.038], [-.076, .008], [-.083, .036],
  ].map(([x, y]) => new T.Vector3(x!, y!, 0)), true, 'centripetal');
  // One shared centre vertex avoids pinched normals from coincident vertices at the radial pole.
  const positions: number[] = [0, 0, .049], uv: number[] = [.5, .5], indices: number[] = [];
  const segments = 48, rings = 6;
  for (let ring = 1; ring <= rings; ring++) for (let j = 0; j < segments; j++) {
    const u = ring / rings, p = hubOutline.getPoint(j / segments);
    positions.push(p.x * u, p.y * u, .049 - .026 * u ** 5);
    uv.push(.5 + p.x * u / .17, .5 + p.y * u / .11);
    if (ring === 1) indices.push(0, 1 + (j + 1) % segments, 1 + j);
    else {
      const a = 1 + (ring - 2) * segments + j, b = 1 + (ring - 2) * segments + (j + 1) % segments;
      indices.push(a, b, a + segments, b, b + segments, a + segments);
    }
  }
  const hubGeometry = new T.BufferGeometry(); hubGeometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  hubGeometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); hubGeometry.setIndex(indices); hubGeometry.computeVertexNormals();
  wheel.add(mesh('XT5 broad soft trapezoid airbag pad', hubGeometry, leather));

  const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 512;
  const ctx = canvas.getContext('2d')!; ctx.strokeStyle = '#bbc0c5'; ctx.fillStyle = '#bbc0c5';
  ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.font = '500 22px Segoe UI'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  // Sparse white line symbols, printed on the black switches, with an unobtrusive AIRBAG emboss.
  const line = (points: number[][]) => { ctx.beginPath(); points.forEach(([x, y], i) => i ? ctx.lineTo(x!, y!) : ctx.moveTo(x!, y!)); ctx.stroke(); };
  for (const offset of [0, 512]) {
    ctx.fillText(offset ? '◇' : 'M', offset + 132, 78);
    for (const [x, y] of [[112, 270], [285, 270], [112, 420], [285, 420]] as const) {
      const px = offset + x!;
      ctx.save(); ctx.translate(px, y!); ctx.scale(1.8, 1.8); ctx.translate(-px, -y!);
      if (y === 270 && x === 112) { ctx.beginPath(); ctx.arc(px, y, 12, Math.PI, Math.PI * 2); ctx.stroke(); line([[px, y], [px + 8, y - 11]]); }
      else if (y === 270) { line([[px - 10, y + 12], [px - 5, y - 12], [px + 5, y - 12], [px + 10, y + 12]]); }
      else if (x === 112) { ctx.beginPath(); ctx.arc(px, y, 10, .4, 5.5); ctx.stroke(); line([[px + 8, y - 9], [px + 13, y - 9], [px + 13, y - 14]]); }
      else { line([[px - 9, y - 7], [px + 9, y - 7]]); line([[px - 9, y], [px + 9, y]]); line([[px - 9, y + 7], [px + 9, y + 7]]); }
      ctx.restore();
    }
  }
  // Reuse the two existing steering rows, so the shared key-light controller still drives these symbols.
  const sharedAtlas = backlight.map as T.CanvasTexture;
  const sharedInk = (sharedAtlas.image as HTMLCanvasElement).getContext('2d')!;
  for (let wing = 0; wing < 2; wing++) {
    const y = (wing + 1) * 99 + 17;
    sharedInk.clearRect(0, y, 1024, 73);
    sharedInk.drawImage(canvas, wing * 512, 0, 512, 512, 0, y, 1024, 73);
  }
  sharedAtlas.needsUpdate = true;
  for (const side of [-1, 1]) {
    const rocker = surfaceRounded('XT5 black sculpted steering rocker', [.049, .014, .010], [side * .109, .008, .027], piano, .005);
    rocker.rotation.z = side * -.08; wheel.add(rocker);
    const lip = surfaceRounded('XT5 narrow satin rocker lip', [.046, .0030, .003], [side * .109, .011, .033], satin, .001);
    lip.rotation.z = side * -.08; wheel.add(lip);
    wheel.add(xt5Legend(side < 0 ? 1 : 2, 'XT5 fine white steering switch symbols', .059, .066,
      [side * .110, -.007, .025], backlight));
    // The real paddles sit behind the rim and follow the steering wheel.
    wheel.add(surfaceRounded('XT5 dark rear shift paddle', [.019, .046, .009], [side * .129, .025, -.024], rear, .006));
  }

  const crest = typeof Image === 'undefined' ? new T.Texture() : new T.TextureLoader().load(crestUrl);
  crest.name = 'XT5 full colour chrome Cadillac crest texture'; crest.colorSpace = T.SRGBColorSpace; crest.anisotropy = 4;
  const badge = mesh('XT5 textured Cadillac steering emblem', new T.PlaneGeometry(.052, .0202),
    new T.MeshStandardMaterial({ map: crest, color: 0x999999, transparent: true, alphaTest: .08,
      depthWrite: false, roughness: .54, metalness: .05 }));
  badge.position.set(0, .015, .0495); wheel.add(badge);
  const label = document.createElement('canvas'); label.width = 256; label.height = 64;
  const ink = label.getContext('2d')!; ink.fillStyle = '#67676a'; ink.font = '500 22px Segoe UI'; ink.textAlign = 'center';
  ink.fillText('AIRBAG', 128, 37);
  const stampMap = new T.CanvasTexture(label); stampMap.colorSpace = T.SRGBColorSpace;
  const stamp = mesh('XT5 subdued airbag emboss', new T.PlaneGeometry(.024, .006),
    new T.MeshStandardMaterial({ map: stampMap, transparent: true, depthWrite: false, roughness: .82 }));
  stamp.position.set(0, -.019, .0495); wheel.add(stamp);
  column.add(wheel); root.add(column);
}
