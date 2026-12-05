import * as THREE from 'three';
import {
  GARAGE, GARAGE_CEILING_Y, GARAGE_Y, PARKING_BOUNDS, PARKING_LOT, PARKING_RAMPS,
  PARKING_SOLIDS, PARKING_SPACES, RAMP_TOP_Z, RAMP_WIDTH, inParkingBounds, parkingLocalPoint, rampHeight,
  type ParkingSolid,
} from './ParkingLayout';

const PAINT = {
  white: 0xf1f1df, muted: 0xa5a89d, blue: 0x65c5e6, yellow: 0xe9b950, red: 0xeb896d,
} as const;
type Paint = keyof typeof PAINT;
type Pose = { x: number; y: number; z: number; yaw: number };
type Label = Pose & { text: string; width: number; height: number };

export class ParkingVisuals {
  private readonly surface = new THREE.Group();
  private readonly deck = new THREE.Group();
  private readonly basement = new THREE.Group();
  private readonly garageLights = new THREE.Group();
  private readonly materials = new Map<number, THREE.MeshStandardMaterial>();
  private readonly resources = new Set<{ dispose(): void }>();
  private readonly cube = this.retain(new THREE.BoxGeometry(1, 1, 1));
  private readonly cone = this.retain(new THREE.ConeGeometry(.5, 1, 12));
  private readonly wheel = this.retain(new THREE.CylinderGeometry(.5, .5, 1, 12).rotateZ(Math.PI / 2));
  private readonly batches = new Map<THREE.Group, Map<Paint, number[]>>();
  private readonly labels = new Map<THREE.Group, Label[]>();

  public constructor(private readonly root: THREE.Group) {
    this.surface.name = 'Open-air lot and ramps';
    this.deck.name = 'Open-air lot above B1';
    this.basement.name = 'B1 garage interior';
    this.garageLights.name = 'B1 garage lighting';
    this.root.add(this.surface, this.deck, this.basement);
    this.basement.add(this.garageLights);
    this.garageLights.visible = false;
    this.buildPavement();
    PARKING_SOLIDS.forEach((solid, index) => this.buildSolid(solid, index));
    this.buildPaint();
    this.buildSigns();
    this.buildLighting();
    this.publishPaint();
    this.publishLabels();
  }

  public setBelowDeck(below: boolean): void {
    // Reveal B1 to the chase and surround views; its one-sided ceiling still
    // renders from below in the cockpit and directional parking cameras.
    this.deck.visible = !below;
    this.garageLights.visible = below;
  }

  public dispose(): void {
    for (const item of this.resources) item.dispose();
    this.resources.clear();
  }

  private retain<T extends { dispose(): void }>(item: T): T {
    this.resources.add(item);
    return item;
  }

  private material(color: number): THREE.MeshStandardMaterial {
    let material = this.materials.get(color);
    if (!material) {
      material = this.retain(new THREE.MeshStandardMaterial({ color, roughness: .89 }));
      this.materials.set(color, material);
    }
    return material;
  }

  private parent(x: number, y: number, z: number): THREE.Group {
    if (y < -.01) return this.basement;
    return inParkingBounds(x, z, GARAGE) ? this.deck : this.surface;
  }

