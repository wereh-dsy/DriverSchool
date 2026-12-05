import { buildMiata2026Cabin } from './Miata2026Cabin';
import { buildCadillacXT52027Cabin } from './CadillacXT52027Cabin';
import { AudiRS72025MMI, AUDI_RS7_CAMERA_VIEWPORT } from './AudiRS72025MMI';
import { buildAudiRS72025Cabin } from './AudiRS72025Cabin';
import { buildBMWM42026Cabin } from './BMWM42026Cabin';
import { BMWM42026CenterDisplay, BMW_M4_CAMERA_VIEWPORT } from './BMWM42026CenterDisplay';
import { buildMaybachS680Cabin } from './MaybachS680Cabin';
import { buildTank500Cabin } from './Tank500Cabin';
import { buildQinPlusCabin } from './QinPlusCabin';
import { buildDenzaZ9GTDmCabin } from './DenzaZ9GTDmCabin';
import { buildMagotanB9Cabin } from './MagotanB9Cabin';
import { buildSylphy2026Cabin } from './Sylphy2026Cabin';
import { buildHongqiH9Cabin } from './HongqiH9Cabin';
import type { HongqiH9CenterDisplay } from './HongqiH9CenterDisplay';
import { addJeskoInteriorCanopy } from './JeskoCanopy';
import * as THREE from 'three';
import { addJeskoAttackCabin } from './JeskoAttackCabin';
import { buildSU7MaxCabin, type SU7MaxCabinState } from './SU7MaxCabin';
import { VehicleAssetRegistry } from './VehicleAssetRegistry';
import { TaycanCabinDisplays } from './TaycanCabinDisplays';
import { createPrancingHorseBadge } from './PrancingHorseBadge';
import { buildBMW530Cabin, type BMW530CabinState } from './BMW530Cabin';
import { buildMercedesE300LCabin, type MercedesE300LCabinState } from './MercedesE300LCabin';
import { buildGolfGTICabin, type GolfGTICabinState } from './GolfGTICabin';
import { applyExecutiveCabinAppearance } from './ExecutiveCabinAppearance';
import { NavigationCenterDisplay } from './NavigationCenterDisplay';
import { cabinAmbientTarget } from './CabinLightResponse';
import { buildTeslaModelYCabin } from './TeslaModelYCabin';
import { buildLiI9Cabin } from './LiI9Cabin';
import { LI_I9_SCREEN } from './LiI9PanoramicDisplay';
import type { SurroundViewCameraAngle } from '../control/SurroundViewController';

import {
  InstrumentCluster,
  type InstrumentTelemetry,
} from './InstrumentCluster';
import type { VehicleVisualConfig, Vector3Tuple } from './VehicleVisualConfig';
import { frontDoorSkinAnchor, frontWindowAnchors } from './VehicleExterior';
import { fitInstrumentBinnacle, instrumentBinnacleShape, instrumentBinnacleOpening } from './InstrumentBinnacle';
import { cockpitStructuralAnchors, type CockpitStructuralAnchors } from './CockpitLayout';

const setPosition = (object: THREE.Object3D, value: Vector3Tuple): void => {
  object.position.set(value[0], value[1], value[2]);
};

const makeBox = (
  name: string,
  size: Vector3Tuple,
  position: Vector3Tuple,
  material: THREE.Material,
): THREE.Mesh<THREE.BoxGeometry, THREE.Material> => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.name = name;
  setPosition(mesh, position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
};

