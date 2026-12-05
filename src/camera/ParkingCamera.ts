import * as THREE from 'three';
import type { VehicleVisual } from '../vehicle/visual/VehicleVisual';
import type { CenterCameraTarget } from '../vehicle/visual/Cockpit';
import { VEHICLE_RENDER_LAYERS } from '../vehicle/visual/VehicleRenderLayers';
import type { ProximitySeverity } from '../vehicle/control/RearParkingProximity';
import type { SurroundViewCameraAngle } from '../vehicle/control/SurroundViewController';

export interface ParkingCameraUpdateInput {
  readonly active: boolean;
  readonly angle?: SurroundViewCameraAngle;
  readonly steeringAngle?: number;
  readonly zones?: readonly { readonly severity: ProximitySeverity }[];
}

const TARGET_W = 896;
const TARGET_H = 400;
const BIRD_RATIO = 0.36;
const BIRD_W = Math.round(TARGET_W * BIRD_RATIO); // 323
const MAIN_W = TARGET_W - BIRD_W;                 // 573
const GUIDE_SEGMENTS = 16;
const GUIDE_MAX_DIST = 3.2;
const RIBBON_HALF_W = 0.04;
const CROSSBAR_DISTS = [0.45, 1.15, 2.20] as const;
const CROSSBAR_COLORS = [0xf45c57, 0xee9747, 0x54d896] as const;

const SEVERITY_HEX: Record<ProximitySeverity, number> = {
  NONE: 0x53616c,
  FAR: 0x71b899,
  CAUTION: 0xe9cf73,
  NEAR: 0xee9747,
  CRITICAL: 0xf45c57,
};

