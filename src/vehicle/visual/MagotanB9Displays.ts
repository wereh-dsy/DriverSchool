import * as T from 'three';
import type { InstrumentClusterConfig, InstrumentTelemetry } from './InstrumentCluster';
import { drawLaneAssistSelection } from './LaneAssistSelectionDisplay';
import { drawNavigationBanner, drawCompactNavigationGuidance, activeNavigation } from '../../ui/NavigationDisplay';
import { lateralBoundaryColor } from './LateralAssistDisplay';
import { PROXIMITY_COLORS } from '../control/RearParkingProximity';
import type { VehicleAssetRegistry } from './VehicleAssetRegistry';

const FONT = '"Segoe UI", "Microsoft YaHei", sans-serif';
const DIAL_FONT = '"Arial Narrow", "Segoe UI", "Microsoft YaHei", sans-serif';
const SPEED_MARKS = [0, 20, 40, 60, 80, 100, 120, 150, 180, 220, 260] as const;

function speedFraction(speed: number, maximum: number): number {
  const value = Math.max(0, Math.min(260, (speed / Math.max(1, maximum)) * 260));
  const i = SPEED_MARKS.findIndex(v => v >= value);
  if (i <= 0) return i === 0 ? 0 : 1;
  return (i - 1 + (value - SPEED_MARKS[i - 1]!) / (SPEED_MARKS[i]! - SPEED_MARKS[i - 1]!)) / (SPEED_MARKS.length - 1);
}

function text(
  c: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  size: number,
  color = '#f4f0e6',
  align: CanvasTextAlign = 'center',
  weight: 400 | 500 | 600 | 700 = 500,
  font = FONT,
) {
  c.font = `${weight} ${size}px ${font}`;
  c.fillStyle = color;
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.fillText(s, x, y);
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + rr, y);
  c.lineTo(x + w - rr, y);
  c.quadraticCurveTo(x + w, y, x + w, y + rr);
  c.lineTo(x + w, y + h - rr);
  c.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  c.lineTo(x + rr, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - rr);
  c.lineTo(x, y + rr);
  c.quadraticCurveTo(x, y, x + rr, y);
  c.closePath();
}

function canvas(w: number, h: number) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return cv;
}

