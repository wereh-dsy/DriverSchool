import * as T from 'three';
import type { InstrumentTelemetry } from './InstrumentCluster';
import { AdaptiveMapZoom } from '../../ui/LocalRoadMap';
import { drawNavigationBanner } from '../../ui/NavigationDisplay';
import { prepareSU7Typography, SU7_FONT_FAMILY } from './SU7Typography';
import {
  drawSurroundAngleDock,
  drawSurroundCameraViewportFrame,
  hitSurroundAngleDock,
  surroundNearestColor,
  surroundNearestLabel,
  surroundSideClearanceText,
  surroundTriggerLabel,
  type SurroundDisplayPalette,
} from './SurroundViewDisplayHelper';
import type { SurroundViewCameraAngle } from '../control/SurroundViewController';

export type SU7CenterPage = 'navigation' | 'surround';

const SU7_PALETTE: SurroundDisplayPalette = {
  bg: '#0d161d',
  card: '#13202a',
  border: '#263a49',
  text: '#dce8ef',
  muted: '#8aa0ae',
  accent: '#4da8e8',
  carBody: '#2b4252',
  carGlass: '#14232e',
};

/** Full-aspect landscape screen. Borrows the existing shared map/360 data; owns only artwork. */
export class SU7CenterDisplay {
  private readonly canvas = document.createElement('canvas');
  public readonly texture: T.CanvasTexture;
  public page: SU7CenterPage = 'navigation';
  public effectivePage: SU7CenterPage = 'navigation';
  private elapsed = Infinity;
  private lastKey = '';
  private readonly zoom = new AdaptiveMapZoom();
  private on = true;
  private isReverse = false;

  public constructor() {
    void prepareSU7Typography().catch(error => console.error('SU7 centre font failed to load', error));
    this.canvas.width = 1024;
    this.canvas.height = 620;
    this.texture = new T.CanvasTexture(this.canvas);
    this.texture.colorSpace = T.SRGBColorSpace;
  }

  public get isParkingView(): boolean {
    return this.effectivePage === 'surround';
  }

  public cyclePage(): void {
    if (this.isReverse) return;
    this.page = this.page === 'navigation' ? 'surround' : 'navigation';
    this.elapsed = Infinity;
  }

  public click(uv: T.Vector2): { consumed: boolean; toggleAngle?: boolean; setAngle?: SurroundViewCameraAngle } {
    if (!this.on) return { consumed: false };
    const x = uv.x * 1024;
    const y = (1 - uv.y) * 620;
    if (this.effectivePage === 'surround') {
      const chosen = hitSurroundAngleDock(x, y, 150, 566, 620, 44);
      if (chosen) {
        this.elapsed = Infinity;
        return { consumed: true, setAngle: chosen };
      }
      if (x >= 790 && x <= 1004 && y >= 566 && y <= 610) {
        if (!this.isReverse) {
          this.page = 'navigation';
          this.effectivePage = 'navigation';
          this.elapsed = Infinity;
          return { consumed: true };
        }
        return { consumed: true };
      }
      // Tap anywhere inside camera pane cycles angle smoothly
      if (y >= 54 && y <= 546) {
        this.elapsed = Infinity;
        return { consumed: true, toggleAngle: true };
      }
    } else if (y >= 556) {
      if (x >= 320 && x <= 500 && !this.isReverse) {
        this.page = 'navigation';
        this.elapsed = Infinity;
        return { consumed: true };
      }
      if (x >= 520 && x <= 710) {
        this.page = 'surround';
        this.elapsed = Infinity;
        return { consumed: true };
      }
    }
    return { consumed: false };
  }

