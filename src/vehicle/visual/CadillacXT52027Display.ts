import * as T from 'three';
import vehicleStatusImage from './assets/xt5/instrument-vehicle.png';
import { AdaptiveMapZoom } from '../../ui/LocalRoadMap';
import { drawNavigationBanner } from '../../ui/NavigationDisplay';
import { drawXT5Instruments, type XT5InstrumentMotion } from './CadillacXT52027Instruments';
import { prepareXT5Typography, XT5_TEXT_FONT } from './CadillacXT52027Typography';
import { XT5_GLASS_HEIGHT as screenHeight, XT5_GLASS_WIDTH as screenWidth, xt5DisplayPoint } from './CadillacXT52027DashboardGeometry';
import type { CenterCameraTarget, DisplayClickAction } from './Cockpit';
import type { InstrumentTelemetry } from './InstrumentCluster';
import { tpmsDisplayKey, tyrePressureReading, tyrePressureWarning } from './LuxuryVehicleStatusPage';
import { drawSurroundCameraViewportFrame, surroundNearestLabel, type SurroundDisplayPalette } from './SurroundViewDisplayHelper';
import { surfaceGrid } from './SurfaceVehicleGeometry';

const WIDTH = 1620, HEIGHT = 456;
const PIXELS_WIDE = 2560, PIXELS_HIGH = 720;
const panel = { x: 795, y: 67, width: 714, height: 310 };
const pages = ['驾驶概览', '导航', '车辆状态'] as const;
const parkingPalette: SurroundDisplayPalette = { bg: '#111726', card: '#1c2434', border: '#5a657b',
  text: '#edf2ff', muted: '#9aabc4', accent: '#adcafa', carBody: '#7d8ea5', carGlass: '#323e56' };

