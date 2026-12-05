import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Batch stationary, opaque parts with the same material and vertex layout. */
export function batchBMWM4Parts(parent: T.Object3D, name: string, material: T.Material): void {
  const groups = new Map<string, T.Mesh[]>();
  for (const part of parent.children) {
    if (!(part instanceof T.Mesh) || part.children.length !== 0 || part.material !== material || part.userData.lightingKey !== undefined) continue;
    const key = [!!part.geometry.index, part.castShadow, part.receiveShadow, ...Object.keys(part.geometry.attributes).sort()].join('|');
    const group = groups.get(key) ?? [];
    group.push(part);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const inputs = group.map(part => {
      part.updateMatrix();
      return part.geometry.clone().applyMatrix4(part.matrix);
    });
    const geometry = mergeGeometries(inputs);
    inputs.forEach(g => g.dispose());
    if (!geometry) continue;
    const first = group[0]!;
    const mesh = new T.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    group.forEach(part => { part.removeFromParent(); part.geometry.dispose(); });
    parent.add(mesh);
  }
}
