import * as T from 'three';
import { AdaptiveMapZoom } from '../../ui/LocalRoadMap';
import { drawNavigationBanner } from '../../ui/NavigationDisplay';
import type { CenterCameraTarget, DisplayClickAction } from './Cockpit';
import type { InstrumentTelemetry } from './InstrumentCluster';
import { drawSurroundCameraViewportFrame, drawSurroundRadarWidget, surroundNearestLabel,
  type SurroundDisplayPalette } from './SurroundViewDisplayHelper';

const W = 1152, H = 480;
const WIDTH = .289, HEIGHT = WIDTH * H / W;
const TABS = ['概览', '地图', '车辆'] as const;
const CAMERA = { x: 22, y: 72, width: 764, height: 350 };
const PARKING: SurroundDisplayPalette = { bg: '#101722', card: '#192535', border: '#364b5e', text: '#e8f4fe',
  muted: '#9cafc3', accent: '#8ebcea', carBody: '#7990a4', carGlass: '#2d4154' };

export class HongqiH9CenterDisplay {
  private readonly canvas = document.createElement('canvas');
  private readonly texture: T.CanvasTexture;
  private readonly material: T.MeshBasicMaterial;
  private readonly zoom = new AdaptiveMapZoom();
  private page = 0;
  private elapsed = Infinity;
  private key = '';
  private powered = false;
  private brightness = .82;
  public parking = false;
  public readonly screen: T.Mesh;
  public readonly parkingTarget: CenterCameraTarget;

  public constructor() {
    this.canvas.width = W; this.canvas.height = H;
    this.texture = new T.CanvasTexture(this.canvas); this.texture.colorSpace = T.SRGBColorSpace; this.texture.anisotropy = 4;
    this.material = new T.MeshBasicMaterial({ map: this.texture, toneMapped: false, fog: false });
    this.screen = new T.Mesh(new T.PlaneGeometry(WIDTH, HEIGHT), this.material);
    this.screen.name = 'H9 12.3-inch media display';
    this.parkingTarget = { mesh: this.screen, planeWidth: WIDTH, planeHeight: HEIGHT, splitBirdEye: true,
      viewport: { x: CAMERA.x / W, y: CAMERA.y / H, width: CAMERA.width / W, height: CAMERA.height / H } };
    this.update({ speedKmh: 0, rpm: 0, gear: 'P', ignitionOn: false }, 0);
  }

  public cyclePage(): boolean {
    if (!this.powered || this.parking) return false;
    this.page = (this.page + 1) % TABS.length;
    return true;
  }

  public click(raycaster: T.Raycaster): DisplayClickAction {
    if (!this.powered) return { consumed: false };
    const uv = raycaster.intersectObject(this.screen, false)[0]?.uv;
    if (!uv) return { consumed: false };
    if (this.parking) return { consumed: true, toggleAngle: uv.x > .73 && uv.y < .22 };
    if (uv.y < .142) this.page = Math.min(TABS.length - 1, Math.floor(uv.x * TABS.length));
    return { consumed: true };
  }