/** Closed low-poly sections: continuous surfaces without overlapping box slabs. */
const makeSectionShell = (
  name: string,
  sections: readonly { x: number; profile: readonly (readonly [y: number, z: number])[] }[],
  material: THREE.Material,
  axis: 'x' | 'z' = 'x',
): THREE.Mesh => {
  const positions: number[] = [];
  const indices: number[] = [];
  const count = sections[0]!.profile.length;
  for (const section of sections) {
    for (const [y, z] of section.profile) {
      positions.push(...(axis === 'x' ? [section.x, y, z] : [z, y, section.x]));
    }
  }
  for (let section = 0; section < sections.length - 1; section++) {
    const a = section * count, b = a + count;
    for (let i = 0; i < count; i++) {
      const next = (i + 1) % count;
      indices.push(a + i, b + i, b + next, a + i, b + next, a + next);
    }
  }
  const end = (sections.length - 1) * count;
  for (let i = 1; i < count - 1; i++) {
    indices.push(0, i, i + 1, end, end + i + 1, end + i);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
};

export interface CenterCameraTarget {
  readonly mesh: THREE.Mesh;
  readonly planeWidth: number;
  readonly planeHeight: number;
  readonly viewport: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly splitBirdEye: boolean;
}

export interface DisplayClickAction {
  readonly consumed: boolean;
  readonly toggleAngle?: boolean;
  readonly setAngle?: SurroundViewCameraAngle;
  readonly driveMode?: import('../config').VehicleDriveMode;
}

/**
 * Programmatic cockpit shell.  Geometry remains intentionally inexpensive,
 * but is assembled as real layered parts rather than a single interior box.
 */
export class Cockpit extends THREE.Group {
  public readonly steeringWheelRotationGroup = new THREE.Group();
  public readonly steeringWheelBase = new THREE.Group();
  public readonly gearLever = new THREE.Group();
  public readonly instrumentCluster: InstrumentCluster;

  public readonly layout: CockpitStructuralAnchors;
  private readonly steeringWheelLockRadians: number;
  private readonly consoleWidth: number;
  private readonly floorY: number;
  private ambientMaterial: THREE.MeshStandardMaterial | null = null;
  private rs7DriveMode: InstrumentTelemetry['driveMode'];
  private rs7Cabin?: ReturnType<typeof buildAudiRS72025Cabin>;
  private ambientLevel = 0;
  private readonly ambientSpills: THREE.PointLight[] = [];
  private bmwCabin: BMW530CabinState | null = null;
  private su7Cabin?: SU7MaxCabinState;
  private jeskoCabin?: ReturnType<typeof addJeskoAttackCabin>;
  private tankCabin?: ReturnType<typeof buildTank500Cabin>;
  private qinCabin?: ReturnType<typeof buildQinPlusCabin>;
  private denzaCabin?: ReturnType<typeof buildDenzaZ9GTDmCabin>;
  private magotanCabin?: ReturnType<typeof buildMagotanB9Cabin>;
  private miataCabin?: ReturnType<typeof buildMiata2026Cabin>;
  private sylphyCabin?: ReturnType<typeof buildSylphy2026Cabin>;
  private hongqiCenter?: HongqiH9CenterDisplay;
  private mercedesCabin: MercedesE300LCabinState | null = null;
  public readonly gtiCabin?: GolfGTICabinState;
  public readonly taycanDisplays?: TaycanCabinDisplays;
  private readonly displayAssets?: VehicleAssetRegistry;
  private navigationDisplay?: NavigationCenterDisplay | BMWM42026CenterDisplay | AudiRS72025MMI;
  private mSetupControls?: Pick<ReturnType<typeof buildBMWM42026Cabin>, 'presetKeys' | 'consoleKeys'>;
  private navigationScreenMesh?: THREE.Mesh;
  private navigationScreenSize?: { width: number; height: number };
  private navigationScreenMaterial?: THREE.MeshStandardMaterial;
  private navigationScreenLevel = 0;
  private backlightMaterial: THREE.MeshStandardMaterial | null = null;

  public constructor(public readonly config: VehicleVisualConfig, assets?: VehicleAssetRegistry) {
    super();
    this.name = 'Cockpit';
    this.displayAssets = config.instrumentCluster.displayStyle === 'ev-premium' ? assets ?? new VehicleAssetRegistry() : assets;
    this.steeringWheelLockRadians = THREE.MathUtils.degToRad(config.steeringWheelLockDegrees);
    this.layout = cockpitStructuralAnchors(config);
    this.consoleWidth = this.layout.consoleWidth;
    this.floorY = this.layout.floorHeight;

    if (config.body.design === 'audi-rs7-c8') {
      const cabin = this.rs7Cabin = buildAudiRS72025Cabin(this, config, this.steeringWheelBase, this.steeringWheelRotationGroup, this.gearLever);
      this.instrumentCluster = this.addInstrumentCluster(config);
      if (config.navigationDisplay) this.attachNavigationScreen(cabin.upperDisplay, new AudiRS72025MMI(this.displayAssets));
      this.ambientMaterial = cabin.ambient; this.backlightMaterial = cabin.backlight;
      this.ambientSpills.push(cabin.spill);
      return;
    }
    if (config.body.design === 'cadillac-xt5') {
      const cabin = buildCadillacXT52027Cabin(this);
      this.instrumentCluster = this.addInstrumentCluster(config);
      this.ambientMaterial = cabin.ambient;
      this.backlightMaterial = cabin.backlight;
      return;
    }

    if (config.body.design === 'bmw-g82') {
      const cabin = buildBMWM42026Cabin(this);
      this.mSetupControls = cabin;
      const cluster = this.instrumentCluster = new InstrumentCluster(config.instrumentCluster, assets);
      cluster.position.set(...config.instrumentClusterTransform.position);
      cluster.rotation.set(...config.instrumentClusterTransform.rotation);
      cluster.scale.setScalar(config.instrumentClusterTransform.scale ?? 1);
      this.add(cluster);
      if (config.navigationDisplay) this.attachNavigationScreen(cabin.display, new BMWM42026CenterDisplay());
      this.ambientMaterial = cabin.ambient;
      this.backlightMaterial = cabin.backlight;
      this.ambientSpills.push(cabin.spill);
      return;
    }

    if (config.instrumentCluster.displayStyle === 'li-i9-home') {
      this.instrumentCluster = this.addInstrumentCluster(config);
      this.ambientMaterial = buildLiI9Cabin(this, this.steeringWheelBase, this.steeringWheelRotationGroup, config, assets);
      return;
    }

    if (config.body.exterior === 'tesla-model-y') {
      this.instrumentCluster = this.addInstrumentCluster(config);
      this.ambientMaterial = buildTeslaModelYCabin(this, config, this.steeringWheelBase, this.steeringWheelRotationGroup);
      return;
    }
    if (config.body.design === 'miata-nd') {
      this.miataCabin = buildMiata2026Cabin(this, config);
      this.instrumentCluster = this.miataCabin.instrument; return;
    }
    if (config.body.design === 'sylphy-2026') {
      this.sylphyCabin = buildSylphy2026Cabin(this, config, this, assets);
      this.instrumentCluster = this.sylphyCabin.instrument; return;
    }
    if (config.body.design === 'hongqi-h9') {
      const cabin = buildHongqiH9Cabin(this, config, this.steeringWheelBase, this.steeringWheelRotationGroup, this.gearLever);
      this.instrumentCluster = this.addInstrumentCluster(config);
      this.ambientMaterial = cabin.ambient;
      this.backlightMaterial = cabin.keys;
      this.hongqiCenter = cabin.centerDisplay;
      return;
    }
    if (config.body.design === 'magotan-b9') {
      this.magotanCabin = buildMagotanB9Cabin(this, config, this, assets);
      this.instrumentCluster = this.magotanCabin.instrument; return;
    }
    if (config.body.design === 'qin-plus') {
      this.qinCabin = buildQinPlusCabin(this, config, this);
      this.instrumentCluster = this.qinCabin.instrument; return;
    }
    if (config.body.design === 'denza-z9gt') {
      this.denzaCabin = buildDenzaZ9GTDmCabin(this, config, this);
      this.instrumentCluster = this.denzaCabin.instrument; return;
    }
    if (config.body.design === 'tank-500') {
      this.tankCabin = buildTank500Cabin(this, config, this);
      this.instrumentCluster = this.tankCabin.instrument; return;
    }

    if (config.body.exterior === 'xiaomi-su7') {
      this.su7Cabin=buildSU7MaxCabin(this,config,this);
      this.instrumentCluster=this.su7Cabin.instrument;return;
    }
    if (config.body.design === 'golf-gti') {
      this.gtiCabin = buildGolfGTICabin(this, config, this, assets);
      this.instrumentCluster = this.gtiCabin.instrument; return;
    }
    if (config.body.design === 'bmw-g38') {
      this.bmwCabin = buildBMW530Cabin(this, config, this, assets);
      this.instrumentCluster = this.bmwCabin.instrument;
      return;
    }
    if (config.body.design === 'maybach-z223') {
      this.mercedesCabin = buildMaybachS680Cabin(this, config, this, assets);
      this.instrumentCluster = this.mercedesCabin.instrument; return;
    }
    if (config.body.design === 'mercedes-v214') {
      this.mercedesCabin = buildMercedesE300LCabin(this, config, this, assets);
      this.instrumentCluster = this.mercedesCabin.instrument;
      return;
    }

    const interior = new THREE.MeshStandardMaterial({
      color: config.body.interiorColor,
      roughness: 0.86,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const dark = new THREE.MeshStandardMaterial({
      color: 0x171a1e,
      roughness: 0.84,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const softTrim = new THREE.MeshStandardMaterial({
      color: 0x34383d,
      roughness: 0.94,
      side: THREE.DoubleSide,
    });
    const satin = new THREE.MeshStandardMaterial({
      color: 0x858b90,
      roughness: 0.36,
      metalness: 0.52,
    });
    const headliner = new THREE.MeshStandardMaterial({
      color: 0x8f918d,
      roughness: 1,
      metalness: 0,
      emissive: 0x171817,
      emissiveIntensity: 0.32,
      side: THREE.DoubleSide,
    });

    const jesko = config.body.design === 'jesko-attack';
    if (!jesko) this.addDashboard(config, interior, dark, softTrim, satin);
    this.instrumentCluster = this.addInstrumentCluster(config);
    this.addSteeringAssembly(config, dark, satin);
    if (!jesko) this.addCentreConsole(config, interior, dark, satin);
    else { this.gearLever.name = 'LST compact selector panel'; this.add(this.gearLever); }
    if (this.instrumentCluster.premiumEVFace) this.taycanDisplays = new TaycanCabinDisplays(this, this.displayAssets!, this.instrumentCluster.premiumEVFace);
    this.addFootwells(config, dark);
    this.addDoors(config, interior, softTrim, satin);
    this.addWindshieldFrame(config, dark, headliner);
    if (config.body.design === 'jesko-attack') this.jeskoCabin = addJeskoAttackCabin(this, config, this.instrumentCluster);
    if (config.body.design === 'executive') this.addExecutiveCabinCompletion(config, interior, softTrim, satin, dark);
    if (config.interiorAmbientLighting) this.addAmbientLighting(config);
    if (config.body.design === 'executive') applyExecutiveCabinAppearance(this, config, assets);
    if (config.navigationDisplay && (config.instrumentCluster.displayStyle === 'executive-virtual' ||
      config.instrumentCluster.displayStyle === 'suv-virtual')) {
      const glass = this.getObjectByName('Executive upper centre display glass') ?? this.getObjectByName('Infotainment display');
      if (glass instanceof THREE.Mesh) this.attachNavigationScreen(glass);
    }
  }

  /**
   * The navigation canvas owns a display plane and a cloned material. The
   * physical glass, its bezel and every other cabin surface keep their shared
   * atlas, so a map redraw can never repaint the console or steering wheel.
   */
  private attachNavigationScreen(glass: THREE.Mesh, display?: BMWM42026CenterDisplay | AudiRS72025MMI): void {
    const m4 = display instanceof BMWM42026CenterDisplay;
    const parent = glass.parent;
    const source = glass.material;
    if (!parent || Array.isArray(source)) return;
    this.navigationDisplay = display ?? new NavigationCenterDisplay();
    const material = source.clone() as THREE.MeshStandardMaterial;
    material.name = m4 ? 'M4 Curved Display emissive layer' : 'Executive centre navigation screen';
    material.map = this.navigationDisplay.texture;
    material.emissiveMap = this.navigationDisplay.texture;
    material.emissive.set(0xffffff);
    material.color.set(0xffffff);
    // The screen is self-lit; the atlas relief/roughness maps belong to trim.
    material.bumpMap = null;
    material.roughnessMap = null;
    material.alphaMap = null;
    material.roughness = .30;
    material.metalness = 0;
    material.side = THREE.FrontSide;
    if (material instanceof THREE.MeshPhysicalMaterial) {
      material.clearcoat = m4 ? .025 : .08;
      material.clearcoatRoughness = .22;
      if (m4) material.specularIntensity = .16;
    }
    material.envMapIntensity = m4 ? .02 : .03;
    material.emissiveIntensity = .78;
    material.toneMapped = false;
    material.needsUpdate = true;
    const parameters = glass.geometry instanceof THREE.BoxGeometry ? glass.geometry.parameters : undefined;
    // Preserve the navigation canvas aspect inside the glass aperture.
    const availableWidth = Math.max(.05, (parameters?.width ?? .32) - .004);
    const availableHeight = Math.max(.04, (parameters?.height ?? .116) - .004);
    const aspect = this.navigationDisplay.texture.image.width / this.navigationDisplay.texture.image.height;
    const width = Math.min(availableWidth, availableHeight * aspect);
    const height = width / aspect;
    const depth = parameters?.depth ?? .006;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
    screen.name = m4 ? 'M4 live center display' : display instanceof AudiRS72025MMI ? 'RS7 live MMI display' : 'Executive centre navigation screen';
    screen.position.copy(glass.position);
    // Sit just proud of the glass front; the display never modifies the glass.
    screen.position.z += depth * .5 + .0012;
    screen.castShadow = false;
    screen.receiveShadow = false;
    screen.renderOrder = 2;
    parent.add(screen);
    this.navigationScreenMesh = screen;
    this.navigationScreenSize = { width, height };
    this.navigationScreenMaterial = material;
    this.navigationScreenLevel = 0;
  }

  /** Positive input means steer right; the wheel turns clockwise for the driver. */
  public setSteeringInput(normalizedInput: number): void {
    const input = THREE.MathUtils.clamp(normalizedInput, -1, 1);
    this.setSteeringWheelAngle(-input * this.steeringWheelLockRadians * 0.5);
  }

  /** Positive local angle is counter-clockwise as viewed from the driver. */
  public setSteeringWheelAngle(angleRadians: number): void {
    this.steeringWheelRotationGroup.rotation.z = Number.isFinite(angleRadians)
      ? angleRadians
      : 0;
    this.instrumentCluster.setDisplaySteeringAngle(this.steeringWheelRotationGroup.rotation.z);
  }

  /** Alias used by game loops that update normalized steering every frame. */
  public updateSteering(normalizedInput: number): void {
    this.setSteeringInput(normalizedInput);
  }

  /** Updates every cockpit instrument from one render-facing state object. */
  public handleDisplayClickAction(raycaster: THREE.Raycaster): DisplayClickAction {
    if (this.instrumentCluster.cadillacXT5Face) return this.instrumentCluster.cadillacXT5Face.click(raycaster);
    const unwrap = (res: boolean | DisplayClickAction | undefined): DisplayClickAction =>
      res === undefined ? { consumed: false } : typeof res === 'boolean' ? { consumed: res } : res;
    if (this.sylphyCabin) return unwrap(this.sylphyCabin.click(raycaster));
    if (this.hongqiCenter) return this.hongqiCenter.click(raycaster);
    if (this.magotanCabin) return unwrap(this.magotanCabin.click(raycaster));
    if (this.qinCabin) return unwrap(this.qinCabin.click(raycaster));
    if (this.denzaCabin) return unwrap(this.denzaCabin.click(raycaster));
    if (this.tankCabin) return unwrap(this.tankCabin.click(raycaster));
    if (this.su7Cabin) return unwrap(this.su7Cabin.click(raycaster));
    if (this.rs7Cabin) {
      if(raycaster.intersectObject(this.rs7Cabin.rsModeKey,false)[0]) return {consumed:true,driveMode:this.rs7DriveMode==='SPORT'?'SPORT_PLUS':'SPORT'};
      if(raycaster.intersectObject(this.rs7Cabin.viewKey,false)[0]) return {consumed:this.instrumentCluster.cycleAudiRSView()};
    }
    if (this.navigationDisplay instanceof AudiRS72025MMI && this.navigationScreenMesh) {
      const hit = raycaster.intersectObject(this.navigationScreenMesh, false)[0];
      return hit?.uv ? this.navigationDisplay.click(hit.uv) : { consumed: false };
    }
    if (this.navigationDisplay instanceof BMWM42026CenterDisplay && this.navigationScreenMesh) {
      const wheelKey = this.mSetupControls && raycaster.intersectObjects(this.mSetupControls.presetKeys, false)[0];
      if (wheelKey) return { consumed: true,
        driveMode: wheelKey.object === this.mSetupControls?.presetKeys[0] ? 'SPORT' : 'SPORT_PLUS' };
      const keys = this.mSetupControls?.consoleKeys;
      const consoleKey = keys && raycaster.intersectObject(keys, false)[0];
      if (keys && consoleKey) {
        const { x, y } = keys.worldToLocal(consoleKey.point);
        // The SETUP and M MODE buttons share the first half of the upper row.
        if (x < -.075 && y < -.005 && y > -.120) return { consumed: this.navigationDisplay.openSetup() };
      }
      const hit = raycaster.intersectObject(this.navigationScreenMesh, false)[0];
      return hit?.uv ? this.navigationDisplay.click(hit.uv) : { consumed: false };
    }
    return unwrap(this.gtiCabin?.click(raycaster) ?? this.taycanDisplays?.click(raycaster) ?? this.bmwCabin?.click(raycaster) ?? this.mercedesCabin?.click(raycaster));
  }

  public handleDisplayClick(raycaster: THREE.Raycaster): boolean {
    return this.handleDisplayClickAction(raycaster).consumed;
  }

  public prepareDisplayAssets():Promise<void> {
    return this.navigationDisplay instanceof AudiRS72025MMI?this.navigationDisplay.ready:Promise.resolve();
  }
  public disposeDisplayAssets():void {
    if(this.navigationDisplay instanceof AudiRS72025MMI)this.navigationDisplay.disposeArtwork();
  }
  public cycleCenterDisplayPage(): boolean {
    if (this.instrumentCluster.cadillacXT5Face) return this.instrumentCluster.cadillacXT5Face.cyclePage();
    if (this.navigationDisplay instanceof AudiRS72025MMI || this.navigationDisplay instanceof BMWM42026CenterDisplay) return this.navigationDisplay.cyclePage();
    if (this.miataCabin) { this.miataCabin.cyclePage(); return true; }
    if (this.sylphyCabin) { this.sylphyCabin.cyclePage(); return true; }
    if (this.hongqiCenter) return this.hongqiCenter.cyclePage();
    if (this.magotanCabin) { this.magotanCabin.cyclePage(); return true; }
    if (this.qinCabin) { this.qinCabin.cyclePage(); return true; }
    if (this.denzaCabin) { this.denzaCabin.cyclePage(); return true; }
    if (this.tankCabin) { this.tankCabin.cyclePage(); return true; }
    if (this.su7Cabin) { this.su7Cabin.cyclePage(); return true; }
    if (this.gtiCabin) { this.gtiCabin.cyclePage(); return true; }
    if (this.taycanDisplays) { this.taycanDisplays.center.cyclePage(); return true; }
    if (this.mercedesCabin) { this.mercedesCabin.cyclePage(); return true; }
    if (!this.bmwCabin) return false;
    this.bmwCabin.cyclePage(); return true;
  }

  public isParkingViewActive(): boolean {
    if (this.instrumentCluster.cadillacXT5Face) return this.instrumentCluster.cadillacXT5Face.parking;
    if (this.su7Cabin) return this.su7Cabin.center.isParkingView;
    if (this.qinCabin) return this.qinCabin.center.isParkingView;
    if (this.denzaCabin) return this.denzaCabin.center.isParkingView;
    if (this.tankCabin) return this.tankCabin.center.isParkingView;
    if (this.taycanDisplays) return this.taycanDisplays.center.isParkingView;
    if (this.sylphyCabin) return this.sylphyCabin.center.isParkingView;
    if (this.hongqiCenter) return this.hongqiCenter.parking;
    if (this.magotanCabin) return this.magotanCabin.center.isParkingView;
    if (this.mercedesCabin?.isParkingView) return this.mercedesCabin.isParkingView();
    if (this.navigationDisplay) return this.navigationDisplay.effectiveParking;
    return false;
  }

  public getParkingCameraTarget(): CenterCameraTarget | null {
    if (this.instrumentCluster.cadillacXT5Face) return this.instrumentCluster.cadillacXT5Face.parkingTarget;
    if (this.hongqiCenter) return this.hongqiCenter.parkingTarget;
    if (this.instrumentCluster.liI9Face) return {
      mesh: this.instrumentCluster.liI9Face.screen,
      planeWidth: LI_I9_SCREEN.width, planeHeight: LI_I9_SCREEN.height,
      viewport: LI_I9_SCREEN.cameraViewport, splitBirdEye: false,
    };
    if (this.su7Cabin) {
      return {
        mesh: this.su7Cabin.screen,
        planeWidth: .344,
        planeHeight: .2083,
        viewport: { x: 16 / 1024, y: 54 / 620, width: 992 / 1024, height: 492 / 620 },
        splitBirdEye: true,
      };
    }
    if (this.qinCabin) {
      return {
        mesh: this.qinCabin.center.screen,
        planeWidth: .236,
        planeHeight: .143,
        viewport: { x: 16 / 1024, y: 48 / 620, width: 992 / 1024, height: 498 / 620 },
        splitBirdEye: true,
      };
    }
    if (this.denzaCabin) {
      return {
        mesh: this.denzaCabin.center.screen,
        planeWidth: this.denzaCabin.center.screenWidth,
        planeHeight: this.denzaCabin.center.screenHeight,
        viewport: this.denzaCabin.center.cameraViewport,
        splitBirdEye: true,
      };
    }
    if (this.tankCabin) {
      return {
        mesh: this.tankCabin.center.screen,
        planeWidth: .325,
        planeHeight: .183,
        viewport: { x: 20 / 1200, y: 78 / 650, width: 1160 / 1200, height: 506 / 650 },
        splitBirdEye: true,
      };
    }
    if (this.taycanDisplays) {
      return {
        mesh: this.taycanDisplays.center.surface.glass,
        planeWidth: this.taycanDisplays.center.surface.width,
        planeHeight: this.taycanDisplays.center.surface.height,
        viewport: { x: 492 / 1200, y: 124 / 500, width: 606 / 1200, height: 320 / 500 },
        splitBirdEye: false,
      };
    }
    if (this.config.instrumentCluster.displayStyle === 'ev-center') {
      const screen = this.instrumentCluster.getObjectByName('Electric energy and driving display');
      if (screen instanceof THREE.Mesh) {
        return {
          mesh: screen,
          planeWidth: .342,
          planeHeight: .213,
          viewport: { x: 350 / 1024, y: 58 / 640, width: 662 / 1024, height: 524 / 640 },
          splitBirdEye: false,
        };
      }
    }
    if (this.sylphyCabin) {
      return {
        mesh: this.sylphyCabin.screen,
        planeWidth: .298,
        planeHeight: .132,
        viewport: { x: 328 / 1280, y: 134 / 720, width: 916 / 1280, height: 408 / 720 },
        splitBirdEye: true,
      };
    }
    if (this.magotanCabin) {
      return {
        mesh: this.magotanCabin.screen,
        planeWidth: .342,
        planeHeight: .192,
        viewport: { x: 328 / 1280, y: 134 / 720, width: 916 / 1280, height: 408 / 720 },
        splitBirdEye: true,
      };
    }
    if (this.mercedesCabin?.parkingTarget) return this.mercedesCabin.parkingTarget;
    if (this.navigationScreenMesh && this.navigationScreenSize) {
      return {
        mesh: this.navigationScreenMesh,
        planeWidth: this.navigationScreenSize.width,
        planeHeight: this.navigationScreenSize.height,
        viewport: this.navigationDisplay instanceof AudiRS72025MMI ? AUDI_RS7_CAMERA_VIEWPORT
          : this.navigationDisplay instanceof BMWM42026CenterDisplay ? BMW_M4_CAMERA_VIEWPORT
          : { x: 16 / 1024, y: 58 / 370, width: 992 / 1024, height: 304 / 370 },
        splitBirdEye: !(this.navigationDisplay instanceof BMWM42026CenterDisplay),
      };
    }
    const legacy = this.getObjectByName('Infotainment display');
    if (legacy instanceof THREE.Mesh) {
      const params = legacy.geometry instanceof THREE.BoxGeometry ? legacy.geometry.parameters : undefined;
      return {
        mesh: legacy,
        planeWidth: params?.width ?? .2,
        planeHeight: params?.height ?? .1,
        viewport: { x: 0, y: 0, width: 1, height: 1 },
        splitBirdEye: this.config.parkingCamera?.surroundView === true,
      };
    }
    return null;
  }

  /** Updates every cockpit instrument from one render-facing state object. */
  public updateInstruments(telemetry: InstrumentTelemetry, deltaTime = 1 / 60): void {
    this.instrumentCluster.update(telemetry, deltaTime);
    this.miataCabin?.update(telemetry, deltaTime);
    this.sylphyCabin?.update(telemetry, deltaTime);
    this.hongqiCenter?.update(telemetry, deltaTime);
    this.magotanCabin?.update(telemetry, deltaTime);
    this.jeskoCabin?.update(telemetry, deltaTime);
    this.tankCabin?.update(telemetry, deltaTime);
    this.qinCabin?.update(telemetry, deltaTime);
    this.denzaCabin?.update(telemetry, deltaTime);
    this.su7Cabin?.update(telemetry,deltaTime);
    this.gtiCabin?.update(telemetry, deltaTime);
    this.bmwCabin?.update(telemetry, deltaTime);
    this.mercedesCabin?.update(telemetry, deltaTime);
    this.taycanDisplays?.update(telemetry, deltaTime);
    this.navigationDisplay?.update(telemetry, deltaTime);
    if(this.rs7Cabin)this.rs7DriveMode=telemetry.driveMode;
    const on = telemetry.ignitionOn ?? telemetry.engineRunning ?? true;
    const lampsOn = !!(telemetry.indicators?.positionLights || telemetry.indicators?.headlights || telemetry.indicators?.highBeam);
    const daylight = THREE.MathUtils.clamp(telemetry.ambientDaylight ?? 1, 0, 1);
    if (this.navigationScreenMaterial) {
      // Individually lit screen: visible in daylight, brighter at night without
      // spilling light or changing the surrounding cockpit materials.
      const target = !on ? 0 : this.navigationDisplay instanceof BMWM42026CenterDisplay
        ? .68 + .20 * daylight : .76 + .20 * (1 - daylight);
      this.navigationScreenLevel = THREE.MathUtils.damp(this.navigationScreenLevel, target, 7, deltaTime);
      this.navigationScreenMaterial.emissiveIntensity = this.navigationScreenLevel;
      this.navigationScreenMaterial.color.setScalar(this.navigationScreenLevel > .005 ? .045 : 0);
    }
    const profile = this.config.interiorAmbientLighting;
    if (profile && this.ambientMaterial) {
      const target = cabinAmbientTarget(profile, on, lampsOn, daylight);
      this.ambientLevel = THREE.MathUtils.damp(this.ambientLevel, target, profile.fadeResponse, deltaTime);
      this.ambientMaterial.emissiveIntensity = this.ambientLevel;
      const keyLevel = this.ambientLevel * (profile.backlightScale ?? 1.55);
      if (this.backlightMaterial) this.backlightMaterial.emissiveIntensity = keyLevel;
      if (this.rs7Cabin) {
        this.rs7Cabin.falloff.emissiveIntensity = this.ambientLevel * .55;
        this.rs7Cabin.climateMaterial.emissiveIntensity = on ? .50 + .25 * daylight : 0;
        this.rs7Cabin.climateMaterial.color.setScalar(on ? .03 : 0);
      }
      if (this.mSetupControls?.consoleKeys.material instanceof THREE.MeshStandardMaterial) {
        this.mSetupControls.consoleKeys.material.emissiveIntensity = on ? .10 + keyLevel * .42 : 0;
      }
      const fraction = this.ambientLevel / profile.nightIntensity;
      for (const spill of this.ambientSpills) spill.intensity = (spill.userData.nightIntensity as number) * fraction +
        (spill.userData.dayIntensity as number | undefined ?? 0) * daylight;
    }
  }

  private addAmbientLighting(config: VehicleVisualConfig): void {
    const profile = config.interiorAmbientLighting!;
    const material = this.ambientMaterial = new THREE.MeshStandardMaterial({
      color: 0x18242a, emissive: profile.color, emissiveIntensity: 0,
      roughness: .48, metalness: .1, toneMapped: false,
    });
    // Cool-white physical key backlight, separate from the coloured guide ribbons.
    const backlight = this.backlightMaterial = new THREE.MeshStandardMaterial({
      color: 0x101820, emissive: 0xdbe7ec, emissiveIntensity: 0,
      roughness: .44, metalness: .08, toneMapped: false,
    });
    const width = config.dashboard.dimensions[0], top = config.cabin.dashboardTopY;
    const rearZ = config.dashboard.position[2] + config.dashboard.dimensions[2] * .5;
    const transform = config.instrumentClusterTransform, pod = instrumentBinnacleShape(config);
    const half = (pod.halfWidth + pod.border) * (transform.scale ?? 1) + .014;
    for (const [a, b] of [[-width * .5, transform.position[0] - half], [transform.position[0] + half, width * .5]] as const) {
      this.add(makeBox('Ambient dashboard indirect ribbon', [b - a, .0025, .004], [(a + b) * .5, top - .079, rearZ + .033], material));
    }
    // Subtle return under the pod; no exposed luminous ring around the wheel.
    this.add(makeBox('Ambient instrument lower indirect edge', [half * 1.6, .002, .003],
      [transform.position[0], transform.position[1] - (pod.halfHeight + pod.border) * (transform.scale ?? 1) - .006, rearZ + .007], material));
    const stackX = config.gearLeverPosition[0], consoleY = config.gearLeverPosition[1] - .025;
    // A single transverse lip under the centre stack completes the horizontal
    // cabin line without wrapping the console in a bright ring.
    this.add(makeBox('Ambient console leading lip', [this.consoleWidth - .11, .0022, .003],
      [stackX, consoleY + .016, .020], material));
    const face = this.getObjectByName('Centre stack controls');
    for (const sign of [-1, 1]) {
      this.add(makeBox('Ambient console edge', [.0025, .003, .86],
        [stackX + sign * (this.consoleWidth * .5 - .023), consoleY + .017, .36], material));
      if (face) {
        face.add(makeBox('Ambient centre stack perimeter', [.002, .25, .002], [sign * (this.consoleWidth * .5 - .013), -.03, .009], material));
        face.add(makeBox('Climate key backlight', [.020, .0015, .001], [sign * .075, -.12, .015], backlight));
      }
      const keys = this.steeringWheelRotationGroup.getObjectByName(sign < 0 ? 'Left wheel key panel' : 'Right wheel key panel');
      if (keys) for (const y of [-.006, .006]) keys.add(makeBox('Wheel key backlight', [.008, .0014, .001], [0, y, .006], backlight));
      const light = new THREE.PointLight(profile.color, 0, .65, 2);
      light.name = 'Ambient footwell indirect fill'; light.position.set(sign * .43, this.floorY + .22, -.30);
      light.userData.nightIntensity = profile.footwellIntensity;
      light.castShadow = false; this.ambientSpills.push(light); this.add(light);
    }
    if (config.body.design === 'executive') {
      const opening = frontWindowAnchors(config);
      const rearZ = config.vehicleLength * .5 - config.body.trunkLength - .06;
      for (const sign of [-1, 1]) {
        for (const [a, b, y] of [[opening.frontBottomZ, opening.rearZ, opening.frontBottomY - .050],
          [opening.rearZ + .025, rearZ, config.body.trunkDeckY + .018]] as const) {
          this.add(makeBox('Ambient door upper trim', [.003, .0025, b - a],
            [sign * (opening.bottomHalfWidth - .058), y, (a + b) * .5], material));
        }
      }
      this.getObjectByName('Executive upper centre display assembly')?.add(makeBox('Ambient upper centre display lower edge', [.323, .002, .003],
        [0, -.068, .020], material));
      this.getObjectByName('Executive lower climate glass')?.add(makeBox('Executive climate key backlight', [.21, .0015, .0012],
        [0, -.026, .0105], backlight));
      const fill = new THREE.PointLight(profile.color, 0, 1.15, 2);
      fill.name = 'Ambient front fascia indirect fill'; fill.position.set(.25, .80, -.12);
      fill.userData.nightIntensity = profile.dashboardFillIntensity ?? .055;
      fill.castShadow = false; this.ambientSpills.push(fill); this.add(fill);
    }
  }

  /** Thin, connected trim and bulkhead panels preserve the real footwell volume. */
  private addExecutiveCabinCompletion(config: VehicleVisualConfig, interior: THREE.Material,
    softTrim: THREE.Material, satin: THREE.Material, dark: THREE.Material): void {
    const width = config.cabin.width;
    const stackX = config.gearLeverPosition[0];
    const fascia = new THREE.MeshStandardMaterial({ color: 0x41474d, roughness: .68, metalness: .08,
      side: THREE.DoubleSide });
    // The upper screen continues the transverse dashboard; the existing lower
    // inclined control panel remains below it.
    const upperDisplay = new THREE.Group();
    upperDisplay.name = 'Executive upper centre display assembly';
    upperDisplay.position.set(0, this.layout.driverView ? .014 : .026, .016);
    upperDisplay.add(makeBox('Executive upper display surround', [.349, .145, .023], [0, 0, 0], fascia));
    const screen = new THREE.MeshStandardMaterial({ color: 0x12191e, roughness: .26, metalness: .18 });
    upperDisplay.add(makeBox('Executive upper centre display glass', [.321, .116, .006], [0, .001, .015], screen));
    upperDisplay.add(makeBox('Executive display satin lower edge', [.349, .004, .006], [0, -.072, .012], satin));
    // The same sloping structural fascia carries both existing screen surfaces.
    this.getObjectByName('Centre stack controls')!.add(upperDisplay);
    this.add(makeBox('Executive front console storage lid', [this.consoleWidth - .065, .006, .19],
      [stackX, config.gearLeverPosition[1] - .010, .060], fascia));
    this.add(makeBox('Executive console padded armrest', [this.consoleWidth - .07, .066, .245],
      [stackX, config.gearLeverPosition[1] + .043, .66], softTrim));
    const opening = frontWindowAnchors(config);
    const rearCabinZ = config.vehicleLength * .5 - config.body.trunkLength - .06;
    this.add(makeBox('Executive rear cabin floor closure', [width - .08, .022, rearCabinZ - .70],
      [0, this.floorY - .011, (rearCabinZ + .70) * .5], dark));
    for (const sign of [-1, 1]) {
      const label = sign < 0 ? 'Left' : 'Right';
      const rearCard = [[config.body.trunkDeckY + .035, sign * (opening.bottomHalfWidth - .012)],
        [config.body.trunkDeckY + .012, sign * (opening.bottomHalfWidth - .055)],
        [config.body.sillY + .06, sign * (opening.bottomHalfWidth - .09)],
        [config.body.sillY + .06, sign * (opening.bottomHalfWidth - .025)]] as const;
      this.add(makeSectionShell(label + ' executive rear door interior closure',
        [{ x: opening.rearZ, profile: rearCard }, { x: rearCabinZ, profile: rearCard }], interior, 'z'));
      this.add(makeBox(label + ' executive rear door armrest', [.085, .043, .42],
        [sign * (opening.bottomHalfWidth - .063), config.body.sillY + .28, (opening.rearZ + rearCabinZ) * .5], softTrim));
      const from = new THREE.Vector3(sign * (opening.bottomHalfWidth - .020), opening.rearBottomY, opening.rearZ);
      const to = new THREE.Vector3(sign * (opening.topHalfWidth - .020), opening.rearTopY, opening.rearTopZ);
      const direction = to.clone().sub(from);
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(.018, .022, direction.length(), 6), softTrim);
      pillar.name = label + ' executive B-pillar interior trim';
      pillar.position.copy(from).add(to).multiplyScalar(.5);
      pillar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
      this.add(pillar);
    }
  }

  private addDashboard(
    config: VehicleVisualConfig,
    interior: THREE.Material,
    dark: THREE.Material,
    softTrim: THREE.Material,
    satin: THREE.Material,
  ): void {
    const a = this.layout;
    if (config.instrumentCluster.displayStyle === 'ev-premium') {
      this.add(makeBox('Premium EV upper dashboard', config.dashboard.dimensions, config.dashboard.position, dark));
      const left = -.091, right = .351, edge = config.cabin.width / 2;
      this.add(makeBox('Premium EV red lower fascia left', [left + edge, .10, .10], [(left - edge) / 2, .745, -.47], interior));
      this.add(makeBox('Premium EV red lower fascia right', [edge - right, .10, .10], [(right + edge) / 2, .745, -.47], interior));
      this.add(makeBox('Premium EV red lower fascia', [right - left, .016, .10], [(right + left) / 2, .702, -.47], interior));
      this.add(makeBox('Premium EV dash satin line', [config.cabin.width, .008, .025], [0, .815, -.475], satin));
      return;
    }
    if (config.instrumentCluster.displayStyle === 'ev-center') {
      this.add(makeBox('Minimal horizontal electric dashboard', config.dashboard.dimensions, config.dashboard.position, interior));
      this.add(makeBox('Continuous dash trim', [config.cabin.width, .018, .055], [0, .837, -.54], satin));
      this.add(makeBox('Continuous concealed ventilation slot', [config.cabin.width - .10, .012, .02], [0, .814, -.468], dark));
      return;
    }
    const width = config.cabin.width, rearZ = a.dashboardUpperRear[2];
    const [ , cowlY, cowlZ] = a.dashboardUpperFront;
    const top = a.dashboardUpperRear[1];
    const transform = config.instrumentClusterTransform;
    const shape = instrumentBinnacleShape(config), scale = transform.scale ?? 1;
    const halfPod = (shape.halfWidth + shape.border) * scale;
    const driverX = transform.position[0];
    const clusterBottom = new THREE.Vector3(0, -(shape.halfHeight + shape.border), a.recessLip)
      .multiplyScalar(scale).applyEuler(new THREE.Euler(...transform.rotation))
      .add(new THREE.Vector3(...transform.position));
    const upperMaterial = new THREE.MeshStandardMaterial({
      color: config.body.design === 'comfort' ? 0x45423e : config.body.design === 'executive' ? 0x343840 : 0x30343a,
      roughness: .90, metalness: .02, side: THREE.DoubleSide,
      flatShading: a.driverView !== null,
    });
    // One folded, volumetric cross-car upper. Under the aperture it meets the
    // lower lip; the visor itself supplies the local roof, never a second box.
    const integration = a.driverView?.integration;
    const profile = (y: number, lift = 0, lip?: THREE.Vector3): readonly (readonly [number, number])[] => {
      if (!a.driverView) return [
        [cowlY, cowlZ], [y + .015, rearZ - .09], [y, rearZ],
        [y - a.thickness, rearZ - .008], [y - a.thickness, rearZ - .10], [cowlY - .025, cowlZ],
      ];
      const aperture = y < top - .025;
      // A short upper pad, then a rolled fascia. In the driver zone the
      // pad descends behind the display before reaching its lower opening.
      const padZ = aperture || lift ? transform.position[2] - .025 : rearZ - .135;
      const rollZ = lip?.z ?? (aperture ? transform.position[2] + .025 : rearZ - .045);
      if (integration) {
        // Descend behind the display, then bring only the low ledge forward.
        // A direct roof-to-lip slope would fill the lower display aperture.
        const dropZ = lip ? transform.position[2] + .015 : rollZ - .025;
        return [[cowlY, cowlZ], [top + lift, padZ], [y, dropZ], [y, rollZ],
          [y - .020, rearZ], [y - a.thickness, rearZ - .008],
          [y - a.thickness, rollZ], [y - a.thickness, dropZ],
          [top + lift - .028, padZ], [cowlY - .025, cowlZ]];
      }
      return [[cowlY, cowlZ], [top + lift, padZ], [y, rollZ], [y - .020, rearZ],
        [y - a.thickness, rearZ - .008], [y - a.thickness, rollZ],
        [top + lift - .028, padZ], [cowlY - .025, cowlZ]];
    };
    const left = driverX - halfPod, right = driverX + halfPod;
    const stations = [
      { x: -width * .5, profile: profile(top - .005) },
      { x: Math.max(-width * .5 + .005, left - a.shoulder), profile: profile(top) },
      { x: left, profile: profile(clusterBottom.y) },
      { x: right, profile: profile(clusterBottom.y) },
      { x: right + a.shoulder, profile: profile(top) },
      { x: a.passengerLeft, profile: profile(top) },
      { x: width * .5, profile: profile(top - .005) },
    ].sort((first, second) => first.x - second.x);
    if (integration) {
      // Follow the real lower aperture instead of one straight ledge. This
      // gives the driver pad a low pedestal and a pair of rounded shoulders,
      // all within the same cross-car dashboard mesh.
      const lower = instrumentBinnacleOpening(config).filter(([, y]) => y < 0)
        .map(([x, y]) => new THREE.Vector3(x + Math.sign(x) * shape.border,
          y - shape.border, a.recessLip).multiplyScalar(scale)
          .applyEuler(new THREE.Euler(...transform.rotation)).add(new THREE.Vector3(...transform.position)))
        .sort((p, q) => p.x - q.x);
      const centreIndex = lower.findIndex(p => p.x > driverX);
      if (centreIndex > 0) {
        const before = lower[centreIndex - 1]!, after = lower[centreIndex]!;
        lower.splice(centreIndex, 0, before.clone().lerp(after, (driverX - before.x) / (after.x - before.x)));
      }
      stations.splice(2, 2, ...lower.map(p => ({ x: p.x,
        profile: profile(p.y - integration.pedestalDrop, integration.shoulderRise, p) })));
      if (config.body.design === 'executive') {
        // Two gentle shoulder stations replace the abrupt single cheek fold.
        // The passenger pad and centre stack retain their existing sections.
        for (const sign of [-1, 1]) {
          const edge = sign < 0 ? left : right;
          stations.push({ x: edge + sign * a.shoulder * .30,
            profile: profile(top - .035, integration.shoulderRise * .80) });
          stations.push({ x: edge + sign * a.shoulder * .70,
            profile: profile(top - .008, integration.shoulderRise * .20) });
        }
      } else {
        const shoulder = (x: number) => ({ x, profile: profile(top - .012, integration.shoulderRise * .55) });
        stations.push(shoulder(left - a.shoulder * .40), shoulder(right + a.shoulder * .40));
      }
      stations.sort((p, q) => p.x - q.x);
    }
    const upper = makeSectionShell('Dashboard upper surface', stations, upperMaterial);
    if (config.body.design === 'executive' && integration) {
      // Smooth the moulded driver-zone transitions only. The passenger pad,
      // cross-car creases and door returns keep their current flat shading.
      const shoulderMaterial = upperMaterial.clone();
      shoulderMaterial.flatShading = false;
      upper.material = [upperMaterial, shoulderMaterial];
      const stride = stations[0]!.profile.length * 6;
      const start = stations.findIndex(section => section.x >= left - a.shoulder) * stride;
      let last = stations.length - 1;
      while (stations[last]!.x > right + a.shoulder) last--;
      const end = last * stride;
      upper.geometry.clearGroups();
      if (start > 0) upper.geometry.addGroup(0, start, 0);
      upper.geometry.addGroup(start, end - start, 1);
      upper.geometry.addGroup(end, upper.geometry.index!.count - end, 0);
    }
    this.add(upper);

    const mount = a.steeringColumnAnchor;
    const kneeTop = Math.max(mount[1] + .055, config.cabin.dashboardTopY - .08);
    const kneeBottom = this.floorY + .29;
    const kneeZ = mount[2];
    const kneeProfile = [[kneeTop, kneeZ], [kneeBottom, kneeZ - .025],
      [kneeBottom, kneeZ - .045], [kneeTop, kneeZ - .020]] as const;
    this.add(makeSectionShell('Dashboard driver knee panel',
      [{ x: left, profile: kneeProfile }, { x: right, profile: kneeProfile }], interior));
    const returnProfile = [[clusterBottom.y - a.thickness, rearZ - .008], [kneeTop, kneeZ],
      [kneeTop - .018, kneeZ], [clusterBottom.y - a.thickness - .018, rearZ - .008]] as const;
    // Open column notch and the full leg cavity stay behind this forward panel.
    for (const [from, to] of [[left, driverX - .075], [driverX + .075, right]] as const) {
      this.add(makeSectionShell('Dashboard driver lower return',
        [{ x: from, profile: returnProfile }, { x: to, profile: returnProfile }], interior));
    }

    const passengerBottom = a.gloveboxAnchor[1];
    const fasciaProfile = a.driverView ? [[top - .020, rearZ], [top - a.driverView.fasciaDrop, rearZ - .035],
      [passengerBottom, rearZ - .065], [passengerBottom, rearZ - .085],
      [top - a.driverView.fasciaDrop, rearZ - .055], [top - .020, rearZ - .020]] as const : [[top - a.thickness, rearZ - .008], [top - .13, rearZ + .007],
      [passengerBottom, rearZ - .05], [passengerBottom, rearZ - .07],
      [top - .13, rearZ - .013], [top - a.thickness, rearZ - .028]] as const;
    this.add(makeSectionShell('Dashboard passenger lower panel',
      [{ x: a.passengerLeft, profile: fasciaProfile }, { x: a.passengerRight, profile: fasciaProfile }],
      a.driverView ? new THREE.MeshStandardMaterial({ color: config.body.design === 'executive' ? 0x555b62 : 0x62676d,
        roughness: .90, flatShading: true, side: THREE.DoubleSide }) : interior));
    const passengerWidth = a.passengerRight - a.passengerLeft;
    this.add(makeBox('Glovebox seam', [passengerWidth - .04, .002, .003],
      [a.passengerDashAnchor[0], top - (a.driverView?.fasciaDrop ?? .132), rearZ + (a.driverView ? -.033 : .009)], softTrim));
    // Undertray closes the top of the footwell, rather than filling its volume.
    const tray = [[passengerBottom, rearZ - .05], [passengerBottom + .025, cowlZ],
      [passengerBottom + .007, cowlZ], [passengerBottom - .018, rearZ - .05]] as const;
    this.add(makeSectionShell('Passenger glovebox undertray',
      [{ x: a.passengerLeft, profile: tray }, { x: a.passengerRight, profile: tray }], interior));
    this.add(makeBox('Passenger dashboard accent', [passengerWidth - .04, .012, .008],
      [a.passengerDashAnchor[0], top - .095, rearZ + (a.driverView ? -.012 : .003)], config.body.design === 'executive' ? satin : softTrim));
    this.add(makeBox('Demister vent', [width * .65, .005, .028],
      [0, cowlY + .003, cowlZ - .04], dark));

    // Small real end returns bridge the cross-car assembly to the sloping
    // window sill. They do not encroach on either mirror's optical plane.
    const opening = frontWindowAnchors(config);
    for (const sign of [-1, 1]) {
      const inner = sign * (width * .5 - .018), outer = sign * (opening.bottomHalfWidth - .012);
      const endProfile = [[cowlY, cowlZ], [opening.frontBottomY - .032, rearZ],
        [top - .15, rearZ], [top - .15, cowlZ]] as const;
      this.add(makeSectionShell(sign < 0 ? 'Left dashboard door junction' : 'Right dashboard door junction',
        [{ x: Math.min(inner, outer), profile: endProfile }, { x: Math.max(inner, outer), profile: endProfile }], upperMaterial));
    }
  }

  private addInstrumentCluster(config: VehicleVisualConfig): InstrumentCluster {
    const cluster = new InstrumentCluster(config.instrumentCluster, this.displayAssets);
    if (config.instrumentCluster.displayStyle !== 'ev-center' && config.instrumentCluster.displayStyle !== 'li-i9-home' &&
      config.instrumentCluster.displayStyle !== 'ev-premium' && config.instrumentCluster.displayStyle !== 'jesko-digital' &&
        config.instrumentCluster.displayStyle !== 'hongqi-digital' && config.instrumentCluster.displayStyle !== 'audi-rs-virtual' && config.instrumentCluster.displayStyle !== 'cadillac-xt5-digital')
      fitInstrumentBinnacle(cluster, config, this.layout);
    // The existing artwork/needles retain their local coordinates and updates.
    setPosition(cluster, config.instrumentClusterTransform.position);
    cluster.rotation.set(...config.instrumentClusterTransform.rotation);
    cluster.scale.setScalar(config.instrumentClusterTransform.scale ?? 1);
    this.add(cluster);
    return cluster;
  }

  private addSteeringAssembly(
    config: VehicleVisualConfig,
    dark: THREE.Material,
    satin: THREE.Material,
  ): void {
    this.steeringWheelBase.name = 'Steering assembly';
    setPosition(this.steeringWheelBase, config.steeringWheelPosition);
    this.steeringWheelBase.rotation.set(...config.steeringWheelRotation);

    const columnStart = new THREE.Vector3(0, 0, -.015).applyEuler(this.steeringWheelBase.rotation)
      .add(this.steeringWheelBase.position);
    const columnEnd = new THREE.Vector3(...(config.steeringColumnMountPosition ??
      [config.steeringWheelPosition[0], config.cabin.dashboardTopY - .08, config.dashboard.position[2] + .04]));
    const axis = columnEnd.clone().sub(columnStart);
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.042, axis.length(), 12), dark);
    column.name = 'Steering column';
    column.position.copy(columnStart).add(columnEnd).multiplyScalar(.5);
    column.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.clone().normalize());
    column.castShadow = true;
    this.add(column);

    const shroud = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.056, 0.16, 12), dark);
    shroud.name = 'Steering column shroud';
    shroud.position.copy(columnStart).addScaledVector(axis.clone().normalize(), .105);
    shroud.quaternion.copy(column.quaternion);
    this.add(shroud);

    this.steeringWheelRotationGroup.name = 'Animated steering wheel';
    const executive = config.body.design === 'executive';
    const wheelMaterial = executive ? new THREE.MeshStandardMaterial({ color: 0x272c33,
      roughness: .80, metalness: .03 }) : dark;
    const ring = new THREE.Mesh(
      // 32 mm grip diameter is ordinary for a road car and leaves a little
      // more visual air around the dials without shrinking the wheel itself.
      new THREE.TorusGeometry(
        config.steeringWheelRadius,
        config.steeringWheelRimTubeRadius,
        10,
        48,
      ),
      wheelMaterial,
    );
    ring.name = 'Steering wheel rim';
    ring.castShadow = true;
    this.steeringWheelRotationGroup.add(ring);

    let hubGeometry: THREE.BufferGeometry;
    if (executive) {
      const outline = new THREE.Shape([
        new THREE.Vector2(-.060, -.044), new THREE.Vector2(.060, -.044),
        new THREE.Vector2(.078, -.025), new THREE.Vector2(.078, .024),
        new THREE.Vector2(.060, .043), new THREE.Vector2(-.060, .043),
        new THREE.Vector2(-.078, .024), new THREE.Vector2(-.078, -.025),
      ]);
      hubGeometry = new THREE.ExtrudeGeometry(outline, { depth: .030, steps: 1,
        bevelEnabled: true, bevelSize: .003, bevelThickness: .002, bevelSegments: 1 });
      hubGeometry.translate(0, 0, -.015);
    } else {
      hubGeometry = config.body.design === 'formal' ? new THREE.BoxGeometry(.15, .095, .04)
        : new THREE.CylinderGeometry(.064, .07, .04, 20);
    }
    const hub = new THREE.Mesh(hubGeometry, wheelMaterial);
    hub.name = 'Steering wheel hub';
    if (config.body.design !== 'formal' && config.body.design !== 'executive') hub.rotation.x = Math.PI / 2;
    if (config.body.design === 'comfort') hub.scale.set(1.15,1,1);
    hub.position.z = 0.015;
    this.steeringWheelRotationGroup.add(hub);
    if (config.interiorAmbientLighting?.steeringBadge === 'four-rings') {
      const silver = new THREE.MeshStandardMaterial({ color: 0xbac1c6, metalness: .8, roughness: .3 });
      for (const x of [-.0264, -.0088, .0088, .0264]) {
        const logo = new THREE.Mesh(new THREE.TorusGeometry(.0123, .0011, 5, 28), silver);
        logo.name = 'Steering hub satin four-ring badge'; logo.position.set(x, .005, .037);
        this.steeringWheelRotationGroup.add(logo);
      }
      this.steeringWheelRotationGroup.add(makeBox('Hub lower satin detail', [.055, .0025, .002], [0, -.028, .034], silver));
      for (const sign of [-1, 1]) {
        const keys = makeBox(sign < 0 ? 'Left wheel key panel' : 'Right wheel key panel', [.031, .025, .009], [sign * .105, -.006, .018], dark);
        this.steeringWheelRotationGroup.add(keys);
      }
    }

    const design = config.body.design;
    const spoke = (name: string, angle: number, width: number): void => {
      const inner = .04, outer = config.steeringWheelRadius;
      const center = (inner + outer) * .5;
      let mesh: THREE.Mesh;
      if (executive) {
        const length = outer - inner;
        const outline = new THREE.Shape([
          new THREE.Vector2(-width * .5, -length * .5), new THREE.Vector2(width * .5, -length * .5),
          new THREE.Vector2(width * .30, length * .5), new THREE.Vector2(-width * .30, length * .5),
        ]);
        const geometry = new THREE.ExtrudeGeometry(outline, { depth: .023, steps: 1,
          bevelEnabled: false });
        geometry.translate(0, 0, -.0115);
        mesh = new THREE.Mesh(geometry, satin);
        mesh.name = name;
        mesh.position.set(Math.cos(angle) * center, Math.sin(angle) * center, 0);
        mesh.castShadow = true;
      } else {
        mesh = makeBox(name, [width, outer - inner, .025],
          [Math.cos(angle) * center, Math.sin(angle) * center, 0], satin);
      }
      mesh.rotation.z = angle - Math.PI * .5;
      this.steeringWheelRotationGroup.add(mesh);
    };
    const sweep = executive ? .05 : design === 'flow' ? .10 : design === 'formal' ? 0 : .18;
    spoke('Steering wheel left spoke', Math.PI + sweep, design === 'flow' ? .024 : .032);
    spoke('Steering wheel right spoke', -sweep, design === 'flow' ? .024 : .032);
    if (design === 'comfort') {
      spoke('Comfort left lower wheel spoke', -Math.PI * .5 - .38, .028);
      spoke('Comfort right lower wheel spoke', -Math.PI * .5 + .38, .028);
    } else {
      spoke('Steering wheel lower spoke', -Math.PI * .5,
        config.body.profile === 'sport-coupe' ? .045 : .035);
    }

    this.steeringWheelBase.add(this.steeringWheelRotationGroup);
    if (config.body.design === 'mid-supercar' || config.body.design === 'jesko-attack') {
      if (config.body.design === 'mid-supercar') {
        const badge = createPrancingHorseBadge(); badge.position.set(0, .005, .038);
        this.steeringWheelRotationGroup.add(badge);
      }
      for (const side of [-1, 1]) {
        // Column-mounted paddles stay fixed while the rim turns.
        const paddle = makeBox(side < 0 ? 'Fixed downshift paddle' : 'Fixed upshift paddle',
          [.035, .21, .012], [side * .15, .024, -.05], satin);
        paddle.rotation.z = side * -.12;
        this.steeringWheelBase.add(paddle);
      }
      this.steeringWheelRotationGroup.add(makeBox('Sport mode switch accent', [.017, .025, .012], [.083, -.054, .025],
        new THREE.MeshStandardMaterial({ color: 0xbc1820, roughness: .35 })));
    }
    this.add(this.steeringWheelBase);
  }

  private addCentreConsole(
    config: VehicleVisualConfig,
    interior: THREE.Material,
    dark: THREE.Material,
    satin: THREE.Material,
  ): void {
    const design = config.body.design;
    if (config.instrumentCluster.displayStyle === 'ev-premium') {
      this.add(makeBox('Premium EV rising centre console', [.31, .18, .83], [.10, .40, .19], interior));
      this.gearLever.name = 'Premium EV compact selector';
      this.gearLever.position.set(-.12, .76, -.45);
      this.gearLever.add(makeBox('P R N D selector', [.055, .07, .025], [0, 0, 0], satin));
      this.add(this.gearLever);
      return;
    }
    if (config.instrumentCluster.displayStyle === 'ev-center') {
      this.add(makeBox('Electric open centre console', [.28, .15, .80], [.10, .42, .28], dark));
      return;
    }
    const stackWidth = this.consoleWidth;
    const stackX = config.gearLeverPosition[0];
    const topY = this.layout.centerStackAnchor[1];
    const consoleY = config.gearLeverPosition[1] - .025;
    const topZ = config.dashboard.position[2] + config.dashboard.dimensions[2] * .5;
    const bottomZ = this.layout.centerConsoleFront[2];
    const stackProfile = [
      [topY, topZ], [consoleY, bottomZ], [this.floorY, bottomZ],
      [this.floorY, topZ - .095], [topY, topZ - .095],
    ] as const;
    const foldY = topY - (design === 'executive' ? .225 : .200);
    const foldZ = topZ + (design === 'executive' ? .055 : .065);
    if (this.layout.driverView) {
      const flare = this.layout.driverView.stackFlare;
      const stations = [{ z: topZ, y: topY, width: stackWidth + flare },
        { z: foldZ, y: foldY, width: stackWidth + flare * .45 },
        { z: bottomZ, y: consoleY, width: stackWidth }];
      const fascia = new THREE.MeshStandardMaterial({ color: design === 'executive' ? 0x555b62 : 0x62676d,
        roughness: .90, flatShading: true, side: THREE.DoubleSide });
      // The upper edge flares directly into the transverse passenger fascia;
      // a second fold turns into the console. Existing cheeks follow it.
      this.add(makeSectionShell('Centre stack fascia', stations.map(({ z, y, width }) => ({ x: z,
        profile: [[y, stackX - width * .5], [y, stackX + width * .5],
          [y - .018, stackX + width * .5], [y - .018, stackX - width * .5]] as const })), fascia, 'z'));
      for (const sign of [-1, 1]) this.add(makeSectionShell('Centre stack side panel',
        stations.map(({ z, y, width }) => {
          const edge = stackX + sign * width * .5;
          return { x: z, profile: [[y, edge - .008], [y, edge + .008],
            [this.floorY, edge + .008], [this.floorY, edge - .008]] as const };
        }), interior, 'z'));
    } else {
      // Local side cheeks and a thin sloping fascia, not a solid centre block.
      for (const sign of [-1, 1]) {
        const edge = stackX + sign * stackWidth * .5;
        this.add(makeSectionShell('Centre stack side panel', [
          { x: edge - .008, profile: stackProfile }, { x: edge + .008, profile: stackProfile },
        ], interior));
      }
      const fasciaProfile = [[topY, topZ], [consoleY, bottomZ],
        [consoleY, bottomZ - .018], [topY, topZ - .018]] as const;
      this.add(makeSectionShell('Centre stack fascia', [
        { x: stackX - stackWidth * .5, profile: fasciaProfile },
        { x: stackX + stackWidth * .5, profile: fasciaProfile },
      ], interior));
    }

    // Mount all controls on the same sloped fascia, with a small surface offset.
    const face = new THREE.Group();
    face.name = 'Centre stack controls';
    const faceBottomY = this.layout.driverView ? foldY : consoleY;
    const faceBottomZ = this.layout.driverView ? foldZ : bottomZ;
    face.position.set(stackX, (topY + faceBottomY) * .5, (topZ + faceBottomZ) * .5);
    face.rotation.x = Math.atan2(topZ - faceBottomZ, topY - faceBottomY);
    const faceHeight = Math.hypot(topY - faceBottomY, topZ - faceBottomZ);
    if (design === 'executive') {
      const w = stackWidth * .5 - .012, h = faceHeight * .5 - .012, corner = .016;
      const outline = new THREE.Shape([
        new THREE.Vector2(-w + corner, -h), new THREE.Vector2(w - corner, -h),
        new THREE.Vector2(w, -h + corner), new THREE.Vector2(w, h - corner),
        new THREE.Vector2(w - corner, h), new THREE.Vector2(-w + corner, h),
        new THREE.Vector2(-w, h - corner), new THREE.Vector2(-w, -h + corner),
      ]);
      const panel = new THREE.Mesh(new THREE.ExtrudeGeometry(outline, { depth: .002, steps: 1,
        bevelEnabled: true, bevelSize: .002, bevelThickness: .001, bevelSegments: 1 }),
      new THREE.MeshStandardMaterial({ color: 0x424a54, roughness: .52, metalness: .22 }));
      panel.name = 'Executive centre control surround';
      face.add(panel);
    }
    if (design !== 'executive' && design !== 'jesko-attack') face.add(makeBox('Infotainment display', [stackWidth - .055, design === 'formal' ? .10 : .085, .008],
      [0, -.018, .005], dark));
    for (const sign of design === 'jesko-attack' ? [] : [-1, 1]) {
      face.add(makeBox('Centre air vent', [(stackWidth - .065) * .5, .033, .008],
        [sign * stackWidth * .24, faceHeight * .5 - .037, .005], dark));
    }
    if (design === 'executive') {
      const climate = new THREE.Group();
      climate.name = 'Executive lower climate mounting';
      if (this.layout.driverView) {
        // Mount the existing lower surface on the console-facing fold instead
        // of allowing the old tall rectangular surround to dictate the stack.
        climate.position.set(stackX, (foldY + consoleY) * .5, (foldZ + bottomZ) * .5);
        climate.rotation.x = Math.atan2(foldZ - bottomZ, foldY - consoleY);
        this.add(climate);
      } else {
        climate.position.set(0, -.12, 0); face.add(climate);
      }
      climate.add(makeBox('Executive lower climate glass', [stackWidth - .055, .075, .008],
        [0, 0, .006], dark));
      climate.add(makeBox('Executive glass satin lower border', [stackWidth - .055, .004, .008],
        [0, -.041, .008], satin));
    }
    this.add(face);

    const tunnel = new THREE.Group();
    tunnel.name = 'Transmission tunnel';
    for (const sign of [-1, 1]) {
      tunnel.add(makeBox('Transmission tunnel side panel', [.016, consoleY - this.floorY, .94],
        [stackX + sign * (stackWidth * .5 - .008), (consoleY + this.floorY) * .5, bottomZ + .47], interior));
    }
    tunnel.add(makeBox('Transmission tunnel rear return', [stackWidth, consoleY - this.floorY, .018],
      [stackX, (consoleY + this.floorY) * .5, bottomZ + .94], interior));
    this.add(tunnel);
    const consoleMaterial = design === 'executive' ? new THREE.MeshStandardMaterial({
      color: 0x2c323a, roughness: .54, metalness: .15 }) : dark;
    const consoleTop = makeBox('Centre console top', [stackWidth - .02, .012, .92],
      [stackX, consoleY + .006, bottomZ + .47], consoleMaterial);
    this.add(consoleTop);
    if (design === 'executive') for (const sign of [-1, 1]) {
      this.add(makeBox('Executive console satin boundary', [.006, .006, .92],
        [stackX + sign * (stackWidth * .5 - .015), consoleY + .015, bottomZ + .47], satin));
    }

    this.gearLever.name = 'Gear lever';
    setPosition(this.gearLever, config.gearLeverPosition);
    this.gearLever.rotation.set(...config.gearLeverRotation);
    if (design === 'mid-supercar' || design === 'jesko-attack') {
      this.gearLever.name = design === 'jesko-attack' ? 'LST compact selector panel' : 'DCT compact selector panel';
      for (const z of [-.065, 0, .065]) this.gearLever.add(makeBox('Automatic selector button', [.085, .014, .035], [0, .012, z], satin));
      this.add(this.gearLever);
      if (design !== 'jesko-attack') this.add(makeBox('Mid-engine cabin rear bulkhead', [config.cabin.width, .70, .025],
        [0, this.floorY + .35, .73], interior));
      return;
    }

    const boot = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.085, 16), dark);
    boot.name = 'Gear lever gaiter';
    boot.position.y = 0.025;
    this.gearLever.add(boot);

    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.14, 10), satin);
    shaft.name = 'Gear lever shaft';
    shaft.position.y = 0.1;
    this.gearLever.add(shaft);

    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 10), dark);
    knob.name = 'Gear knob';
    knob.scale.set(0.9, 1.15, 0.95);
    knob.position.y = 0.185;
    this.gearLever.add(knob);
    this.add(this.gearLever);
  }

  private addFootwells(config: VehicleVisualConfig, material: THREE.Material): void {
    const a = this.layout;
    const frontZ = config.cabin.windshieldBottomZ;
    const rearZ = .72;
    const halfWidth = config.cabin.width * .5 + .006;
    this.add(makeBox('Cabin floor', [halfWidth * 2, .022, rearZ - frontZ],
      [0, this.floorY - .011, (frontZ + rearZ) * .5], material));
    const profile = [[this.floorY + .14, frontZ], [this.floorY, frontZ + .19],
      [this.floorY - .016, frontZ + .19], [this.floorY + .124, frontZ]] as const;
    const consoleX = config.gearLeverPosition[0];
    for (const [name, left, right] of [
      ['Driver footwell toe board', -halfWidth, consoleX - this.consoleWidth * .5],
      ['Passenger footwell toe board', consoleX + this.consoleWidth * .5, halfWidth],
    ] as const) {
      this.add(makeSectionShell(name, [{ x: left, profile }, { x: right, profile }], material));
    }
    const closureMaterial = new THREE.MeshStandardMaterial({ color: 0x30343a, roughness: .94, side: THREE.DoubleSide });
    const bulkhead = [[a.dashboardUpperFront[1] - .018, frontZ + .015], [this.floorY + .14, frontZ],
      [this.floorY + .124, frontZ - .018], [a.dashboardUpperFront[1] - .036, frontZ - .003]] as const;
    this.add(makeSectionShell(config.body.design === 'executive' ? 'Executive front cabin bulkhead' : 'Front cabin visual bulkhead',
      [{ x: -halfWidth, profile: bulkhead }, { x: halfWidth, profile: bulkhead }], closureMaterial));
    const cowl = a.driverView ? [[config.cabin.windshieldBottomY - .008, frontZ - .006],
      [a.windshieldLowerBoundary[1], a.windshieldLowerBoundary[2] + .004],
      [a.dashboardUpperFront[1], a.dashboardUpperFront[2]],
      [a.dashboardUpperFront[1] - .025, a.dashboardUpperFront[2]],
      [a.windshieldLowerBoundary[1] - .025, a.windshieldLowerBoundary[2] + .004],
      [config.cabin.windshieldBottomY - .033, frontZ - .006]] as const : [[config.cabin.windshieldBottomY - .008, frontZ - .006],
      [a.dashboardUpperFront[1], a.dashboardUpperFront[2]],
      [a.dashboardUpperFront[1] - .025, a.dashboardUpperFront[2]],
      [config.cabin.windshieldBottomY - .033, frontZ - .006]] as const;
    this.add(makeSectionShell('Windshield cowl shelf',
      [{ x: -halfWidth, profile: cowl }, { x: halfWidth, profile: cowl }], a.driverView
        ? new THREE.MeshStandardMaterial({ color: 0x41464c, roughness: .94, flatShading: true, side: THREE.DoubleSide }) : closureMaterial));
    // Close the floor-to-door gap with shallow sill walls following the cards.
    const opening = frontWindowAnchors(config);
    for (const sign of [-1, 1]) {
      const sill = [frontZ, opening.frontBottomZ, rearZ].map(z => {
        const edge = frontDoorSkinAnchor(config, z);
        const x = sign * (edge.x - .027);
        return { x: z, profile: [[config.body.sillY + .10, x],
          [this.floorY - .016, sign * halfWidth], [this.floorY - .016, sign * (halfWidth + .012)],
          [config.body.sillY + .10, x + sign * .018]] as const };
      });
      this.add(makeSectionShell(sign < 0 ? 'Left inner sill closure' : 'Right inner sill closure', sill, closureMaterial, 'z'));
    }
  }

  private addDoors(
    config: VehicleVisualConfig,
    interior: THREE.Material,
    softTrim: THREE.Material,
    satin: THREE.Material,
  ): void {
    const opening = frontWindowAnchors(config);
    const frontZ = opening.frontBottomZ;
    const rearZ = config.body.profile === 'sport-coupe' ? .64 : opening.rearZ;
    const length = rearZ - frontZ;
    for (const sign of [-1, 1]) {
      const label = sign < 0 ? 'Left' : 'Right';
      const sections = [frontZ, (frontZ + rearZ) * .5, rearZ].map(z => {
        const skin = frontDoorSkinAnchor(config, z);
        // Top joins the side-window beltline; bottom stays within the door skin.
        const outerX = opening.bottomHalfWidth - .012;
        const lowerX = skin.x - .025;
        return { x: z, profile: [
          [skin.y - .006, sign * outerX],
          [skin.y - .045, sign * (outerX - .028)],
          [config.body.sillY + .09, sign * (lowerX - .022)],
          [config.body.sillY + .09, sign * lowerX],
        ] as const };
      });
      // This shell's longitudinal axis is Z, rather than the dashboard's X.
      const card = makeSectionShell(label + ' door card', sections, interior, 'z');
      this.add(card);

      const railProfile = [
        [opening.frontBottomY - .027, sign * (opening.bottomHalfWidth - .004)],
        [opening.frontBottomY - .046, sign * (opening.bottomHalfWidth - .055)],
        [sections[0]!.profile[0][0] - .02, sign * (opening.bottomHalfWidth - .055)],
        [sections[0]!.profile[0][0] - .02, sign * (opening.bottomHalfWidth - .004)],
      ] as const;
      const rail = makeSectionShell(label + ' door upper rail', [
        { x: frontZ, profile: railProfile },
        { x: rearZ, profile: railProfile.map(([y, x], i) => [y + (i < 2
          ? opening.rearBottomY - opening.frontBottomY
          : frontDoorSkinAnchor(config, rearZ).y - frontDoorSkinAnchor(config, frontZ).y), x] as const) },
      ], softTrim, 'z');
      this.add(rail);
      const x = sign * (opening.bottomHalfWidth - .07);
      const armY = config.body.sillY + .28;
      this.add(makeBox(label + ' door armrest', [.12, .055, length * .5],
        [x, armY, (frontZ + rearZ) * .5], softTrim));
      this.add(makeBox(label + ' door handle', [.018, .033, .15],
        [sign * (opening.bottomHalfWidth - .043), armY + .09, frontZ + length * .56], satin));
    }
  }

  private addWindshieldFrame(
    config: VehicleVisualConfig,
    dark: THREE.Material,
    headlinerMaterial: THREE.Material,
  ): void {
    if(config.body.design==='jesko-attack'){
      addJeskoInteriorCanopy(this,headlinerMaterial,dark);
      return;
    }
    const bottomY = config.cabin.windshieldBottomY;
    const topY = config.cabin.windshieldTopY;
    const bottomZ = config.cabin.windshieldBottomZ;
    const topZ = config.cabin.windshieldTopZ;
    const deltaY = topY - bottomY;
    const deltaZ = topZ - bottomZ;
    const glassHeight = Math.hypot(deltaY, deltaZ);
    const tilt = Math.atan2(deltaZ, deltaY);
    const frameWidth = config.cabin.width - .05;

    const frame = new THREE.Group();
    frame.name = 'Windshield and A-pillars';
    frame.position.set(0, (bottomY + topY) / 2, (bottomZ + topZ) / 2);
    frame.rotation.x = tilt;

    // Exterior owns the one windshield pane. Interior trim follows precisely
    // the same tapered endpoints instead of overlaying a second wider frame.
    for (const sign of [-1, 1]) {
      const from = new THREE.Vector3(sign * (config.cabin.width / 2 - .038), bottomY, bottomZ + .012);
      const to = new THREE.Vector3(sign * (config.body.roofWidth / 2 - .057), topY, topZ + .012);
      const direction = to.clone().sub(from);
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(this.layout.pillarRadius * .80, this.layout.pillarRadius, direction.length(), 6),
        new THREE.MeshStandardMaterial({ color: config.body.interiorColor, roughness: .94 }));
      pillar.name = sign < 0 ? 'Left A-pillar' : 'Right A-pillar';
      pillar.position.copy(from).add(to).multiplyScalar(.5);
      pillar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
      this.add(pillar);
    }
    const topRail = makeBox('Windshield header', [config.body.roofWidth - .06, .045, .045], [0, glassHeight / 2, .005], dark);
    // Keep the lower seal visible without turning it into a thick horizontal
    // bar across the driver's road view. It sits mostly below the glass edge,
    // as a real bonded windscreen frame does.
    const lowerRail = makeBox(
      'Windshield lower frame',
      [frameWidth + 0.02, 0.045, 0.05],
      [0, -glassHeight / 2 - 0.012 + (this.layout.windshieldLowerBoundary[1] - bottomY) / Math.cos(tilt), 0.005],
      dark,
    );
    frame.add(topRail, lowerRail);
    this.add(frame);

    // A narrow bonded-glass frit follows the rake, sealing the cowl/glass
    // junction without raising the dashboard or masking the windscreen.
    const borderHeight = this.layout.driverView ? .018 : .032;
    const borderY = this.layout.windshieldLowerBoundary[1], borderZ = this.layout.windshieldLowerBoundary[2];
    const borderTopZ = borderZ + deltaZ / deltaY * borderHeight;
    const borderProfile = [[borderY, borderZ + .002], [borderY + borderHeight, borderTopZ + .002],
      [borderY + borderHeight, borderTopZ - .001], [borderY, borderZ - .001]] as const;
    this.add(makeSectionShell('Windshield lower bonded border',
      [{ x: -frameWidth * .5, profile: borderProfile }, { x: frameWidth * .5, profile: borderProfile }], dark));

    const roofFrontZ = topZ + .025;
    const roofRearZ = config.body.design === undefined
      ? config.body.profile === 'sport-coupe' ? .69 : .84
      : config.body.roofCenterZ + config.body.roofLength * .5;
    const headliner = makeBox(
      'Cabin headliner',
      [config.body.roofWidth - .10, .022, roofRearZ - roofFrontZ],
      [0, config.cabin.roofY - .064, (roofRearZ + roofFrontZ) * .5],
      headlinerMaterial,
    );
    this.add(headliner);
  }
}
