import * as T from 'three';
import { path } from './BMW530Geometry';
import { surfaceGrid, surfaceMesh } from './SurfaceVehicleGeometry';
import type { MirrorVisualConfig } from './VehicleVisualConfig';
import type { MirrorSurfaceMesh } from './VehicleVisual';

export function buildAudiRS72025SideMirror(root: T.Group, mirrorRoot: T.Group, side: 'left' | 'right',
  config: MirrorVisualConfig, trimColor: number): MirrorSurfaceMesh {
  const sign = side === 'left' ? -1 : 1;
  const housing = new T.Group();
  housing.name = `RS7 ${side} single-stalk mirror housing`;
  housing.position.set(...config.position);
  housing.rotation.set(...config.rotation);
  const [width, height] = config.size;
  const cap = new T.MeshPhysicalMaterial({ color: trimColor, metalness: .60, roughness: .46,
    clearcoat: .18, side: T.DoubleSide });
  const seal = new T.MeshStandardMaterial({ color: 0x0a0c0e, roughness: .68, side: T.DoubleSide });
  const outline = new T.SplineCurve([
    [-.47, -.28], [-.34, -.48], [.10, -.48], [.38, -.36], [.49, -.12], [.47, .24],
    [.30, .45], [-.05, .48], [-.41, .39], [-.48, .09], [-.47, -.28],
  ].map(([x, y]) => new T.Vector2(x! * width * sign, y! * height)));
  const mirrorPoint = (u: number) => outline.getPoint(u);
  housing.add(surfaceGrid('RS7 aerodynamic door mirror cap', 32, 7, (u, v) => {
    const p = mirrorPoint(u);
    const bulge = 1.13 - .60 * v * v;
    return [p.x * bulge - sign * v * .013, p.y * bulge + .004 * v, -config.housingDepth * Math.sin(v * Math.PI * .5)];
  }, cap));
  housing.add(surfaceGrid('RS7 mirror glass chamfer', 32, 2, (u, v) => {
    const p = mirrorPoint(u);
    return [p.x * (1 + .13 * v), p.y * (1 + .13 * v), -.002 * v];
  }, seal));
  const signal = path('RS7 mirror amber repeater', [[-sign * .070, -.020, -.042], [0, -.029, -.045],
    [sign * .070, -.017, -.041]], .0032, seal);
  signal.userData.lightingKey = side;
  housing.add(signal);
  root.add(housing);

  const mount = config.mountPosition ?? config.position;
  const [x, y, z] = config.position;
  const stalk = surfaceGrid('RS7 hollow-profile mirror support', 13, 8, (u, v) => {
    const phase = v * 2 * Math.PI;
    return [T.MathUtils.lerp(mount[0], x - sign * .063, u) + .015 * Math.cos(phase),
      T.MathUtils.lerp(mount[1], y - .019, u) - .019 * Math.sin(Math.PI * u) + .021 * Math.sin(phase),
      T.MathUtils.lerp(mount[2], z - .023, u) + .040 * Math.cos(phase) * (1 - .47 * u)];
  }, cap);
  root.add(stalk);
  housing.traverse(child => { child.userData.vehicleBodyPart = 'mirror-housing'; });
  stalk.userData.vehicleBodyPart = 'mirror-housing';
  const vertices = Array.from({ length: 32 }, (_, i) => mirrorPoint(i / 32));
  const surface = surfaceMesh(`RS7 ${side} mirror surface`, vertices.flatMap(p => [p.x, p.y, .001]),
    T.ShapeUtils.triangulateShape(vertices, []).flat(), vertices.flatMap(p => [p.x / width + .5, p.y / height + .5]),
    new T.MeshStandardMaterial({ color: 0xafbec9, roughness: .045, metalness: .93, side: T.DoubleSide })) as MirrorSurfaceMesh;
  surface.position.copy(housing.position);
  surface.rotation.copy(housing.rotation);
  surface.castShadow = surface.receiveShadow = false;
  surface.userData.mirrorSide = side;
  surface.renderOrder = 3;
  mirrorRoot.add(surface);
  return surface;
}