  private mesh(parent: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  private box(parent: THREE.Group, x: number, y: number, z: number, w: number, h: number, d: number,
    color: number, yaw = 0, geometry: THREE.BufferGeometry = this.cube): THREE.Mesh {
    const mesh = this.mesh(parent, geometry, this.material(color));
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    mesh.rotation.y = yaw;
    mesh.castShadow = true;
    return mesh;
  }

  private plane(parent: THREE.Group, minX: number, maxX: number, minZ: number, maxZ: number,
    y: number, material: THREE.Material, down = false): THREE.Mesh {
    const geometry = this.retain(new THREE.PlaneGeometry(maxX - minX, maxZ - minZ));
    geometry.rotateX(down ? Math.PI / 2 : -Math.PI / 2);
    const mesh = this.mesh(parent, geometry, material);
    mesh.position.set((minX + maxX) / 2, y, (minZ + maxZ) / 2);
    return mesh;
  }

  private buildPavement(): void {
    const { minX, maxX, minZ, maxZ } = PARKING_LOT;
    const g = GARAGE, w = PARKING_BOUNDS;
    const asphalt = this.material(0x353d41);
    asphalt.userData.wetRoad = true;
    const grass = this.material(0x637853);
    const concrete = this.material(0x5e6c71);
    concrete.emissive.setHex(0x151b1b);
    this.plane(this.surface, w.minX, minX, w.minZ, w.maxZ, -.06, grass);
    this.plane(this.surface, maxX, w.maxX, w.minZ, w.maxZ, -.06, grass);
    this.plane(this.surface, minX, maxX, w.minZ, minZ, -.06, grass);
    this.plane(this.surface, minX, maxX, maxZ, w.maxZ, -.06, grass);
    this.plane(this.surface, minX, g.minX, minZ, maxZ, 0, asphalt);
    this.plane(this.surface, g.maxX, maxX, minZ, maxZ, 0, asphalt);
    this.plane(this.surface, g.minX, g.maxX, minZ, g.minZ, 0, asphalt);
    this.plane(this.surface, g.minX, g.maxX, RAMP_TOP_Z, maxZ, 0, asphalt);
    this.plane(this.deck, g.minX, g.maxX, g.minZ, g.maxZ, 0, asphalt);
    this.plane(this.basement, g.minX, g.maxX, g.minZ, g.maxZ, GARAGE_Y, concrete);
    const ceiling = this.material(0x999e99);
    ceiling.shadowSide = THREE.DoubleSide;
    this.plane(this.basement, g.minX, g.maxX, g.minZ, g.maxZ, GARAGE_CEILING_Y, ceiling, true).castShadow = true;

    let previousX = g.minX;
    const rampMaterial = this.material(0x586267);
    rampMaterial.userData.wetRoad = true;
    for (const ramp of PARKING_RAMPS) {
      const left = ramp.x - RAMP_WIDTH / 2, right = ramp.x + RAMP_WIDTH / 2;
      this.plane(this.surface, previousX, left, g.maxZ, RAMP_TOP_Z, 0, asphalt);
      previousX = right;
      const run = RAMP_TOP_Z - g.maxZ;
      const geometry = this.retain(new THREE.PlaneGeometry(RAMP_WIDTH, run, 1, 2 * run).rotateX(-Math.PI / 2));
      const position = geometry.getAttribute('position');
      const centerZ = (g.maxZ + RAMP_TOP_Z) / 2;
      for (let i = 0; i < position.count; i++) position.setY(i, rampHeight(centerZ + position.getZ(i)));
      geometry.computeVertexNormals();
      this.mesh(this.surface, geometry, rampMaterial).position.set(ramp.x, 0, centerZ);
    }
    this.plane(this.surface, previousX, g.maxX, g.maxZ, RAMP_TOP_Z, 0, asphalt);
  }

  private buildSolid(solid: ParkingSolid, index: number): void {
    const { x, y, z, yaw, width: w, height: h, length: d, appearance } = solid;
    const parent = solid.id.endsWith('-upper-guard') ? this.surface : this.parent(x, y, z);
    const colors = {
      wall: y < 0 ? 0x8b999a : 0x7f8c88, pillar: 0x627379, curb: 0x9fa197, car: 0xb3bfc0,
      barrier: 0xde6738, cone: 0xf07532, bollard: 0xe6ae43, bin: 0x476364, stop: 0x373d3e,
    };
    if (appearance === 'car') {
      const car = new THREE.Group();
      car.position.set(x, y, z);
      car.rotation.y = yaw;
      parent.add(car);
      const color = [0xb8c5cb, 0x455b78, 0x9c4e45, 0xd2ccc0][index % 4]!;
      this.box(car, 0, .57, 0, w, .57, d, color);
      this.box(car, 0, 1.10, .13, w * .8, .50, d * .52, 0x293a42);
      this.box(car, 0, 1.42, .16, w * .77, .12, d * .40, color);
      for (const side of [-1, 1]) {
        this.box(car, side * w * .425, .34, -d * .30, .24, .67, .67, 0x222728, 0, this.wheel);
        this.box(car, side * w * .425, .34, d * .30, .24, .67, .67, 0x222728, 0, this.wheel);
        this.box(car, side * w * .33, .66, d * .501, .34, .13, .03, 0xc94745);
        this.box(car, side * w * .33, .64, -d * .501, .36, .14, .03, 0xe9e9cf);
      }
      return;
    }
    const body = this.box(parent, x, y + h / 2, z, w, h, d, colors[appearance], yaw,
      appearance === 'cone' ? this.cone : this.cube);
    body.name = solid.id;
    if (appearance === 'barrier' || appearance === 'pillar' || appearance === 'bollard') {
      const stripeY = y + (appearance === 'pillar' && h > 2 ? 1.23 : h * .63);
      const stripe = appearance === 'barrier' ? 0xf4e5cc : 0xe3ac40;
      this.box(parent, x, stripeY, z, w + .012, .13, d + .012, stripe, yaw).castShadow = false;
    }
    if (appearance === 'wall' && solid.id.includes('retaining')) {
      this.box(parent, x, y + h - .14, z, w + .02, .10, d, 0xe4bb55).castShadow = false;
    }
  }

  private paint(parent: THREE.Group, color: Paint, pose: Pose, vertices: readonly (readonly [number, number])[],
    height = (_z: number) => pose.y): void {
    let batches = this.batches.get(parent);
    if (!batches) this.batches.set(parent, batches = new Map());
    let buffer = batches.get(color);
    if (!buffer) batches.set(color, buffer = []);
    const points = vertices.map(([x, z]) => {
      const point = parkingLocalPoint(pose, x, z);
      return [point.x, height(point.z) + .016, point.z];
    });
    for (let i = 1; i < points.length - 1; i++) buffer.push(...points[0]!, ...points[i]!, ...points[i + 1]!);
  }

  private stripe(parent: THREE.Group, color: Paint, pose: Pose, w: number, d: number, height?: (z: number) => number): void {
    this.paint(parent, color, pose, [[-w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2], [w / 2, -d / 2]], height);
  }

  private arrow(pose: Pose, height?: (z: number) => number): void {
    const parent = height ? this.surface : this.parent(pose.x, pose.y, pose.z);
    this.stripe(parent, 'yellow', pose, .19, 2.8, height);
    this.paint(parent, 'yellow', pose, [[0, -1.8], [-.65, -.74], [.65, -.74]], height);
  }

  private buildPaint(): void {
    for (const space of PARKING_SPACES) {
      const { x, y, z, width, length, yaw, kind, id, occupancy, size } = space;
      const parent = this.parent(x, y, z);
      const faded = id === 'S-A03' || id === 'B1-P05';
      const color = occupancy === 'blocked' ? 'red' : size === 'large' ? 'blue' : faded ? 'muted' : 'white';
      const parallel = kind.startsWith('parallel');
      for (const side of [-1, 1]) {
        const line = { ...parkingLocalPoint(space, width * side / 2, 0), y, yaw };
        this.stripe(parent, color, line, .10, length);
      }
      for (const rear of parallel ? [-length / 2, length / 2] : [length / 2]) {
        this.stripe(parent, color, { ...parkingLocalPoint(space, 0, rear), y, yaw }, width + .1, .10);
      }
      const labelPosition = parallel ? parkingLocalPoint(space, 0, -length / 2 + .59)
        : parkingLocalPoint(space, 0, -length / 2 + .53);
      this.label(parent, { ...labelPosition, y, yaw: parallel ? 0 : yaw + Math.PI,
        text: id, width: 1.6, height: .52 });
    }
    for (const z of [40, 26, 12, -2, -16, -30, -44]) this.arrow({ x: -36, y: 0, z, yaw: 0 });
    for (const z of [7, -7, -21, -38]) this.arrow({ x: -33.5, y: GARAGE_Y, z, yaw: 0 });
    for (const x of [-19, -4, 12, 29, 46]) {
      this.arrow({ x, y: 0, z: -24, yaw: -Math.PI / 2 });
      this.arrow({ x, y: GARAGE_Y, z: -23, yaw: -Math.PI / 2 });
    }
    for (const x of [-20, 0, 19, 34, 51]) this.arrow({ x, y: 0, z: 65, yaw: -Math.PI / 2 });
    for (const x of [-17, -3, 12]) this.arrow({ x, y: GARAGE_Y, z: 5.5, yaw: Math.PI / 2 });
    for (const ramp of PARKING_RAMPS) {
      for (const z of [22, 34, 47]) this.arrow({ x: ramp.x, y: rampHeight(z), z, yaw: ramp.yaw }, rampHeight);
      for (let z = GARAGE.maxZ + .5; z < RAMP_TOP_Z; z++) {
        for (const side of [-1, 1]) {
          this.stripe(this.surface, 'yellow', { x: ramp.x + side * 2.55, y: rampHeight(z), z, yaw: 0 }, .10, 1, rampHeight);
        }
      }
    }
    this.label(this.surface, { x: -36, y: 0, z: 48, yaw: 0, text: 'L / R  侧方泊车', width: 8, height: 1.4 });
    this.label(this.deck, { x: 0, y: 0, z: 7.5, yaw: 0, text: 'A  斜列泊车', width: 8, height: 1.2 });
    this.label(this.deck, { x: 0, y: 0, z: -18, yaw: 0, text: 'P  垂直泊车', width: 8, height: 1.2 });
    this.label(this.basement, { x: 0, y: GARAGE_Y, z: .5, yaw: 0, text: 'B1  A 区', width: 7, height: 1.2 });
    this.label(this.surface, { x: 26, y: 0, z: 61, yaw: 0, text: 'B1 入口', width: 5.2, height: .95 });
    this.label(this.surface, { x: 39, y: 0, z: 61, yaw: 0, text: 'B1 出口', width: 5.2, height: .95 });
  }

  private publishPaint(): void {
    for (const [parent, batches] of this.batches) for (const [color, positions] of batches) {
      const geometry = this.retain(new THREE.BufferGeometry());
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.computeVertexNormals();
      const material = this.material(PAINT[color]);
      material.userData.roadMarking = true;
      this.mesh(parent, geometry, material);
    }
    this.batches.clear();
  }

  private label(parent: THREE.Group, label: Label): void {
    let labels = this.labels.get(parent);
    if (!labels) this.labels.set(parent, labels = []);
    labels.push(label);
  }

  private publishLabels(): void {
    if (typeof document === 'undefined') return;
    for (const [parent, labels] of this.labels) {
      const columns = 4, cellWidth = 256, cellHeight = 64;
      const canvas = document.createElement('canvas');
      canvas.width = columns * cellWidth;
      canvas.height = Math.ceil(labels.length / columns) * cellHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.font = 'bold 43px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#edf1df';
      const positions: number[] = [], uv: number[] = [];
      labels.forEach((label, index) => {
        const u = index % columns * cellWidth, v = Math.floor(index / columns) * cellHeight;
        ctx.fillText(label.text, u + cellWidth / 2, v + cellHeight / 2, cellWidth - 12);
        for (const [s, t] of [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]] as const) {
          const point = parkingLocalPoint(label, label.width * (s - .5), label.height * (t - .5));
          positions.push(point.x, label.y + .024, point.z);
          uv.push((u + 1 + s * (cellWidth - 2)) / canvas.width, 1 - (v + 1 + t * (cellHeight - 2)) / canvas.height);
        }
      });
      const texture = this.retain(new THREE.CanvasTexture(canvas));
      texture.colorSpace = THREE.SRGBColorSpace;
      const material = this.retain(new THREE.MeshBasicMaterial({ map: texture, alphaTest: .4 }));
      const geometry = this.retain(new THREE.BufferGeometry());
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      this.mesh(parent, geometry, material);
    }
    this.labels.clear();
  }