  public update(t: InstrumentTelemetry, dt: number): void {
    const on = t.ignitionOn ?? true;
    this.on = on;
    const selector = String(t.gear).charAt(0);
    this.isReverse = selector === 'R';
    const sv = t.sharedVehicle?.surroundView;
    const autoSurround = on && (sv?.supported ? sv.active : this.isReverse);
    this.effectivePage = autoSurround ? 'surround' : this.page;

    const prox = t.sharedVehicle?.parking;
    const key = [
      on,
      this.effectivePage,
      sv?.reason,
      sv?.cameraAngle,
      prox?.nearestDistanceM?.toFixed(2),
      t.driveMode,
      t.ev ? `${Math.round(t.ev.stateOfCharge * 100)}:${t.ev.batteryPowerKw.toFixed(0)}` : '',
    ].join('|');
    this.elapsed += dt;
    if (this.elapsed < .1 && key === this.lastKey) return;
    const elapsed = Number.isFinite(this.elapsed) ? this.elapsed : .1;
    this.elapsed = 0;
    this.lastKey = key;

    const c = this.canvas.getContext('2d');
    if (!c) return;
    c.fillStyle = '#0d161d';
    c.fillRect(0, 0, 1024, 620);

    if (on) {
      const n = t.sharedVehicle?.navigation;
      if (this.effectivePage === 'surround') {
        drawSurroundCameraViewportFrame(c, 16, 54, 992, 492, true, sv?.cameraAngle, SU7_PALETTE);
      } else {
        if (n?.map.available) {
          const metres = Math.max(300, this.zoom.update(elapsed, t.speedKmh / 3.6, n.complexity, selector) * 2);
          n.map.draw(c, { x: 0, y: 42, width: 1024, height: 514 }, n.pose.x, n.pose.z, n.pose.yaw, metres, (t.ambientDaylight ?? 1) < .2 ? '#18242e' : '#3c4850');
        } else {
          c.fillStyle = '#152735';
          c.fillRect(0, 42, 1024, 514);
          c.fillStyle = '#8096a4';
          c.font = `400 24px ${SU7_FONT_FAMILY}`;
          c.textAlign = 'center';
          c.fillText('Navigation · F10', 512, 300);
        }
        drawNavigationBanner(c, n?.guidance, { x: 18, y: 58, width: 510, height: 136 });
      }

      // Top bar
      c.fillStyle = '#101c26';
      c.fillRect(0, 0, 1024, 44);
      c.fillRect(0, 556, 1024, 64);
      c.fillStyle = '#dce8ef';
      c.font = `500 20px ${SU7_FONT_FAMILY}`;
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText(this.effectivePage === 'surround' ? surroundTriggerLabel(sv?.reason, sv?.cameraAngle) : (n?.roadName ?? 'Xiaomi SU7 Max'), 20, 22, 460);
      if (this.effectivePage === 'surround') {
        const nearM = sv?.nearestDistanceM ?? prox?.nearestDistanceM;
        c.font = `500 17px ${SU7_FONT_FAMILY}`;
        c.fillStyle = '#9db2bf';
        c.textAlign = 'right';
        c.fillText(surroundSideClearanceText(sv), 720, 22);
        c.fillStyle = surroundNearestColor(nearM, '#6bd8a8');
        c.fillText(surroundNearestLabel(nearM, prox?.active ?? false), 915, 22);
      }
      c.fillStyle = '#dce8ef';
      c.font = `500 18px ${SU7_FONT_FAMILY}`;
      c.textAlign = 'right';
      c.fillText(t.ev ? `${(t.ev.stateOfCharge * 100).toFixed(0)}%` : '—', 998, 22);

      // Bottom HyperOS dock: full 4-angle switcher in 360 mode, nav/360 tabs otherwise
      if (this.effectivePage === 'surround') {
        c.textAlign = 'left';
        c.fillStyle = '#dce8ef';
        c.font = `600 18px ${SU7_FONT_FAMILY}`;
        c.fillText('SU7 360°', 22, 588);
        drawSurroundAngleDock(c, 150, 566, 620, 44, sv?.cameraAngle, SU7_PALETTE);
        c.fillStyle = this.isReverse ? '#141e27' : '#21313e';
        c.strokeStyle = this.isReverse ? '#263643' : '#3a556a';
        c.lineWidth = 1.5;
        c.beginPath();
        c.roundRect(790, 566, 214, 44, 10);
        c.fill();
        c.stroke();
        c.fillStyle = this.isReverse ? '#5c6c78' : '#eef7ff';
        c.font = `500 17px ${SU7_FONT_FAMILY}`;
        c.textAlign = 'center';
        c.fillText(this.isReverse ? 'R 挡锁定全景' : '关闭全景 (U)', 897, 588);
      } else {
        c.textAlign = 'left';
        c.fillStyle = '#dce8ef';
        c.fillText('SU7 Max', 24, 588);
        for (const [label, x0, active] of [
          ['导航', 330, true],
          ['360° 全景', 520, false],
        ] as const) {
          c.fillStyle = active ? '#21405a' : '#162430';
          c.beginPath();
          c.roundRect(x0, 566, 170, 44, 10);
          c.fill();
          c.fillStyle = active ? '#eef7ff' : '#8da3b2';
          c.font = `500 18px ${SU7_FONT_FAMILY}`;
          c.textAlign = 'center';
          c.fillText(label, x0 + 85, 588);
        }
        c.fillStyle = '#9bb2c0';
        c.font = `400 18px ${SU7_FONT_FAMILY}`;
        c.textAlign = 'right';
        c.fillText(`${t.driveMode === 'SPORT' ? 'SPORT' : 'COMFORT'} · ${t.ev ? `${t.ev.batteryPowerKw.toFixed(0)} kW` : '—'}`, 996, 588);
      }
    }

    this.texture.needsUpdate = true;
  }
}