function screenSurface(width: number, height: number): T.PlaneGeometry {
  const geometry = new T.PlaneGeometry(width, height, 42, 10);
  const positions = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
  for (let i = 0; i < positions.count; i++) {
    const [px, py, pz] = xt5DisplayPoint(positions.getX(i), positions.getY(i), width, height);
    positions.setXYZ(i, px, py, pz);
    uv.setXY(i, .5 + px / width, .5 + py / height);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Chinese XT5 vehicle-view instruments with live simulator telemetry and centre-screen functions. */
export class CadillacXT52027Display extends T.Group {
  private readonly canvas = document.createElement('canvas');
  private readonly texture: T.CanvasTexture;
  private readonly material: T.MeshBasicMaterial;
  private readonly zoom = new AdaptiveMapZoom();
  private key = '';
  private elapsed = Infinity;
  private powered = false;
  private page = 0;
  private rpm = 0;
  private readonly motion: XT5InstrumentMotion = { speedKmh: 0 };
  private readonly previousPane = document.createElement('canvas');
  private paneBlend = 1;
  private readonly vehicleImage = typeof Image === 'undefined' ? undefined : new Image();
  public parking = false;
  public readonly screen: T.Mesh;
  public readonly parkingTarget: CenterCameraTarget;

  public constructor() {
    super();
    this.name = 'XT5 33-inch curved display assembly';
    this.canvas.width = PIXELS_WIDE; this.canvas.height = PIXELS_HIGH;
    this.previousPane.width = Math.ceil(PIXELS_WIDE * (WIDTH - 783) / WIDTH); this.previousPane.height = PIXELS_HIGH;
    if (typeof FontFace !== 'undefined') {
      void prepareXT5Typography().then(() => { this.key = ''; }, error => console.error('XT5 instrument font failed to load', error));
    }
    if (this.vehicleImage) {
      this.vehicleImage.onload = () => { this.key = ''; };
      this.vehicleImage.src = vehicleStatusImage;
    }
    this.texture = new T.CanvasTexture(this.canvas);
    this.texture.colorSpace = T.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.material = new T.MeshBasicMaterial({ map: this.texture, toneMapped: false, fog: false });
    this.screen = new T.Mesh(screenSurface(screenWidth, screenHeight), this.material);
    this.screen.name = 'XT5 panoramic instrument and centre screen';
    const frame = new T.MeshStandardMaterial({ color: 0x929298, roughness: .36, metalness: .64 });
    const seal = new T.MeshPhysicalMaterial({ color: 0x101219, roughness: .26, metalness: .24, clearcoat: .31, side: T.DoubleSide });
    const outerWidth = screenWidth + .017, outerHeight = screenHeight + .020;
    const border = new T.Mesh(screenSurface(outerWidth, outerHeight), frame);
    border.name = 'XT5 thin satin chrome screen perimeter'; border.position.z = -.006;
    const surround = new T.Mesh(screenSurface(screenWidth + .011, screenHeight + .014), seal);
    surround.name = 'XT5 bonded black surround beneath display glass'; surround.position.z = -.004;
    this.add(border, surround, this.screen);
    const edge = (x: number, y: number, depth: number) => {
      const [px, py, pz] = xt5DisplayPoint(x, y, outerWidth, outerHeight);
      return [px, py, pz - depth] as const;
    };
    for (const sign of [-1, 1]) {
      this.add(surfaceGrid('XT5 slim curved housing top and lower return', 26, 2,
        (u, v) => edge((2 * u - 1) * outerWidth / 2, sign * outerHeight / 2, .006 + .029 * v), seal),
      surfaceGrid('XT5 swept display end cap', 12, 2,
        (u, v) => edge(sign * outerWidth / 2, (2 * u - 1) * outerHeight / 2, .006 + .029 * v), seal));
    }
    this.parkingTarget = { mesh: this.screen, planeWidth: screenWidth, planeHeight: screenHeight, splitBirdEye: true,
      viewport: { x: panel.x / WIDTH, y: panel.y / HEIGHT, width: panel.width / WIDTH, height: panel.height / HEIGHT } };
    this.update({ rpm: 0, speedKmh: 0, gear: 'P', ignitionOn: false }, 0);
  }

  public cyclePage(): boolean {
    if (!this.powered || this.parking) return false;
    this.capturePreviousPane();
    this.page = (this.page + 1) % pages.length;
    return true;
  }

  public click(raycaster: T.Raycaster): DisplayClickAction {
    const uv = this.powered ? raycaster.intersectObject(this.screen)[0]?.uv : undefined;
    if (!uv || uv.x <= .49 || uv.y >= .17) return { consumed: false };
    if (this.parking) return { consumed: true, toggleAngle: true };
    const next = Math.min(pages.length - 1, Math.floor((uv.x - .49) / .51 * pages.length));
    if (next !== this.page) { this.capturePreviousPane(); this.page = next; }
    return { consumed: true };
  }

  private capturePreviousPane(): void {
    const c = this.previousPane.getContext('2d');
    c?.drawImage(this.canvas, 783 / WIDTH * PIXELS_WIDE, 0, this.previousPane.width, PIXELS_HIGH,
      0, 0, this.previousPane.width, PIXELS_HIGH);
    this.paneBlend = 0;
  }

  public update(t: InstrumentTelemetry, dt: number): void {
    const shared = t.sharedVehicle, navigation = shared?.navigation, surround = shared?.surroundView;
    const tyres = t.tpmsState ?? shared?.tpmsState;
    const lamps = t.indicators, trip = t.trip?.tripA;
    const night = (t.ambientDaylight ?? 1) < .34;
    this.elapsed += dt;
    const wasPowered = this.powered;
    this.powered = t.ignitionOn ?? t.engineRunning ?? false;
    this.parking = this.powered && (surround?.supported ? surround.active : String(t.gear).startsWith('R'));
    this.material.color.setScalar(T.MathUtils.damp(this.material.color.r, this.powered ? night ? .70 : .98 : .39, 7, dt));
    this.rpm = this.powered ? T.MathUtils.damp(this.rpm, Math.max(0, t.rpm), 12, dt) : 0;
    const speedTarget = Math.abs(t.speedKmh);
    this.motion.speedKmh = !this.powered ? 0 : !wasPowered ? speedTarget : T.MathUtils.damp(this.motion.speedKmh, speedTarget, 16, dt);
    this.motion.fuelLevel = t.fuelLevel == null ? undefined : !wasPowered || this.motion.fuelLevel == null
      ? t.fuelLevel : T.MathUtils.damp(this.motion.fuelLevel, t.fuelLevel, 4, dt);
    this.motion.coolantTemperatureC = t.coolantTemperatureC == null ? undefined : !wasPowered || this.motion.coolantTemperatureC == null
      ? t.coolantTemperatureC : T.MathUtils.damp(this.motion.coolantTemperatureC, t.coolantTemperatureC, 5, dt);
    this.paneBlend = !this.powered || this.parking ? 1 : Math.min(1, this.paneBlend + dt / .18);
    const autoStop = t.startStopState?.state === 'AUTO_STOPPED';
    const laneMode = t.laneAssist?.mode;
    const speed = Math.round(speedTarget), rpm = Math.round(this.rpm / 8);
    const nearest = surround?.nearestDistanceM ?? shared?.parking?.nearestDistanceM;
    const mapKey = this.page === 1 ? `${shared?.version}:${navigation?.guidance?.version}` : '';
    const key = this.powered ? [night, this.page, this.parking, Math.round(this.motion.speedKmh), rpm,
      Math.round(this.paneBlend * 30), this.motion.fuelLevel?.toFixed(3), this.motion.coolantTemperatureC?.toFixed(1), t.gear, t.driveMode, autoStop,
      lamps?.leftTurn, lamps?.rightTurn, lamps?.tcsOff, lamps?.escOff, lamps?.tcsActive, lamps?.escActive,
      lamps?.parkingBrake, lamps?.autoHold, lamps?.headlights, lamps?.highBeam, lamps?.cruise,
      lamps?.absWarning, lamps?.engineWarning, lamps?.batteryWarning, laneMode,
      shared?.lateralAssist?.laneValid, shared?.lateralAssist?.lkaActive, shared?.lateralAssist?.lccActive, navigation?.speedLimit,
      t.cruiseTargetSpeedKmh, t.fuelLevel?.toFixed(2), t.fuelRangeKm?.toFixed(0),
      t.outsideTemperatureC?.toFixed(0), t.coolantTemperatureC?.toFixed(0), t.trip?.totalDistanceKm.toFixed(0),
      trip?.distanceKm.toFixed(1), trip ? Math.floor(trip.operatingTimeSeconds / 60) : '', trip?.averageFuelConsumptionLPer100km?.toFixed(1),
      tpmsDisplayKey(tyres), surround?.cameraAngle, nearest?.toFixed(1), mapKey].join('|') : 'off';
    // Higher cadence is limited to motion and brief fades; a settled display retains the previous update budget.
    const animating = this.paneBlend < 1 || Math.abs(this.rpm - t.rpm) > 18 || Math.abs(this.motion.speedKmh - speedTarget) > .08 ||
      (t.fuelLevel != null && Math.abs((this.motion.fuelLevel ?? t.fuelLevel) - t.fuelLevel) > .001);
    if (key === this.key || (this.elapsed < 1 / (animating ? 30 : 15) && this.key !== 'off' && key !== 'off')) return;
    const elapsed = Number.isFinite(this.elapsed) ? this.elapsed : 1 / 15;
    this.key = key; this.elapsed = 0;
    const c = this.canvas.getContext('2d');
    if (!c) return;
    c.setTransform(PIXELS_WIDE / WIDTH, 0, 0, PIXELS_HIGH / HEIGHT, 0, 0);
    c.fillStyle = '#090c13'; c.fillRect(0, 0, WIDTH, HEIGHT);
    this.texture.needsUpdate = true;
    if (!this.powered) return;

    const accent = '#c0b0eb';
    const ink = '#eeeef2', muted = '#a4a1ae', rule = '#292631';
    drawXT5Instruments(c, t, this.rpm, this.vehicleImage, this.motion);
    const centerGlass = c.createLinearGradient(784, 0, 1510, HEIGHT);
    centerGlass.addColorStop(0, '#0b0e17'); centerGlass.addColorStop(.70, '#05080f'); centerGlass.addColorStop(1, '#0b0b15');
    c.fillStyle = centerGlass; c.fillRect(783, 0, WIDTH - 783, HEIGHT);
    const text = (value: string, x: number, y: number, size: number, color = ink, align: CanvasTextAlign = 'left',
      maxWidth?: number, weight = 300) => {
      c.font = `${weight} ${size}px ${XT5_TEXT_FONT}`;
      c.textAlign = align; c.textBaseline = 'middle'; c.fillStyle = color;
      c.fillText(value, x, y, maxWidth ?? WIDTH - 40);
    };
    const line = (x1: number, y1: number, x2: number, y2: number, color = rule, width = 2) => {
      c.strokeStyle = color; c.lineWidth = width; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
    };
    const fill = (x: number, y: number, w: number, h: number, color: string, radius = 8) => {
      if (w <= 0) return;
      c.fillStyle = color; c.beginPath(); c.roundRect(x, y, w, h, radius); c.fill();
    };
    if (this.parking) {
      text('全景泊车', panel.x, 39, 27);
      drawSurroundCameraViewportFrame(c, panel.x, panel.y, panel.width, panel.height, true, surround?.cameraAngle, parkingPalette);
      text(surroundNearestLabel(nearest, shared?.parking?.active ?? false), panel.x, 410, 24, muted);
      text('切换视角', panel.x + panel.width, 410, 24, accent, 'right');
      return;
    }
    line(784, 39, 784, 414, '#35435a');
    text(pages[this.page]!, panel.x + 11, 34, 24, ink, 'left', 380, 400);
    text(navigation?.roadName ?? 'XT5', panel.x + panel.width, 35, 22, muted, 'right', 390);
    line(panel.x + 6, 58, panel.x + panel.width, 58);
    if (this.page === 1) {
      if (navigation?.map.available) {
        const view = Math.max(190, this.zoom.update(elapsed, speed / 3.6, navigation.complexity, String(t.gear)[0] ?? 'P') * 1.7);
        c.save(); c.beginPath(); c.roundRect(panel.x, panel.y, panel.width, panel.height, 9); c.clip();
        navigation.map.draw(c, panel, navigation.pose.x, navigation.pose.z, navigation.pose.yaw, view);
        if (night) { c.fillStyle = '#121a296b'; c.fillRect(panel.x, panel.y, panel.width, panel.height); }
        drawNavigationBanner(c, navigation.guidance, { x: panel.x + 14, y: panel.y + 12, width: 440, height: 87 });
        c.restore();
      } else text('当前场地无导航地图', 1167, 220, 31, muted, 'center');
    } else if (this.page === 2) {
      for (const [index, name] of ['左前', '右前', '左后', '右后'].entries()) {
        const data = { vehicleName: 'XT5', tpmsState: tyres };
        const pressure = tyrePressureReading(data, index);
        const x = 855 + index % 2 * 414, y = 146 + Math.floor(index / 2) * 118;
        text(name, x, y, 24, muted);
        text(pressure == null ? '—' : `${Math.round(pressure)} kPa`, x, y + 39, 36,
          tyrePressureWarning(data, index) ? '#ffbd7e' : ink);
      }
      fill(1173, 129, 77, 174, '#667885', 23);
      fill(1180, 159, 63, 37, '#263951', 10); fill(1180, 243, 63, 26, '#263951', 10);
    } else {
      text('小计行程 A', 831, 112, 27, accent);
      line(833, 145, 1508, 145);
      text('距离', 831, 178, 23, muted); text(trip ? `${trip.distanceKm.toFixed(1)} km` : '—', 831, 228, 48);
      text('平均油耗', 1169, 178, 23, muted);
      text(trip?.averageFuelConsumptionLPer100km == null ? '—' : `${trip.averageFuelConsumptionLPer100km.toFixed(1)} L/100 km`, 1169, 228, 38);
      line(833, 270, 1508, 270);
      const mins = trip ? Math.floor(trip.operatingTimeSeconds / 60) : undefined;
      text('驾驶时间', 831, 315, 25, muted);
      text(mins == null ? '—' : `${Math.floor(mins / 60)} h ${mins % 60} min`, 1085, 315, 27, ink, 'right');
      if (t.coolantTemperatureC != null) text(`冷却液 ${Math.round(t.coolantTemperatureC)} °C`, 1169, 315, 25, muted);
    }
    for (const [index, page] of pages.entries()) {
      const x = 924 + 270 * index;
      if (index === this.page) line(x - 37, 389, x + 37, 389, accent, 3);
      text(page, x, 415, 25, index === this.page ? accent : muted, 'center');
    }
    if (this.paneBlend < 1) {
      c.save(); c.globalAlpha = 1 - T.MathUtils.smoothstep(this.paneBlend, 0, 1);
      c.drawImage(this.previousPane, 783, 0, WIDTH - 783, HEIGHT); c.restore();
    }
  }
}