  private buildSigns(): void {
    if (typeof document === 'undefined') return;
    const signs = [
      { x: 3, y: 2.72, z: 44.7, yaw: 0, title: '自动泊车测试场', detail: '← 左右侧方    ↑ 垂直 / 斜列    → B1 入口' },
      { x: 29.7, y: 2.65, z: 57.6, yaw: 0, title: 'B1 入口', detail: '↓ 下行   限高 3.4 m   10 km/h' },
      { x: 42.7, y: 2.65, z: 57.6, yaw: 0, title: 'B1 出口', detail: '↑ 上行   出口专用' },
      { x: 26, y: -1.12, z: 13.04, yaw: 0, title: 'B1 地下停车场', detail: '前方左转进入泊车区' },
      { x: 39, y: -1.12, z: 12.21, yaw: Math.PI, title: '↑ 出口 / EXIT', detail: '上行至露天停车场' },
    ];
    for (const { x, y, z, yaw, title, detail } of signs) {
      const canvas = document.createElement('canvas');
      canvas.width = 768;
      canvas.height = 200;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.fillStyle = '#173d46';
      ctx.fillRect(0, 0, 768, 200);
      ctx.fillStyle = '#f6ecd7';
      ctx.textAlign = 'center';
      ctx.font = 'bold 62px "Microsoft YaHei", sans-serif';
      ctx.fillText(title, 384, 83);
      ctx.font = '36px "Microsoft YaHei", sans-serif';
      ctx.fillText(detail, 384, 149, 700);
      const texture = this.retain(new THREE.CanvasTexture(canvas));
      texture.colorSpace = THREE.SRGBColorSpace;
      const material = this.retain(new THREE.MeshBasicMaterial({ map: texture }));
      const mesh = this.mesh(y < 0 ? this.basement : this.surface,
        this.retain(new THREE.PlaneGeometry(y < 0 ? 4.5 : 5.3, y < 0 ? 1.1 : 1.36)), material);
      mesh.position.set(x, y, z);
      mesh.rotation.y = yaw;
    }
  }

  private buildLighting(): void {
    const fixture = this.material(0xffedd2);
    fixture.emissive.setHex(0xcbdde3);
    for (const z of [-38, -22, -6, 6]) for (const x of [-35, -11, 13, 37]) {
      this.box(this.basement, x, GARAGE_CEILING_Y - .09, z, 3.6, .1, .23, 0xffedd2).castShadow = false;
    }
    for (const [x, z] of [[-33, -24], [-6, -25], [22, -27], [35, -4], [-18, 2]]) {
      const light = new THREE.PointLight(0xe7f6ff, 63, 26);
      light.position.set(x!, GARAGE_CEILING_Y - .25, z!);
      this.garageLights.add(light);
    }
  }
}