  public update(t: InstrumentTelemetry, dt: number): void {
    this.elapsed += dt;
    this.powered = t.ignitionOn ?? t.engineRunning ?? false;
    const shared = t.sharedVehicle, sv = shared?.surroundView;
    this.parking = this.powered && (sv?.supported ? sv.active : String(t.gear).startsWith('R'));
    const night = (t.ambientDaylight ?? 1) < .36;
    this.brightness = T.MathUtils.damp(this.brightness, this.powered ? night ? .62 : .90 : .51, 7, dt);
    this.material.color.setScalar(this.brightness);
    const n = shared?.navigation;
    const key = this.powered ? `${this.page}|${this.parking}|${night}|${shared?.version}|${n?.guidance?.version}|${sv?.cameraAngle}|${t.fuelRangeKm?.toFixed(0)}` : 'off';
    if (key === this.key || this.elapsed < .10 && this.key && key !== 'off') return;
    const elapsed = Number.isFinite(this.elapsed) ? this.elapsed : .1;
    this.elapsed = 0; this.key = key;
    const c = this.canvas.getContext('2d');
    if (!c) return;
    this.texture.needsUpdate = true;
    c.fillStyle = '#060910'; c.fillRect(0, 0, W, H);
    if (!this.powered) return;

    const ink = night ? '#e4edf8' : '#243b52', mute = night ? '#93a9bd' : '#546d85';
    const card = night ? '#172537' : '#f5faff', base = night ? '#101a29' : '#e6eff6';
    const accent = night ? '#9ac8f5' : '#2467ab';
    const label = (value: string, x: number, y: number, size: number, color = ink, center = false, maxWidth?: number) => {
      c.font = `500 ${size}px "Segoe UI", "Microsoft YaHei", sans-serif`;
      c.textAlign = center ? 'center' : 'left'; c.textBaseline = 'middle'; c.fillStyle = color;
      c.fillText(value, x, y, maxWidth ?? W - x);
    };
    const tile = (x: number, y: number, width: number, height: number, color = card) => {
      c.fillStyle = color; c.beginPath(); c.roundRect(x, y, width, height, 22); c.fill();
    };

    c.fillStyle = this.parking ? PARKING.bg : base; c.fillRect(0, 0, W, H);
    if (this.parking) {
      const prox = shared?.parking ?? t.drivingScene?.proximity;
      label('全景泊车', 32, 37, 26, PARKING.text);
      drawSurroundCameraViewportFrame(c, CAMERA.x, CAMERA.y, CAMERA.width, CAMERA.height, true, sv?.cameraAngle, PARKING);
      tile(810, 72, 321, 375, PARKING.card);
      drawSurroundRadarWidget(c, 972, 222, 1.04, prox, sv, PARKING);
      label(surroundNearestLabel(sv?.nearestDistanceM ?? prox?.nearestDistanceM, prox?.active ?? false), 970, 347, 23, PARKING.text, true);
      label('切换视角', 970, 411, 25, PARKING.accent, true);
      return;
    }

    label(TABS[this.page]!, 36, 36, 29);
    label(n?.roadName ?? '红旗 H9', W - 282, 37, 24, mute, false, 240);
    if (this.page !== 2) {
      const width = this.page === 0 ? 681 : 1098;
      tile(26, 67, width, 327);
      if (n?.map.available) {
        const range = Math.max(280, this.zoom.update(elapsed, t.speedKmh / 3.6, n.complexity, String(t.gear)[0] ?? 'P') * 1.9);
        n.map.draw(c, { x: 39, y: 79, width: width - 26, height: 303 }, n.pose.x, n.pose.z, n.pose.yaw, range);
        drawNavigationBanner(c, n.guidance, { x: 49, y: 89, width: 510, height: 116 });
      } else {
        label('地图未载入', 26 + width / 2, 207, 33, accent, true);
        label('F10 打开游戏地图', 26 + width / 2, 251, 23, mute, true);
      }
    }
    const range = Number.isFinite(t.fuelRangeKm) ? `${Math.round(t.fuelRangeKm!)} km` : '—';
    if (this.page === 0) {
      tile(727, 67, 397, 150); tile(727, 235, 397, 159);
      label('续航里程', 755, 109, 22, mute); label(range, 755, 163, 43, accent);
      label('小计行程', 755, 276, 22, mute);
      label(t.trip ? `${t.trip.tripA.distanceKm.toFixed(1)} km` : '—', 755, 333, 42);
    } else if (this.page === 2) {
      const tyres = t.tpmsState ?? shared?.tpmsState;
      for (const [index, status, name] of [
        [0, tyres?.frontLeft, '左前胎压'], [1, tyres?.frontRight, '右前胎压'],
        [2, tyres?.rearLeft, '左后胎压'], [3, tyres?.rearRight, '右后胎压'],
      ] as const) {
        const x = 26 + index % 2 * 374, y = 67 + Math.floor(index / 2) * 169;
        tile(x, y, 350, 148);
        label(name, x + 24, y + 40, 22, mute);
        label(status?.valid && status.pressureKPa !== null ? `${Math.round(status.pressureKPa)} kPa` : '—',
          x + 24, y + 94, 36, status?.valid && status.pressureState !== 'NORMAL' ? '#d18a2f' : accent);
      }
      tile(774, 67, 350, 317);
      label('续航里程', 804, 122, 25, mute); label(range, 804, 185, 45, accent);
      label('总里程', 804, 260, 24, mute);
      label(t.trip ? `${t.trip.totalDistanceKm.toFixed(1)} km` : '—', 804, 322, 35);
    }
    c.fillStyle = night ? '#202d3f' : '#d5e4f0'; c.fillRect(0, 412, W, 68);
    for (const [i, name] of TABS.entries()) {
      const x = (i + .5) * W / TABS.length;
      if (i === this.page) tile(x - 122, 420, 244, 51, card);
      label(name, x, 445, 25, i === this.page ? accent : mute, true);
    }
  }
}
