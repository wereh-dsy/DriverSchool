import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import * as T from 'three';
export type Point = readonly [number, number, number];
export function box(root: T.Object3D, name: string, size: Point, p: Point, m: T.Material): T.Mesh {
  const mesh = new T.Mesh(new RoundedBoxGeometry(size[0], size[1], size[2], 2, Math.min(.018, Math.min(...size) * .2)), m);
  mesh.name = name; mesh.position.set(...p); mesh.castShadow = mesh.receiveShadow = true;
  root.add(mesh); return mesh;
}
export function tube(root: T.Object3D, name: string, a: Point, b: Point, radius: number, m: T.Material): T.Mesh {
  const from = new T.Vector3(...a), to = new T.Vector3(...b), delta = to.clone().sub(from);
  const mesh = new T.Mesh(new T.CylinderGeometry(radius, radius, delta.length(), 10), m);
  mesh.name = name; mesh.position.copy(from).add(to).multiplyScalar(.5);
  mesh.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), delta.normalize());
  mesh.castShadow = true; root.add(mesh); return mesh;
}
export function surface(root: T.Object3D, name: string, nu: number, nv: number,
  sample: (u: number, v: number) => Point, material: T.Material): T.Mesh {
  const positions: number[] = [], indices: number[] = [], uv: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    positions.push(...sample(i / nu, j / nv)); uv.push(i / nu, j / nv);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + nu + 1;
    indices.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const geometry = new T.BufferGeometry(); geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices); geometry.computeVertexNormals();
  const mesh = new T.Mesh(geometry, material); mesh.name = name;
  mesh.castShadow = mesh.receiveShadow = true; root.add(mesh); return mesh;
}
export function ring(root: T.Object3D, name: string, p: Point, radius: number, thickness: number, m: T.Material): T.Mesh {
  const mesh = new T.Mesh(new T.TorusGeometry(radius, thickness, 8, 40), m);
  mesh.name = name; mesh.position.set(...p); root.add(mesh); return mesh;
}
