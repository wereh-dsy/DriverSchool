import * as THREE from 'three';
import { surfaceGrid, surfaceLoft } from './SurfaceVehicleGeometry';
import { vehiclePaint } from './VehicleMaterials';
import { teslaModelYWindshieldMirrorMount } from './TeslaModelYExterior';
import type { MirrorSide, MirrorSurfaceMesh } from './VehicleVisual';
import type { MirrorVisualConfig, VehicleVisualConfig } from './VehicleVisualConfig';

const steps = 32;
const mix = THREE.MathUtils.lerp;

function mirrorOutline(mirror: MirrorVisualConfig, side: number, fraction: number): THREE.Vector2 {
  const angle = fraction * Math.PI * 2;
  const x = Math.cos(angle), y = Math.sin(angle);
  const outer = Math.sign(x) * Math.abs(x) ** .57;
  return new THREE.Vector2(
    outer * mirror.size[0] / 2,
    Math.sign(y) * Math.abs(y) ** .56 * mirror.size[1] / 2 * (1 - side * outer * .10),
  );
}

/** Art and reflection use one outline. The planar projection still receives
 * the configured aperture extents and the mirror's optical transform. */
export function createTeslaModelYMirrorSurface(mirror: MirrorVisualConfig, side: MirrorSide | 'center'): MirrorSurfaceMesh {
  const sign = side === 'center' ? 0 : side === 'left' ? -1 : 1;
  const outline = Array.from({ length: steps }, (_, i) => mirrorOutline(mirror, sign, i / steps));
  const geometry = new THREE.ShapeGeometry(new THREE.Shape(outline));
  const position = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, position.getX(i) / mirror.size[0] + .5, position.getY(i) / mirror.size[1] + .5);
  }
  const surface = new THREE.Mesh(geometry,
    new THREE.MeshStandardMaterial({ color: 0xa5bbc3, roughness: .045, metalness: .95 }));
  surface.name = side === 'center' ? 'Centre rear-view mirror surface' : `${side} mirror surface`;
  surface.rotation.set(...mirror.rotation);
  surface.position.set(...mirror.position).add(new THREE.Vector3(0, 0, .0025).applyEuler(surface.rotation));
  surface.userData.mirrorSide = side;
  surface.userData.mirrorShape = 'rounded';
  surface.renderOrder = 3;
  return surface;
}

function mirrorHousing(mirror: MirrorVisualConfig, side: number, cap: THREE.Material, bezel: THREE.Material): THREE.Group {
  const assembly = new THREE.Group();
  assembly.position.set(...mirror.position);
  assembly.rotation.set(...mirror.rotation);
  const shell = surfaceGrid('Model Y swept mirror cap', 6, steps, (u, v) => {
    const edge = mirrorOutline(mirror, side, v);
    const crossSection = Math.sin(u * Math.PI / 2);
    const scale = 1.10 * crossSection;
    return [edge.x * scale - side * .018 * (1 - u), edge.y * scale - .011 * (1 - u),
      -mirror.housingDepth * (1 - u ** 1.85)];
  }, cap);
  const lip = surfaceGrid('Model Y continuous mirror bezel', 2, steps, (u, v) => {
    const edge = mirrorOutline(mirror, side, v);
    const scale = mix(.992, 1.10, u);
    return [edge.x * scale, edge.y * scale, mix(.004, 0, u)];
  }, bezel);
  for (const part of [shell, lip]) part.userData.vehicleBodyPart = 'mirror-housing';
  assembly.add(shell, lip);
  return assembly;
}

export function buildTeslaModelYSideMirror(config: VehicleVisualConfig, mirror: MirrorVisualConfig,
  side: 'left' | 'right'): { mount: THREE.Mesh; arm: THREE.Mesh; housing: THREE.Group; surface: MirrorSurfaceMesh; hinge: THREE.Vector3 } {
  const sign = side === 'left' ? -1 : 1;
  const [mountX, mountY, mountZ] = mirror.mountPosition!;
  const hinge = new THREE.Vector3(mountX + sign * .054, mountY + .025, mountZ);
  const baseMaterial = new THREE.MeshStandardMaterial({ color: 0x17191c, roughness: .45, side: THREE.DoubleSide });
  const housing = mirrorHousing(mirror, sign, vehiclePaint(config.body.color, { side: THREE.DoubleSide }), baseMaterial);
  housing.name = `${side} mirror assembly`;

  // Fixed door plinth, with a short moving arm rooted in the same hinge used by the glass.
  const mount = surfaceLoft(`${side} Model Y door mirror plinth`, [
    { at: mountX - sign * .009, ring: [[mountY - .032, mountZ - .065], [mountY + .006, mountZ - .073],
      [mountY + .033, mountZ - .025], [mountY + .027, mountZ + .047], [mountY - .024, mountZ + .056]] },
    { at: hinge.x + sign * .009, ring: [[hinge.y - .027, hinge.z - .031], [hinge.y + .016, hinge.z - .034],
      [hinge.y + .020, hinge.z - .010], [hinge.y + .015, hinge.z + .025], [hinge.y - .025, hinge.z + .029]] },
  ], baseMaterial, 'x');
  const armZ = mirror.position[2] - .026, armY = mirror.position[1] - .044;
  const arm = surfaceLoft(`${side} Model Y folding mirror arm`, [
    { at: hinge.x - sign * .007, ring: [[hinge.y - .016, hinge.z - .025], [hinge.y + .016, hinge.z - .025],
      [hinge.y + .016, hinge.z + .020], [hinge.y - .016, hinge.z + .020]] },
    { at: mirror.position[0] - sign * .023, ring: [[armY - .017, armZ - .023], [armY + .023, armZ - .024],
      [armY + .023, armZ + .020], [armY - .017, armZ + .018]] },
  ], baseMaterial, 'x');
  for (const part of [mount, arm]) part.userData.vehicleBodyPart = 'mirror-housing';
  return { mount, arm, housing, surface: createTeslaModelYMirrorSurface(mirror, side), hinge };
}

export function addTeslaModelYInteriorMirror(root: THREE.Group, mirror: MirrorVisualConfig): void {
  const material = new THREE.MeshStandardMaterial({ color: 0x181a1d, roughness: .48, side: THREE.DoubleSide });
  const housing = mirrorHousing(mirror, 0, material, material);
  housing.name = 'Model Y interior mirror housing';
  const anchor = new THREE.Vector3(...teslaModelYWindshieldMirrorMount());
  const joint = new THREE.Vector3(0, .005, -mirror.housingDepth * .67)
    .applyQuaternion(housing.quaternion).add(housing.position);
  const direction = anchor.clone().sub(joint);
  const stalk = new THREE.Mesh(new THREE.CylinderGeometry(.017, .011, direction.length() + .006, 10), material);
  stalk.name = 'Model Y windshield mirror stem';
  stalk.position.copy(joint).addScaledVector(direction, .5);
  stalk.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  const mount = new THREE.Mesh(new THREE.SphereGeometry(.025, 12, 6), material);
  mount.name = 'Model Y bonded windshield mirror mount';
  mount.position.copy(anchor).add(new THREE.Vector3(0, -.012, .012));
  mount.scale.set(1, .59, .48);
  mount.rotation.x = -.56;
  root.add(housing, stalk, mount);
}