const CAMERA_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CAMERA_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D map;
  uniform float brightness;
  varying vec2 vUv;
  void main() {
    vec4 tex = texture2D(map, vUv);
    gl_FragColor = vec4(tex.rgb * brightness, tex.a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Lightweight 360° surround & directional parking camera.
 * Renders at 10 Hz when active (0 passes when idle), with proper tone-mapping,
 * transparent-chassis bird's-eye view, 3D oblique surround, front/rear wide views,
 * dual-side wheel views, and solid Ackermann trajectory ribbons.
 */
export class ParkingCamera {
  private readonly dirCam = new THREE.PerspectiveCamera(90, 1.4, .08, 55);
  private readonly sideCam = new THREE.PerspectiveCamera(68, 0.8, .08, 35);
  private readonly bird = new THREE.OrthographicCamera(-4.5, 4.5, 5.5, -5.5, .1, 30);
  private readonly target = new THREE.WebGLRenderTarget(TARGET_W, TARGET_H, {
    depthBuffer: true,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  private readonly marker = new THREE.Group();
  private readonly frontLeftWheelMarker: THREE.Mesh;
  private readonly frontRightWheelMarker: THREE.Mesh;
  private readonly guides = new THREE.Group();
  private readonly leftGuideGeo: THREE.BufferGeometry;
  private readonly rightGuideGeo: THREE.BufferGeometry;
  private readonly crossbarGeos: THREE.BufferGeometry[] = [];
  private readonly hazardBars: THREE.Mesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly overlay: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;
  private readonly splitBirdEye: boolean;
  private readonly material: THREE.ShaderMaterial;
  private readonly vpWidthM: number;
  private readonly vpHeightM: number;
  private readonly prevViewport = new THREE.Vector4();
  private readonly prevScissor = new THREE.Vector4();
  private readonly localPos = new THREE.Vector3();
  private readonly localLook = new THREE.Vector3();
  private readonly worldCenter = new THREE.Vector3();
  private elapsed = Infinity;
  private lastAngle: SurroundViewCameraAngle = 'REAR';
  public renderCount = 0;

  public constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly vehicle: VehicleVisual,
    private readonly surroundView = true,
  ) {
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: this.target.texture },
        brightness: { value: 1.12 },
      },
      vertexShader: CAMERA_VERTEX_SHADER,
      fragmentShader: CAMERA_FRAGMENT_SHADER,
      toneMapped: false,
    });
    this.dirCam.layers.set(VEHICLE_RENDER_LAYERS.WORLD);
    this.dirCam.layers.enable(VEHICLE_RENDER_LAYERS.EXTERIOR);
    this.sideCam.layers.mask = this.dirCam.layers.mask;
    this.bird.layers.mask = this.dirCam.layers.mask;

    const dimensions = vehicle.config.dimensions;
    const screenTarget: CenterCameraTarget | null = vehicle.cockpitRoot.getParkingCameraTarget();
    this.splitBirdEye = this.surroundView && (screenTarget?.splitBirdEye ?? true);

    if (screenTarget) {
      const vp = screenTarget.viewport;
      this.vpWidthM = Math.max(.02, vp.width * screenTarget.planeWidth);
      this.vpHeightM = Math.max(.02, vp.height * screenTarget.planeHeight);
      const depth = screenTarget.mesh.geometry instanceof THREE.BoxGeometry
        ? screenTarget.mesh.geometry.parameters.depth * .5 + .0006
        : .0005;
      const overlay = new THREE.Mesh(new THREE.PlaneGeometry(this.vpWidthM, this.vpHeightM), this.material);
      overlay.name = 'Surround 360 camera viewport';
      overlay.position.set(
        (vp.x + vp.width * .5 - .5) * screenTarget.planeWidth,
        (.5 - (vp.y + vp.height * .5)) * screenTarget.planeHeight,
        depth,
      );
      overlay.layers.set(VEHICLE_RENDER_LAYERS.INTERIOR);
      overlay.renderOrder = 3;
      overlay.visible = false;
      screenTarget.mesh.add(overlay);
      this.overlay = overlay;

      const birdRatio = this.splitBirdEye ? BIRD_RATIO : 0;
      const dirRatio = 1 - birdRatio;
      this.dirCam.aspect = Math.max(.4, (this.vpWidthM * dirRatio) / this.vpHeightM);
      this.dirCam.updateProjectionMatrix();
      this.sideCam.aspect = Math.max(.35, (this.vpWidthM * dirRatio * .5) / this.vpHeightM);
      this.sideCam.updateProjectionMatrix();

      // Zoom out enough to clearly show adjacent lanes, curbs and walls on all 4 sides.
      const halfH = Math.max(5.4, dimensions.length * 1.15);
      const birdAspect = this.splitBirdEye ? Math.max(.35, (this.vpWidthM * birdRatio) / this.vpHeightM) : 1;
      const halfW = halfH * birdAspect;
      this.bird.left = -halfW;
      this.bird.right = halfW;
      this.bird.top = halfH;
      this.bird.bottom = -halfH;
      this.bird.updateProjectionMatrix();
    } else {
      this.vpWidthM = .3;
      this.vpHeightM = .18;
    }

    // Sculpted transparent-chassis top-down vehicle silhouette
    const hwBody = dimensions.width * .48;
    const hlBody = dimensions.length * .49;
    const shape = new THREE.Shape();
    shape.moveTo(-hwBody * .78, -hlBody);
    shape.lineTo(hwBody * .78, -hlBody);
    shape.quadraticCurveTo(hwBody, -hlBody * .86, hwBody, -hlBody * .55);
    shape.lineTo(hwBody, hlBody * .68);
    shape.quadraticCurveTo(hwBody * .96, hlBody, hwBody * .74, hlBody);
    shape.lineTo(-hwBody * .74, hlBody);
    shape.quadraticCurveTo(-hwBody * .96, hlBody, -hwBody, hlBody * .68);
    shape.lineTo(-hwBody, -hlBody * .55);
    shape.quadraticCurveTo(-hwBody, -hlBody * .86, -hwBody * .78, -hlBody);
    const bodyGeo = new THREE.ShapeGeometry(shape);
    bodyGeo.rotateX(Math.PI / 2);
    const body = new THREE.Mesh(
      bodyGeo,
      new THREE.MeshBasicMaterial({ color: 0x3b4e60, transparent: true, opacity: .48, side: THREE.DoubleSide, depthWrite: false }),
    );
    const outline = new THREE.LineLoop(
      new THREE.EdgesGeometry(bodyGeo),
      new THREE.LineBasicMaterial({ color: 0x8ce0ff, transparent: true, opacity: .92 }),
    );
    outline.position.y = .01;
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(dimensions.width * .70, .02, dimensions.length * .42),
      new THREE.MeshBasicMaterial({ color: 0x101c26, transparent: true, opacity: .60, depthWrite: false }),
    );
    glass.position.set(0, .015, dimensions.length * .04);

    // Side mirrors so lateral clearance includes mirrors clearly
    for (const s of [-1, 1]) {
      const mirror = new THREE.Mesh(
        new THREE.BoxGeometry(.16, .02, .10),
        new THREE.MeshBasicMaterial({ color: 0x72b6d8, transparent: true, opacity: .82 }),
      );
      mirror.position.set(s * (hwBody + .07), .02, -dimensions.length * .16);
      this.marker.add(mirror);
    }

    // Front headlights (bright white-cyan) & rear taillights (red) for instant orientation
    for (const s of [-1, 1]) {
      const head = new THREE.Mesh(
        new THREE.BoxGeometry(.28, .025, .07),
        new THREE.MeshBasicMaterial({ color: 0xe6f9ff }),
      );
      head.position.set(s * hwBody * .62, .02, -hlBody + .04);
      const tail = new THREE.Mesh(
        new THREE.BoxGeometry(.30, .025, .06),
        new THREE.MeshBasicMaterial({ color: 0xf45c57 }),
      );
      tail.position.set(s * hwBody * .60, .02, hlBody - .04);
      this.marker.add(head, tail);
    }

    // 4 wheels at actual wheelbase/track (front wheels steer dynamically)
    const wheelGeo = new THREE.BoxGeometry(.22, .03, dimensions.wheelRadius * 1.9);
    const wheelMat = new THREE.MeshBasicMaterial({ color: 0x161b20 });
    const halfTrack = dimensions.frontTrackWidth * .5;
    const halfWB = dimensions.wheelBase * .5;
    this.frontLeftWheelMarker = new THREE.Mesh(wheelGeo, wheelMat);
    this.frontLeftWheelMarker.position.set(-halfTrack, .01, -halfWB);
    this.frontRightWheelMarker = new THREE.Mesh(wheelGeo, wheelMat);
    this.frontRightWheelMarker.position.set(halfTrack, .01, -halfWB);
    const rlWheel = new THREE.Mesh(wheelGeo, wheelMat);
    rlWheel.position.set(-halfTrack, .01, halfWB);
    const rrWheel = new THREE.Mesh(wheelGeo, wheelMat);
    rrWheel.position.set(halfTrack, .01, halfWB);
    this.marker.add(body, outline, glass, this.frontLeftWheelMarker, this.frontRightWheelMarker, rlWheel, rrWheel);

    // 8-zone perimeter hazard bars around the bird's-eye silhouette
    const hw = dimensions.width * .5 + .16;
    const hl = dimensions.length * .5 + .16;
    const barSpecs: readonly [number, number, number, number][] = [
      [-dimensions.width * .36, -hl, dimensions.width * .32, .10], // FL
      [0, -hl - .05, dimensions.width * .42, .10],                  // F
      [dimensions.width * .36, -hl, dimensions.width * .32, .10],  // FR
      [hw + .05, 0, .10, dimensions.length * .55],                  // R
      [dimensions.width * .36, hl, dimensions.width * .32, .10],   // RR
      [0, hl + .05, dimensions.width * .42, .10],                   // Rear
      [-dimensions.width * .36, hl, dimensions.width * .32, .10],  // RL
      [-hw - .05, 0, .10, dimensions.length * .55],                 // L
    ];
    for (const [bx, bz, bw, bl] of barSpecs) {
      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(bw, .04, bl),
        new THREE.MeshBasicMaterial({ color: 0x71b899 }),
      );
      bar.position.set(bx, .03, bz);
      bar.visible = false;
      this.marker.add(bar);
      this.hazardBars.push(bar);
    }

    this.marker.traverse(o => o.layers.set(VEHICLE_RENDER_LAYERS.EXTERIOR));
    this.marker.visible = false;
    scene.add(this.marker);

    // Pre-allocated dynamic Ackermann ribbon trajectories + distance crossbars
    const makeRibbon = (color: number, opacity: number, segments: number) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((segments + 1) * 2 * 3), 3));
      const idx: number[] = [];
      for (let i = 0; i < segments; i++) {
        const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
        idx.push(a, b, c, b, d, c);
      }
      geo.setIndex(idx);
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }),
      );
      this.guides.add(mesh);
      return geo;
    };
    this.leftGuideGeo = makeRibbon(0x38e2ff, .84, GUIDE_SEGMENTS);
    this.rightGuideGeo = makeRibbon(0x38e2ff, .84, GUIDE_SEGMENTS);
    for (let c = 0; c < CROSSBAR_DISTS.length; c++) {
      this.crossbarGeos.push(makeRibbon(CROSSBAR_COLORS[c]!, .85, 6));
    }
    this.guides.traverse(o => o.layers.set(VEHICLE_RENDER_LAYERS.EXTERIOR));
    this.guides.visible = false;
    scene.add(this.guides);
  }

  public update(dt: number, stateOrReversing: boolean | ParkingCameraUpdateInput): void {
    const active = typeof stateOrReversing === 'boolean' ? stateOrReversing : stateOrReversing.active;
    const angle: SurroundViewCameraAngle = typeof stateOrReversing === 'boolean' ? 'REAR' : (stateOrReversing.angle ?? 'REAR');
    const steeringAngle = typeof stateOrReversing === 'boolean' ? 0 : (stateOrReversing.steeringAngle ?? 0);
    const zones = typeof stateOrReversing === 'boolean' ? undefined : stateOrReversing.zones;

    if (this.overlay) this.overlay.visible = active;
    if (!active) {
      this.elapsed = Infinity;
      return;
    }

    if (angle !== this.lastAngle) {
      this.lastAngle = angle;
      this.elapsed = Infinity;
    }
    this.elapsed += Math.max(0, dt);
    if (this.elapsed < .1) return;
    this.elapsed = 0;

    const root = this.vehicle.root;
    root.updateWorldMatrix(true, false);
    const d = this.vehicle.config.dimensions;
    const isRear = angle === 'REAR';

    // Update bird's-eye camera & car marker
    root.getWorldPosition(this.worldCenter);
    this.bird.position.set(this.worldCenter.x, this.worldCenter.y + 12, this.worldCenter.z);
    this.bird.up.set(-Math.sin(root.rotation.y), 0, -Math.cos(root.rotation.y));
    this.bird.lookAt(this.worldCenter.x, this.worldCenter.y, this.worldCenter.z);

    this.marker.position.set(this.worldCenter.x, this.worldCenter.y + .18, this.worldCenter.z);
    this.marker.rotation.y = root.rotation.y;
    this.frontLeftWheelMarker.rotation.y = -steeringAngle;
    this.frontRightWheelMarker.rotation.y = -steeringAngle;
    for (let i = 0; i < this.hazardBars.length; i++) {
      const bar = this.hazardBars[i]!;
      const sev = zones?.[i]?.severity ?? 'NONE';
      bar.visible = sev !== 'NONE';
      if (bar.visible) bar.material.color.setHex(SEVERITY_HEX[sev]);
    }

    // Update dynamic trajectory ribbons (curved along Ackermann path)
    this.guides.position.set(this.worldCenter.x, this.worldCenter.y + .06, this.worldCenter.z);
    this.guides.rotation.y = root.rotation.y;
    this.updateGuideGeometry(d.width * .48, d.length * .5, this.vehicle.config.wheelBase, steeringAngle, isRear);

    // Configure main directional camera for the active angle
    if (angle === 'REAR') {
      const camY = Math.min(1.08, Math.max(.82, d.height * .62));
      this.dirCam.fov = 92;
      this.dirCam.updateProjectionMatrix();
      this.localPos.set(0, camY, d.length * .5 - .02);
      this.localLook.set(0, 0, d.length * .5 + 3.4);
      this.dirCam.position.copy(this.localPos).applyMatrix4(root.matrixWorld);
      this.dirCam.up.set(0, 1, 0);
      this.dirCam.lookAt(this.localLook.applyMatrix4(root.matrixWorld));
    } else if (angle === 'FRONT') {
      const camY = Math.min(1.00, Math.max(.72, d.height * .54));
      this.dirCam.fov = 92;
      this.dirCam.updateProjectionMatrix();
      this.localPos.set(0, camY, -d.length * .5 + .02);
      this.localLook.set(0, 0, -d.length * .5 - 3.4);
      this.dirCam.position.copy(this.localPos).applyMatrix4(root.matrixWorld);
      this.dirCam.up.set(0, 1, 0);
      this.dirCam.lookAt(this.localLook.applyMatrix4(root.matrixWorld));
    } else if (angle === 'SURROUND_3D') {
      // Elevated oblique 3D chase view: shows real 3D car + mirrors + corridor walls
      this.dirCam.fov = 66;
      this.dirCam.updateProjectionMatrix();
      this.localPos.set(0, Math.max(2.65, d.height * 1.75), d.length * .5 + 2.35);
      this.localLook.set(0, d.height * .22, -d.length * .55);
      this.dirCam.position.copy(this.localPos).applyMatrix4(root.matrixWorld);
      this.dirCam.up.set(0, 1, 0);
      this.dirCam.lookAt(this.localLook.applyMatrix4(root.matrixWorld));
    }

    const previous = this.renderer.getRenderTarget();
    this.renderer.getViewport(this.prevViewport);
    this.renderer.getScissor(this.prevScissor);
    const scissorTest = this.renderer.getScissorTest();
    const autoClear = this.renderer.autoClear;
    const shadows = this.renderer.shadowMap.autoUpdate;
    const visible = root.visible;

    try {
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.setRenderTarget(this.target);
      this.renderer.setScissorTest(true);
      this.renderer.autoClear = true;

      this.guides.visible = true;
      const mainX = this.splitBirdEye ? BIRD_W : 0;
      const mainW = this.splitBirdEye ? MAIN_W : TARGET_W;

      if (this.splitBirdEye) {
        // Left 36%: Bird's-eye transparent-chassis surround view
        root.visible = false;
        this.marker.visible = true;
        this.renderer.setViewport(0, 0, BIRD_W, TARGET_H);
        this.renderer.setScissor(0, 0, BIRD_W, TARGET_H);
        this.renderer.render(this.scene, this.bird);
        this.renderCount++;
      }

      this.marker.visible = false;
      if (angle === 'SIDE_NARROW') {
        // Show real exterior flanks & front wheels next to curbs/walls
        root.visible = visible;
        const halfMainW = Math.floor(mainW / 2);
        for (const [idx, sign] of ([-1, 1] as const).entries()) {
          this.localPos.set(sign * (d.width * .50 + .08), Math.max(.85, d.height * .62), -d.wheelBase * .12);
          this.localLook.set(sign * (d.width * .56 + .20), 0, -d.length * .78);
          this.sideCam.position.copy(this.localPos).applyMatrix4(root.matrixWorld);
          this.sideCam.up.set(0, 1, 0);
          this.sideCam.lookAt(this.localLook.applyMatrix4(root.matrixWorld));
          const vx = mainX + idx * halfMainW;
          const vw = idx === 0 ? halfMainW : mainW - halfMainW;
          this.renderer.setViewport(vx, 0, vw, TARGET_H);
          this.renderer.setScissor(vx, 0, vw, TARGET_H);
          this.renderer.render(this.scene, this.sideCam);
          this.renderCount++;
        }
      } else {
        // In SURROUND_3D, keep the real 3D car visible for spatial awareness!
        root.visible = angle === 'SURROUND_3D' ? visible : false;
        this.renderer.setViewport(mainX, 0, mainW, TARGET_H);
        this.renderer.setScissor(mainX, 0, mainW, TARGET_H);
        this.renderer.render(this.scene, this.dirCam);
        this.renderCount++;
      }
    } finally {
      this.marker.visible = false;
      this.guides.visible = false;
      root.visible = visible;
      this.renderer.shadowMap.autoUpdate = shadows;
      this.renderer.autoClear = autoClear;
      this.renderer.setRenderTarget(previous);
      this.renderer.setViewport(this.prevViewport);
      this.renderer.setScissor(this.prevScissor);
      this.renderer.setScissorTest(scissorTest);
    }
  }

  private evalAckermann(
    sx: number,
    z0: number,
    s: number,
    radius: number,
    cz: number,
    straight: boolean,
    isRear: boolean,
  ): [number, number] {
    if (straight) return [sx, z0 + (isRear ? s : -s)];
    const dx0 = sx - radius;
    const dz0 = z0 - cz;
    const a = (isRear ? -1 : 1) * (s / radius);
    const ca = Math.cos(a), sa = Math.sin(a);
    return [radius + dx0 * ca - dz0 * sa, cz + dx0 * sa + dz0 * ca];
  }

  private updateGuideGeometry(
    halfW: number,
    halfL: number,
    wheelBase: number,
    steeringAngle: number,
    isRear: boolean,
  ): void {
    const z0 = isRear ? halfL + .08 : -halfL - .08;
    const straight = Math.abs(steeringAngle) < .008;
    const radius = straight ? 0 : wheelBase / Math.tan(steeringAngle);
    const cz = wheelBase * .5;

    for (const [side, geo] of [[-1, this.leftGuideGeo], [1, this.rightGuideGeo]] as const) {
      const attr = geo.getAttribute('position') as THREE.BufferAttribute;
      const sx = side * halfW;
      for (let i = 0; i <= GUIDE_SEGMENTS; i++) {
        const s = (i / GUIDE_SEGMENTS) * GUIDE_MAX_DIST;
        const [px, pz] = this.evalAckermann(sx, z0, s, radius, cz, straight, isRear);
        const [nx, nz] = this.evalAckermann(sx, z0, s + .05, radius, cz, straight, isRear);
        const tx = nx - px, tz = nz - pz;
        const len = Math.hypot(tx, tz) || 1;
        // Perpendicular in XZ plane
        const rx = (-tz / len) * RIBBON_HALF_W;
        const rz = (tx / len) * RIBBON_HALF_W;
        attr.setXYZ(i * 2, px - rx, 0, pz - rz);
        attr.setXYZ(i * 2 + 1, px + rx, 0, pz + rz);
      }
      attr.needsUpdate = true;
    }

    for (let c = 0; c < this.crossbarGeos.length; c++) {
      const dist = CROSSBAR_DISTS[c]!;
      const geo = this.crossbarGeos[c]!;
      const attr = geo.getAttribute('position') as THREE.BufferAttribute;
      const [lx, lz] = this.evalAckermann(-halfW, z0, dist, radius, cz, straight, isRear);
      const [rx, rz] = this.evalAckermann(halfW, z0, dist, radius, cz, straight, isRear);
      const dx = rx - lx, dz = rz - lz;
      const len = Math.hypot(dx, dz) || 1;
      const px = (-dz / len) * .028;
      const pz = (dx / len) * .028;
      for (let i = 0; i <= 6; i++) {
        const f = i / 6;
        const x = lx + dx * f;
        const z = lz + dz * f;
        attr.setXYZ(i * 2, x - px, .005, z - pz);
        attr.setXYZ(i * 2 + 1, x + px, .005, z + pz);
      }
      attr.needsUpdate = true;
    }
  }

  public dispose(): void {
    if (this.overlay) {
      this.overlay.removeFromParent();
      this.overlay.geometry.dispose();
    }
    const disposeGroup = (group: THREE.Group) => {
      group.removeFromParent();
      group.traverse(o => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.LineSegments || o instanceof THREE.LineLoop) {
          o.geometry.dispose();
          if (Array.isArray(o.material)) o.material.forEach(m => m.dispose());
          else o.material.dispose();
        }
      });
    };
    disposeGroup(this.marker);
    disposeGroup(this.guides);
    this.target.dispose();
    this.material.dispose();
  }
}