function screenTexture(cv: HTMLCanvasElement) {
  const t = new T.CanvasTexture(cv);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function magotanScreenMaterial(texture: T.Texture): T.MeshPhysicalMaterial {
  return new T.MeshPhysicalMaterial({
    color: 0x000000,
    emissive: 0xffffff,
    emissiveMap: texture,
    emissiveIntensity: .85,
    roughness: .16,
    metalness: 0,
    clearcoat: .12,
    clearcoatRoughness: .12,
    specularIntensity: .14,
    envMapIntensity: .10,
    toneMapped: false,
    side: T.DoubleSide,
  });
}

function drawLightingIcon(
  c: CanvasRenderingContext2D,
  kind: 'position' | 'lowBeam' | 'highBeam' | 'rearFog',
  cx: number,
  cy: number,
): void {
  c.save();
  c.translate(cx, cy);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.lineWidth = 2.0;
  if (kind === 'position') {
    c.strokeStyle = '#3de080';
    c.beginPath(); c.arc(-3, 0, 5.2, Math.PI * .5, Math.PI * 1.5); c.closePath(); c.stroke();
    c.beginPath(); c.arc(3, 0, 5.2, -Math.PI * .5, Math.PI * .5); c.closePath(); c.stroke();
    for (const dy of [-4, 0, 4]) {
      c.beginPath(); c.moveTo(-11, dy * 1.15); c.lineTo(-15, dy * 1.35); c.stroke();
      c.beginPath(); c.moveTo(11, dy * 1.15); c.lineTo(15, dy * 1.35); c.stroke();
    }
  } else if (kind === 'lowBeam') {
    c.strokeStyle = '#3de080';
    c.beginPath();
    c.moveTo(2, -7); c.quadraticCurveTo(11, -6.5, 11, 0); c.quadraticCurveTo(11, 6.5, 2, 7);
    c.closePath(); c.stroke();
    for (const dy of [-5, -1.7, 1.7, 5]) {
      c.beginPath(); c.moveTo(-1.5, dy); c.lineTo(-11, dy + 3); c.stroke();
    }
  } else if (kind === 'highBeam') {
    c.strokeStyle = '#479eff';
    c.beginPath();
    c.moveTo(2, -7); c.quadraticCurveTo(11, -6.5, 11, 0); c.quadraticCurveTo(11, 6.5, 2, 7);
    c.closePath(); c.stroke();
    for (const dy of [-5, -1.7, 1.7, 5]) {
      c.beginPath(); c.moveTo(-1.5, dy); c.lineTo(-12, dy); c.stroke();
    }
  } else {
    c.strokeStyle = '#f5a828';
    c.beginPath();
    c.moveTo(-2, -7); c.quadraticCurveTo(-11, -6.5, -11, 0); c.quadraticCurveTo(-11, 6.5, -2, 7);
    c.closePath(); c.stroke();
    for (const dy of [-4.2, 0, 4.2]) {
      c.beginPath(); c.moveTo(1, dy); c.lineTo(11.5, dy); c.stroke();
    }
    c.beginPath();
    c.moveTo(6, -7); c.quadraticCurveTo(8.5, -3.5, 6, 0); c.quadraticCurveTo(3.5, 3.5, 6, 7);
    c.stroke();
  }
  c.restore();
}

function drawFuelIcon(c: CanvasRenderingContext2D, x: number, y: number, color = '#e5bd67', scale = 1): void {
  c.save();
  c.translate(x, y);
  c.scale(scale, scale);
  c.strokeStyle = color;
  c.lineWidth = 2;
  c.lineJoin = 'round';
  c.beginPath();
  c.rect(-7, -9, 11, 18);
  c.rect(-5, -7, 7, 6);
  c.moveTo(-9, 10); c.lineTo(6, 10);
  c.moveTo(4, -3); c.bezierCurveTo(11, -5, 8, 9, 12, 7); c.lineTo(12, -5); c.lineTo(8, -9);
  c.stroke();
  c.restore();
}

function drawClockIcon(c: CanvasRenderingContext2D, x: number, y: number, color = '#e5bd67'): void {
  c.save();
  c.translate(x, y);
  c.strokeStyle = color;
  c.lineWidth = 1.9;
  c.beginPath();
  c.arc(0, 0, 10, 0, Math.PI * 2);
  c.moveTo(0, -6); c.lineTo(0, 0); c.lineTo(5, 2);
  c.stroke();
  c.restore();
}

function drawRouteIcon(c: CanvasRenderingContext2D, x: number, y: number, color = '#e5bd67'): void {
  c.save();
  c.translate(x, y);
  c.strokeStyle = color;
  c.lineWidth = 1.9;
  c.beginPath();
  c.arc(-9, 0, 3.2, 0, Math.PI * 2);
  c.moveTo(-5.5, 0); c.lineTo(5.5, 0);
  c.moveTo(12.2, 0); c.arc(9, 0, 3.2, 0, Math.PI * 2);
  c.stroke();
  c.restore();
}

function drawMiniGaugeIcon(c: CanvasRenderingContext2D, x: number, y: number, color = '#e5bd67'): void {
  c.save();
  c.translate(x, y);
  c.strokeStyle = color;
  c.lineWidth = 1.9;
  c.beginPath();
  c.arc(0, 2, 10, Math.PI * .9, Math.PI * 2.1);
  c.moveTo(0, 2); c.lineTo(5, -4);
  c.stroke();
  c.restore();
}

function drawOdoBadge(c: CanvasRenderingContext2D, x: number, y: number): void {
  c.save();
  c.translate(x, y);
  c.strokeStyle = '#cbb88d';
  c.lineWidth = 1.6;
  roundRect(c, -21, -10, 42, 20, 4);
  c.stroke();
  c.beginPath();
  c.moveTo(-7, -10); c.lineTo(-7, 10);
  c.moveTo(7, -10); c.lineTo(7, 10);
  c.stroke();
  text(c, '0', -14, 0.5, 13, '#d9cca9', 'center', 600);
  text(c, '0', 0, 0.5, 13, '#d9cca9', 'center', 600);
  text(c, '1', 14, 0.5, 13, '#f2c155', 'center', 600);
  c.restore();
}

function drawTopDownMagotan(c: CanvasRenderingContext2D, cx: number, cy: number, scale = 1): void {
  c.save();
  c.translate(cx, cy);
  c.scale(scale, scale);

  const shadow = c.createRadialGradient(0, 4, 20, 0, 4, 195);
  shadow.addColorStop(0, 'rgba(0,0,0,0.42)');
  shadow.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = shadow;
  c.beginPath(); c.ellipse(0, 6, 86, 185, 0, 0, Math.PI * 2); c.fill();

  c.fillStyle = '#0c1015';
  for (const sx of [-62, 46]) {
    roundRect(c, sx, -106, 16, 48, 5); c.fill();
    roundRect(c, sx, 60, 16, 48, 5); c.fill();
  }

  const bodyGrad = c.createLinearGradient(-58, 0, 58, 0);
  bodyGrad.addColorStop(0, '#44505d');
  bodyGrad.addColorStop(.25, '#8c99a6');
  bodyGrad.addColorStop(.52, '#c8d2dc');
  bodyGrad.addColorStop(.78, '#7a8794');
  bodyGrad.addColorStop(1, '#3c4754');
  c.fillStyle = bodyGrad;
  roundRect(c, -56, -158, 112, 316, 32);
  c.fill();
  c.strokeStyle = '#b4c0cc';
  c.lineWidth = 2;
  c.stroke();

  c.fillStyle = '#5f6c79';
  for (const sx of [-1, 1]) {
    c.beginPath();
    c.ellipse(sx * 64, -56, 12, 6.5, sx * -.16, 0, Math.PI * 2);
    c.fill();
  }

  c.fillStyle = '#18212b';
  c.beginPath();
  c.moveTo(-43, -58); c.lineTo(43, -58); c.lineTo(38, -20); c.lineTo(-38, -20);
  c.closePath(); c.fill();

  c.fillStyle = '#11161d';
  roundRect(c, -38, -14, 76, 98, 10); c.fill();
  c.strokeStyle = '#4e5b68'; c.lineWidth = 1.5; c.stroke();

  c.fillStyle = '#151c24';
  c.beginPath();
  c.moveTo(-40, 88); c.lineTo(40, 88); c.lineTo(35, 118); c.lineTo(-35, 118);
  c.closePath(); c.fill();

  c.strokeStyle = '#607080'; c.lineWidth = 1.4;
  c.beginPath();
  c.moveTo(-28, -144); c.lineTo(-22, -64);
  c.moveTo(28, -144); c.lineTo(22, -64);
  c.stroke();

  c.fillStyle = '#d4e9ff';
  c.fillRect(-46, -152, 26, 5);
  c.fillRect(20, -152, 26, 5);

  c.fillStyle = '#e03b48';
  c.fillRect(-46, 148, 92, 5);
  c.fillStyle = '#ff9a9a';
  c.fillRect(-44, 149, 20, 3);
  c.fillRect(24, 149, 20, 3);
  c.restore();
}

/**
 * Cached B9 twin-dial artwork: dark recessed faces, warm champagne scales,
 * a yellow-gold illuminated rim, and red tachometer warning zone.
 */
function drawMagotanDialArtwork(c: CanvasRenderingContext2D, config: InstrumentClusterConfig): void {
  const bg = c.createLinearGradient(0, 0, 0, 480);
  bg.addColorStop(0, '#07080c');
  bg.addColorStop(.55, '#030407');
  bg.addColorStop(1, '#050609');
  c.fillStyle = bg;
  c.fillRect(0, 0, 1280, 480);

  const a = (f: number) => Math.PI * (.77 + 1.46 * f);
  const maxRpm = Math.max(8, Math.ceil(config.maximumRPM / 1000));
  const maxSpeed = config.maximumSpeedKmh || 260;

  for (const [cx, isRpm] of [[248, true], [1032, false]] as const) {
    const cy = 236;
    // Thin golden LCD rim, kept separate from the warning colors.
    c.save();
    const rimGrad = c.createLinearGradient(cx - 180, cy - 180, cx + 180, cy + 180);
    rimGrad.addColorStop(0, '#8f641d');
    rimGrad.addColorStop(.38, '#f0ba47');
    rimGrad.addColorStop(.68, '#ffdc87');
    rimGrad.addColorStop(1, '#9c6c18');
    c.strokeStyle = rimGrad;
    c.lineWidth = 2;
    c.shadowColor = '#e5ad3d';
    c.shadowBlur = 7;
    c.beginPath(); c.arc(cx, cy, 181, a(0), a(1)); c.stroke();
    c.restore();

    // Recessed graduated scale with a narrow illuminated outer edge.
    const band = c.createRadialGradient(cx, cy, 144, cx, cy, 180);
    band.addColorStop(0, '#0b0906');
    band.addColorStop(.16, '#201b12');
    band.addColorStop(.45, '#443922');
    band.addColorStop(.78, '#80673a');
    band.addColorStop(1, '#c5a565');
    c.strokeStyle = band;
    c.lineWidth = 13;
    c.beginPath(); c.arc(cx, cy, 166, a(0), a(1)); c.stroke();

    // Soft golden lower idle zone accent wedge at 0..1 on tachometer
    if (isRpm) {
      c.save();
      c.strokeStyle = 'rgba(245, 185, 62, 0.62)';
      c.lineWidth = 10;
      c.beginPath(); c.arc(cx, cy, 166, a(0), a(1 / maxRpm)); c.stroke();
      c.restore();
    }

    const labels = isRpm
      ? Array.from({ length: maxRpm + 1 }, (_, i) => i)
      : SPEED_MARKS.map(v => Math.round((v / 260) * maxSpeed));
    const totalSub = (labels.length - 1) * 5;
    for (let i = 0; i <= totalSub; i++) {
      const f = i / totalSub;
      const ang = a(f);
      const major = i % 5 === 0;
      const half = !major && i % 5 === 2;
      const red = isRpm && f * (maxRpm * 1000) >= config.redlineRPM;
      const ray = (inner: number, outer: number) => {
        c.beginPath();
        c.moveTo(cx + Math.cos(ang) * inner, cy + Math.sin(ang) * inner);
        c.lineTo(cx + Math.cos(ang) * outer, cy + Math.sin(ang) * outer);
        c.stroke();
      };
      c.strokeStyle = 'rgba(14, 10, 5, 0.60)';
      c.lineWidth = 1;
      ray(155, 178);
      c.strokeStyle = red ? '#ea4b56' : major ? '#fff4d9' : half ? '#d8c69c' : '#ab9463';
      c.lineWidth = major ? 2.5 : 1.1;
      ray(major ? 149 : half ? 168 : 171, 178);
    }

    for (const [radius, color, width] of [
      [178, '#f0d89c', 1.2],
      [153, 'rgba(220, 185, 110, 0.30)', 1],
      [112, '#352e22', 2.4],
    ] as const) {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.beginPath();
      c.arc(cx, cy, radius, radius === 112 ? 0 : a(0), radius === 112 ? Math.PI * 2 : a(1));
      c.stroke();
    }

    labels.forEach((v, idx) => {
      const f = isRpm ? idx / maxRpm : speedFraction(v, maxSpeed);
      const ang = a(f);
      const nr = isRpm ? 131 : 131;
      c.font = `500 ${isRpm ? 25 : 21}px ${DIAL_FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = isRpm && v * 1000 >= config.redlineRPM ? '#ff757e' : '#f7eed8';
      c.fillText(String(v), cx + Math.cos(ang) * nr, cy + Math.sin(ang) * nr);
    });

    if (isRpm) {
      text(c, 'rpm', cx - 129, cy + 95, 13, '#d0bd92', 'center', 700);
      text(c, '×1000', cx - 129, cy + 110, 12, '#d0bd92', 'center', 700);
    } else {
      text(c, 'km/h', cx - 122, cy + 96, 13, '#d0bd92', 'center', 500);
    }
  }
}

function drawMagotanNeedle(c: CanvasRenderingContext2D, cx: number, fraction: number): void {
  const ang = Math.PI * (.77 + 1.46 * Math.max(0, Math.min(1, fraction)));
  c.save();
  c.translate(cx, 236);
  c.rotate(ang);
  c.strokeStyle = 'rgba(245, 195, 82, 0.32)';
  c.lineWidth = 8;
  c.beginPath(); c.moveTo(111, 0); c.lineTo(176, 0); c.stroke();
  c.fillStyle = '#fff9eb';
  c.beginPath(); c.moveTo(108, -2.4); c.lineTo(179, -0.9); c.lineTo(179, 0.9); c.lineTo(108, 2.4); c.closePath(); c.fill();
  c.strokeStyle = '#ebb03c';
  c.lineWidth = 1;
  c.beginPath(); c.moveTo(118, 2.4); c.lineTo(176, 0.9); c.stroke();
  c.restore();
}

/**
 * 10.25-inch Magotan B9 Digital Cockpit Pro:
 * Twin circular scales, central digital speed and 2x2 trip data,
 * left odometer and right navigation prompt with restrained yellow-gold backlight.
 */
export class MagotanB9Instruments extends T.Group {
  public readonly canvas = canvas(1280, 480);
  public readonly texture = screenTexture(this.canvas);
  public readonly material = magotanScreenMaterial(this.texture);
  private readonly scaleArtwork: HTMLCanvasElement;
  private elapsed = Infinity;
  private immediate = '';
  private rpm = 0;
  private speed = 0;
  public view: 'trip' | 'assist' | 'navigation' = 'trip';

  public constructor(
    private readonly config: InstrumentClusterConfig = {
      maximumSpeedKmh: 260,
      maximumRPM: 7000,
      redlineRPM: 6700,
      needleResponse: 12,
      displayStyle: 'magotan-digital',
      featureClass: 'advanced',
    },
    assets?: VehicleAssetRegistry,
  ) {
    super();
    this.name = 'B9 10.25 inch Digital Cockpit';
    const maxRpm = Math.max(8, Math.ceil(config.maximumRPM / 1000)) * 1000;
    const key = `magotan-b9-dials-gold-v3/${maxRpm}/${config.maximumSpeedKmh}/${config.redlineRPM}`;
    if (assets) {
      this.scaleArtwork = assets.canvas(key, 1280, 480, c => drawMagotanDialArtwork(c, config));
    } else {
      this.scaleArtwork = canvas(1280, 480);
      const ctx = this.scaleArtwork.getContext('2d');
      if (ctx) drawMagotanDialArtwork(ctx, config);
    }
    const bezel = new T.MeshStandardMaterial({ color: 0x090c11, roughness: .18, metalness: .16 });
    const housing = new T.Mesh(new T.BoxGeometry(.296, .118, .016), bezel);
    housing.name = 'B9 instrument housing';
    housing.position.z = -.008;
    this.add(housing);
    const face = new T.Mesh(new T.PlaneGeometry(.282, .106), this.material);
    face.name = 'B9 independent digital instrument face';
    face.position.z = .002;
    this.add(face);
  }

  public cycleView(): void {
    this.view = this.view === 'trip' ? 'assist' : this.view === 'assist' ? 'navigation' : 'trip';
    this.elapsed = Infinity;
  }

  public update(t: InstrumentTelemetry, dt = 1 / 60): void {
    const safeDt = Math.max(0, dt);
    const on = t.ignitionOn ?? t.engineRunning ?? true;
    const key = JSON.stringify([on, t.gear, Math.round(Math.abs(t.speedKmh)), t.indicators, t.tpmsState?.warning, this.view]);
    this.elapsed += safeDt;
    const maxScaleRpm = Math.max(8000, Math.ceil(this.config.maximumRPM / 1000) * 1000);
    this.rpm = T.MathUtils.damp(this.rpm, Math.max(0, t.rpm), this.config.needleResponse, safeDt);
    this.speed = T.MathUtils.damp(this.speed, Math.abs(t.speedKmh), this.config.needleResponse, safeDt);
    const day = T.MathUtils.clamp(t.ambientDaylight ?? 1, 0, 1);

    if (this.elapsed < .05 && key === this.immediate) {
      this.material.emissiveIntensity = on ? .54 + .30 * day : 0;
      return;
    }
    this.elapsed = 0;
    this.immediate = key;
    const c = this.canvas.getContext('2d');
    if (!c) return;
    c.fillStyle = '#030407';
    c.fillRect(0, 0, 1280, 480);

    if (on) {
      c.drawImage(this.scaleArtwork, 0, 0);
      drawMagotanNeedle(c, 248, this.rpm / maxScaleRpm);
      drawMagotanNeedle(c, 1032, speedFraction(this.speed, this.config.maximumSpeedKmh));

      const accent = '#f0ba47';
      const accentSoft = '#c6ad78';
      const trip = t.trip;
      const tripA = trip?.tripA;

      // Left dial interior: odometer badge + divider + 总距离 + coolant temp (Photo 1 & 2)
      drawOdoBadge(c, 248, 174);
      c.strokeStyle = 'rgba(232, 194, 114, 0.35)';
      c.lineWidth = 1.3;
      c.beginPath(); c.moveTo(154, 224); c.lineTo(342, 224); c.stroke();
      text(c, `${Math.round(trip?.totalDistanceKm ?? 74)} km`, 248, 258, 26, '#f6eedb', 'center', 600);
      text(c, '总距离', 248, 294, 19, accentSoft, 'center', 500);
      if (t.coolantTemperatureC !== undefined) {
        text(c, `${Math.round(t.coolantTemperatureC)} °C`, 248, 354, 18, '#b5a785');
      }

      // Top center bar: clock & outside temp + turn arrows
      const now = new Date();
      text(c, `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`, 488, 38, 22, '#e8dfc9', 'center', 500);
      text(c, t.outsideTemperatureC === undefined ? '— °C' : `${t.outsideTemperatureC.toFixed(1)} °C`, 792, 38, 22, '#e8dfc9', 'center', 500);

      // Central large speed readout (keeps '88' direct text for selftest)
      text(c, String(Math.round(Math.abs(t.speedKmh))), 640, 110, 78, '#fff8e8', 'center', 600);
      text(c, 'km/h', 640, 162, 21, accentSoft, 'center', 500);

      // Central info zone (default: Photo 2's 2x2 Trip Computer grid + perspective road beam)
      const scene = t.drivingScene;
      c.save();
      c.beginPath();
      c.rect(456, 184, 368, 212);
      c.clip();
      if (this.view === 'assist' && scene?.lanes.length) {
        scene.lanes.forEach((lane, i) => {
          c.setLineDash(scene.laneMarkings?.[i] === 'dashed' ? [9, 9] : []);
          c.strokeStyle = lateralBoundaryColor(scene.lateralAssist, i, accent);
          c.lineWidth = 3;
          c.beginPath();
          lane.forEach((p, j) => {
            const depth = 1 + Math.max(0, p.forward) / 8;
            const lx = 640 + (p.x * 48) / depth;
            const ly = 382 - Math.max(0, p.forward) * 4.2;
            j ? c.lineTo(lx, ly) : c.moveTo(lx, ly);
          });
          c.stroke();
        });
        c.setLineDash([]);
        drawTopDownMagotan(c, 640, 352, .16);
      } else if (this.view === 'navigation' && activeNavigation(t.sharedVehicle?.navigation.guidance)) {
        drawNavigationBanner(c, t.sharedVehicle?.navigation.guidance, { x: 462, y: 204, width: 356, height: 148 }, true);
      } else {
        const mins = tripA ? Math.floor(tripA.operatingTimeSeconds / 60) : 0;
        const tStr = tripA ? `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')} h` : '0:00 h';
        const avgFuel = tripA?.averageFuelConsumptionLPer100km == null
          ? '--.- l/100km'
          : `${tripA.averageFuelConsumptionLPer100km.toFixed(1)} l/100km`;
        const distStr = tripA ? `${tripA.distanceKm.toFixed(1)} km` : '0.0 km';
        const avgSpd = tripA?.averageSpeedKmh == null ? '0 km/h' : `${Math.round(tripA.averageSpeedKmh)} km/h`;

        drawClockIcon(c, 550, 212, accent);
        text(c, tStr, 550, 244, 24, '#f5eedc');
        drawFuelIcon(c, 730, 212, accent, .88);
        text(c, avgFuel, 730, 244, 22, '#f5eedc');
        drawRouteIcon(c, 550, 286, accent);
        text(c, distStr, 550, 318, 24, '#f5eedc');
        drawMiniGaugeIcon(c, 730, 286, accent);
        text(c, avgSpd, 730, 318, 24, '#f5eedc');
        text(c, t.driveMode && t.driveMode !== 'NORMAL' ? `自启动起 · ${t.driveMode}` : '自启动起', 640, 366, 20, accentSoft);
      }
      c.restore();

      // Subtle luminous perspective road cone at bottom center (Photo 1 & 2)
      const cone = c.createRadialGradient(640, 466, 8, 640, 444, 78);
      cone.addColorStop(0, 'rgba(242, 204, 122, 0.20)');
      cone.addColorStop(.55, 'rgba(218, 178, 98, 0.08)');
      cone.addColorStop(1, 'rgba(0, 0, 0, 0)');
      c.fillStyle = cone;
      c.beginPath();
      c.moveTo(604, 398); c.lineTo(676, 398); c.lineTo(712, 470); c.lineTo(568, 470);
      c.closePath(); c.fill();

      drawCompactNavigationGuidance(c, t.sharedVehicle?.navigation.guidance, { x: 468, y: 398, width: 344, height: 22 });
      drawLaneAssistSelection(c, t.laneAssist, 'audi', 640, 428, .78);

      // Right dial interior: navigation status or assist badge (Photo 1 & 2)
      if (activeNavigation(t.sharedVehicle?.navigation.guidance)) {
        drawNavigationBanner(c, t.sharedVehicle?.navigation.guidance, { x: 924, y: 176, width: 216, height: 120 }, true);
      } else {
        text(c, '目的地导航未开始。', 1032, 236, 20, '#dcd2ba');
      }
      if (scene?.lateralAssist?.lccActive || scene?.lateralAssist?.lkaActive) {
        text(c, scene.lateralAssist.lccActive ? 'IQ.Drive LCC' : 'IQ.Drive LKA', 1032, 344, 18, '#77dca0', 'center', 600);
      }

      // Bottom left bar: telltales & gear indicator (keeps 'D5' direct text)
      const gearText = String(t.gear);
      const gearColor = gearText.startsWith('P') ? '#e84c5c' : gearText.startsWith('R') ? '#f0a642' : '#ffd872';
      text(c, gearText, 248, 446, 34, gearColor, 'center', 700);

      const i = t.indicators ?? {};
      if (i.leftTurn) text(c, '◀', 420, 38, 28, '#4be384', 'center', 700);
      if (i.rightTurn) text(c, '▶', 860, 38, 28, '#4be384', 'center', 700);
      if (i.positionLights) drawLightingIcon(c, 'position', 110, 412);
      if (i.headlights) drawLightingIcon(c, 'lowBeam', 148, 412);
      if (i.highBeam) drawLightingIcon(c, 'highBeam', 186, 412);
      if (i.rearFogLights) drawLightingIcon(c, 'rearFog', 330, 412);
      const lamps: [boolean | undefined, string, string, number][] = [
        [i.parkingBrake, '(P)', '#ed5362', 110],
        [i.autoHold, 'HOLD', '#6ee09c', 162],
        [i.absWarning, 'ABS', '#f2b844', 324],
        [i.engineWarning, 'ENG', '#f2b844', 376],
        [i.tcsActive || i.escActive || i.tcsOff || i.escOff, i.tcsOff || i.escOff ? 'ESC OFF' : 'ESC', '#f2b844', 906],
        [t.tpmsState?.warning ?? t.sharedVehicle?.tpmsState.warning, '(!)', '#f2b844', 964],
      ];
      for (const [active, label, color, lx] of lamps) {
        if (active) text(c, label, lx, 446, 17, color, 'center', 700);
      }

      // Bottom right bar: fuel level & TrA / Cruise
      const fuelPct = t.fuelLevel === undefined ? '—' : `${Math.round(t.fuelLevel * 100)}%`;
      drawFuelIcon(c, 1004, 446, accent, .85);
      text(c, fuelPct, 1044, 446, 19, '#e8dfc9', 'center', 600);
      text(c, i.cruise ? `${Math.round(t.cruiseTargetSpeedKmh ?? 0)} km/h` : 'TrA', 1106, 446, 18, i.cruise ? '#6ee09c' : '#9c9278', 'center', 600);
    }

    this.material.emissiveIntensity = on ? .54 + .30 * day : 0;
    this.texture.needsUpdate = true;
  }
}

export const MAGOTAN_PAGES = ['navigation', 'vehicle', 'tyres', 'parking'] as const;
export type MagotanPage = typeof MAGOTAN_PAGES[number];

/**
 * 15-inch China-market B9 Magotan MIB4 floating display with adaptive day/night frosted-glass cards,
 * persistent top/bottom climate dock bars, live navigation, vehicle telemetry, TPMS & 360/parking aid.
 */
export class MagotanB9CenterDisplay {
  public readonly canvas = canvas(1280, 720);
  public readonly texture = screenTexture(this.canvas);
  public page: MagotanPage = 'navigation';
  public effectivePage: MagotanPage = 'navigation';
  private readonly mapCanvas = canvas(1280, 720);
  private elapsed = Infinity;
  private on = true;
  private modeKey = '';

  public get isParkingView(): boolean { return this.on && this.effectivePage === 'parking'; }
  public cyclePage(): void {
    this.page = MAGOTAN_PAGES[(MAGOTAN_PAGES.indexOf(this.page) + 1) % 4]!;
    this.elapsed = Infinity;
  }

  public click(uv: T.Vector2): boolean {
    if (!this.on || uv.y < .86) return false;
    this.page = MAGOTAN_PAGES[Math.min(3, Math.max(0, Math.floor(uv.x * 4)))]!;
    this.elapsed = Infinity;
    return true;
  }

  public update(t: InstrumentTelemetry, dt: number): void {
    this.elapsed += Math.max(0, dt);
    const on = t.ignitionOn ?? t.engineRunning ?? true;
    this.on = on;
    const day = T.MathUtils.clamp(t.ambientDaylight ?? 1, 0, 1);
    const sv = t.sharedVehicle?.surroundView;
    const nextPage: MagotanPage = (sv?.supported ? sv.active : String(t.gear).startsWith('R')) ? 'parking' : this.page;
    const key = `${on}|${nextPage}|${day > .45}|${t.gear}|${Math.round(Math.abs(t.speedKmh))}|${sv?.reason}|${sv?.cameraAngle}|${t.sharedVehicle?.parking?.nearestDistanceM?.toFixed(2)}`;
    if (this.elapsed < .12 && key === this.modeKey) return;
    this.elapsed = 0;
    this.modeKey = key;
    this.effectivePage = nextPage;

    const c = this.canvas.getContext('2d');
    if (!c) return;
    const light = day >= .45;
    const bgColor = light ? '#d8dee6' : '#0b0f16';
    const cardBg = light ? '#f2f5f9' : '#141a24';
    const cardBorder = light ? '#bcc6d4' : '#2c3645';
    const ink = light ? '#1a212b' : '#f2ede2';
    const inkMuted = light ? '#5f6b7a' : '#9aa6b4';
    const accent = light ? '#b87d1a' : '#f0b844';
    const dockBg = light ? '#1f252e' : '#0a0e14';

    c.fillStyle = '#06080c';
    c.fillRect(0, 0, 1280, 720);
    if (!on) { this.texture.needsUpdate = true; return; }

    c.fillStyle = bgColor;
    c.fillRect(0, 0, 1280, 720);

    // Persistent top status bar (Photo 4)
    c.fillStyle = light ? '#e7ecf2' : '#111620';
    c.fillRect(0, 0, 1280, 56);
    c.fillStyle = cardBorder;
    c.fillRect(0, 55, 1280, 1);
    text(c, 'MAGOTAN', 34, 28, 19, ink, 'left', 600);
    const now = new Date();
    text(c, `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`, 640, 28, 20, ink, 'center', 600);
    const outT = t.outsideTemperatureC === undefined ? '22.5 °C' : `${t.outsideTemperatureC.toFixed(1)} °C`;
    text(c, `${outT}  ·  ${t.driveMode ?? 'NORMAL'}`, 1246, 28, 19, accent, 'right', 600);

    // Persistent MIB4 left sidebar vehicle card (Photo 4)
    c.fillStyle = cardBg;
    roundRect(c, 22, 74, 272, 528, 20);
    c.fill();
    c.strokeStyle = cardBorder;
    c.lineWidth = 1.5;
    c.stroke();
    drawTopDownMagotan(c, 158, 275, .74);
    text(c, `${String(t.gear)} · ${Math.round(Math.abs(t.speedKmh))} km/h`, 158, 495, 22, ink, 'center', 600);
    const rangePct = t.fuelLevel === undefined ? '—' : `${Math.round(t.fuelLevel * 100)}%`;
    text(c, `燃油 ${rangePct} · 380TSI`, 158, 535, 18, inkMuted);

    // Right main workspace (x = 314 .. 1258)
    const scene = t.drivingScene;
    if (this.effectivePage === 'navigation') {
      c.fillStyle = cardBg;
      roundRect(c, 314, 74, 944, 528, 20);
      c.fill();
      c.strokeStyle = cardBorder;
      c.stroke();
      if (scene?.map.available) {
        const p = scene.mapPose;
        const mc = this.mapCanvas.getContext('2d');
        if (mc) {
          c.save();
          roundRect(c, 314, 74, 944, 528, 20);
          c.clip();
          scene.map.draw(mc, { x: 314, y: 74, width: 944, height: 528 }, p.x, p.z, p.yaw, 96);
          c.drawImage(this.mapCanvas, 0, 0);
          scene.map.drawNavigation(c, { x: 314, y: 74, width: 944, height: 528 }, p.x, p.z, 96, p.yaw);
          c.restore();
        }
        drawNavigationBanner(c, t.sharedVehicle?.navigation.guidance, { x: 338, y: 96, width: 430, height: 112 });
      } else {
        c.fillStyle = light ? '#e9eef4' : '#1b2230';
        roundRect(c, 616, 268, 340, 128, 16);
        c.fill();
        c.strokeStyle = cardBorder;
        c.stroke();
        text(c, '导航未激活', 786, 316, 28, ink, 'center', 600);
        text(c, '当前场地暂无路网数据', 786, 356, 19, inkMuted);
      }
    } else if (this.effectivePage === 'vehicle') {
      c.fillStyle = cardBg;
      roundRect(c, 314, 74, 944, 528, 20);
      c.fill(); c.strokeStyle = cardBorder; c.stroke();
      text(c, '全新迈腾 B9 · 380TSI 至尊版', 786, 122, 32, ink, 'center', 600);
      drawTopDownMagotan(c, 786, 346, .95);
      for (const [cx, label, val] of [
        [456, '燃油余量', rangePct],
        [456, '冷却液温度', t.coolantTemperatureC === undefined ? '— °C' : `${Math.round(t.coolantTemperatureC)} °C`],
        [1116, '当前挡位', String(t.gear)],
        [1116, '驾驶模式', t.driveMode ?? 'NORMAL'],
      ] as const) {
        const idx = cx < 786 ? (label === '燃油余量' ? 0 : 1) : (label === '当前挡位' ? 0 : 1);
        const ry = 210 + idx * 185;
        c.fillStyle = light ? '#e7ecf3' : '#1b2330';
        roundRect(c, cx - 115, ry, 230, 138, 16);
        c.fill(); c.strokeStyle = cardBorder; c.stroke();
        text(c, label, cx, ry + 42, 20, inkMuted);
        text(c, val, cx, ry + 90, 34, accent, 'center', 600);
      }
    } else if (this.effectivePage === 'tyres') {
      c.fillStyle = cardBg;
      roundRect(c, 314, 74, 944, 528, 20);
      c.fill(); c.strokeStyle = cardBorder; c.stroke();
      text(c, '轮胎压力监测 · TPMS', 786, 118, 28, ink, 'center', 600);
      drawTopDownMagotan(c, 786, 348, .92);
      const tpms = t.tpmsState ?? t.sharedVehicle?.tpmsState;
      (['frontLeft', 'frontRight', 'rearLeft', 'rearRight'] as const).forEach((id, n) => {
        const tyre = tpms?.[id];
        const x = n % 2 ? 1094 : 478;
        const y = n < 2 ? 260 : 454;
        const reading = tpms?.available && tyre?.valid && tyre.pressureKPa !== null ? String(tyre.pressureKPa) : '—';
        const warn = tyre?.valid && tyre.pressureState !== 'NORMAL';
        c.fillStyle = light ? '#e8edf4' : '#1b2330';
        roundRect(c, x - 120, y - 62, 240, 124, 16);
        c.fill();
        c.strokeStyle = warn ? '#e0962a' : cardBorder;
        c.stroke();
        text(c, ['左前', '右前', '左后', '右后'][n]!, x, y - 36, 18, inkMuted);
        text(c, `${reading} kPa`, x, y + 14, 34, warn ? '#e0962a' : ink, 'center', 600);
      });
    } else {
      c.fillStyle = cardBg;
      roundRect(c, 314, 74, 944, 528, 20);
      c.fill(); c.strokeStyle = cardBorder; c.stroke();
      const title = String(t.gear).startsWith('R') ? '倒车辅助'
        : sv?.reason === 'NARROW_PASSAGE' ? '泊车感知 · 狭窄路段'
        : sv?.reason === 'OBSTACLE_DANGER' ? '泊车感知 · 障碍物预警' : '泊车感知';
      text(c, title, 786, 108, 26, ink, 'center', 600);
      const parking = scene?.proximity ?? t.sharedVehicle?.parking;
      const positions: readonly [number, number, number, number][] = [
        [80, 148, 38, 16], [128, 128, 60, 16], [198, 148, 38, 16], [234, 248, 16, 54],
        [198, 384, 38, 16], [128, 404, 60, 16], [80, 384, 38, 16], [66, 248, 16, 54],
      ];
      parking?.zones.forEach((z, n) => {
        const [rx, ry, rw, rh] = positions[n]!;
        c.fillStyle = PROXIMITY_COLORS[z.severity];
        roundRect(c, rx, ry, rw, rh, 5);
        c.fill();
      });
      c.fillStyle = '#070b10';
      roundRect(c, 328, 134, 916, 408, 12);
      c.fill();
      c.strokeStyle = cardBorder; c.stroke();
      text(c, '360° 透明俯视', 493, 338, 22, inkMuted, 'center', 500);
      text(c, sv?.cameraAngle === 'FRONT' ? '前视' : sv?.cameraAngle === 'SURROUND_3D' ? '3D环视' : sv?.cameraAngle === 'SIDE_NARROW' ? '窄路双侧' : '后视', 951, 338, 22, inkMuted, 'center', 500);
      text(
        c,
        parking?.active ? (parking.nearestDistanceM === null ? '四周无障碍' : `最近距离 ${parking.nearestDistanceM.toFixed(2)} m`) : '泊车雷达待命',
        786, 570, 22, inkMuted,
      );
    }

    // Bottom dark VW MIB4 dock & AC temp bar (y >= 620 maps to uv.y >= 0.86)
    c.fillStyle = dockBg;
    c.fillRect(0, 620, 1280, 100);
    c.fillStyle = 'rgba(240, 184, 68, 0.28)';
    c.fillRect(0, 620, 1280, 1.5);
    ['导航', '车辆', '胎压', '泊车'].forEach((label, n) => {
      const active = MAGOTAN_PAGES[n] === this.effectivePage;
      const cx = n * 320 + 160;
      if (active) {
        c.fillStyle = 'rgba(240, 184, 68, 0.14)';
        roundRect(c, n * 320 + 44, 634, 232, 72, 14);
        c.fill();
        c.fillStyle = '#f0b844';
        c.fillRect(n * 320 + 82, 698, 156, 4);
      }
      text(c, label, cx, 670, 28, active ? '#fff8e8' : '#96a0ac', 'center', active ? 600 : 500);
    });
    text(c, '17.0°', 38, 670, 21, '#d8dee6', 'left', 600);
    text(c, '17.5°', 1242, 670, 21, '#d8dee6', 'right', 600);

    this.texture.needsUpdate = true;
  }
}

/**
 * 11.6-inch Passenger Entertainment Display: matches Photo 4's clean 3-card MIB4 passenger layout,
 * preserving crisp legibility across day/night and '副驾娱乐' assertion.
 */
export class MagotanB9PassengerDisplay {
  public readonly canvas = canvas(960, 540);
  public readonly texture = screenTexture(this.canvas);
  private elapsed = Infinity;
  private key = '';

  public update(t: InstrumentTelemetry, dt: number): void {
    this.elapsed += Math.max(0, dt);
    const on = t.ignitionOn ?? t.engineRunning ?? true;
    const day = T.MathUtils.clamp(t.ambientDaylight ?? 1, 0, 1);
    const nextKey = `${on}|${day >= .45}`;
    if (this.elapsed < .4 && nextKey === this.key) return;
    this.elapsed = 0;
    this.key = nextKey;

    const c = this.canvas.getContext('2d');
    if (!c) return;
    c.fillStyle = '#070a10';
    c.fillRect(0, 0, 960, 540);

    if (on) {
      const light = day >= .45;
      c.fillStyle = light ? '#dce2ea' : '#0f141e';
      c.fillRect(0, 0, 960, 540);

      c.fillStyle = light ? '#e7ecf2' : '#141a25';
      c.fillRect(0, 0, 960, 66);
      text(c, '副驾娱乐', 38, 33, 25, light ? '#1a212b' : '#f2ede2', 'left', 600);
      text(c, 'MAGOTAN', 922, 33, 19, light ? '#8d6217' : '#d2ab58', 'right', 600);

      const cards: readonly [string, string, string][] = [
        ['♪  在线媒体', '播放喜欢的音乐或电台', '蓝牙 · 待连接'],
        ['⊞  应用精选', '爱奇艺 · 网易云 · 酷狗', '长按可自由排列'],
        ['☆  出行助手', '副驾独立导航与空调控制', '同步至中控'],
      ];
      cards.forEach(([title, sub, foot], idx) => {
        const rx = 34 + idx * 304;
        c.fillStyle = light ? '#f4f7fb' : '#18202d';
        roundRect(c, rx, 98, 284, 348, 20);
        c.fill();
        c.strokeStyle = light ? '#c0cad6' : '#2d394b';
        c.lineWidth = 2;
        c.stroke();

        c.fillStyle = light ? '#e4eaf1' : '#202b3c';
        roundRect(c, rx + 26, 134, 232, 92, 14);
        c.fill();
        text(c, title, rx + 142, 180, 26, light ? '#1b2430' : '#f5eedc', 'center', 600);
        text(c, sub, rx + 142, 290, 20, light ? '#465260' : '#b7c2ce');
        text(c, foot, rx + 142, 396, 18, light ? '#9a6b1b' : '#e0b251', 'center', 600);
      });

      text(c, '欢迎乘坐全新迈腾 · 智能副驾屏', 480, 496, 21, light ? '#4d5968' : '#b5aa94');
    }
    this.texture.needsUpdate = true;
  }
}
