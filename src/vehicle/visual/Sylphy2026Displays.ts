import * as T from 'three';
import type { InstrumentClusterConfig, InstrumentTelemetry } from './InstrumentCluster';
import { activeNavigation, drawCompactNavigationGuidance, drawNavigationBanner } from '../../ui/NavigationDisplay';
import { drawLaneAssistSelection } from './LaneAssistSelectionDisplay';
import { PROXIMITY_COLORS } from '../control/RearParkingProximity';
import type { VehicleAssetRegistry } from './VehicleAssetRegistry';

const canvas = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

const screenTexture = (c: HTMLCanvasElement) => {
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
};

/** Zero diffuse albedo (`color: 0x000000`) prevents bright sky/sunlight from washing out the LCD. */
export const sylphyScreenMaterial = (map: T.Texture) => new T.MeshStandardMaterial({
  color: 0x000000,
  map,
  emissive: 0xffffff,
  emissiveMap: map,
  emissiveIntensity: 0.68,
  roughness: 0.24,
  metalness: 0,
  toneMapped: false,
});

const text = (
  c: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  size: number,
  color: string,
  align: CanvasTextAlign = 'center',
  weight: string | number = 500,
) => {
  c.fillStyle = color;
  c.font = `${weight} ${size}px "Segoe UI", "Microsoft YaHei", sans-serif`;
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.fillText(value, x, y);
};

const roundRect = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  const rad = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + rad, y);
  c.lineTo(x + w - rad, y);
  c.quadraticCurveTo(x + w, y, x + w, y + rad);
  c.lineTo(x + w, y + h - rad);
  c.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  c.lineTo(x + rad, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - rad);
  c.lineTo(x, y + rad);
  c.quadraticCurveTo(x, y, x + rad, y);
  c.closePath();
};

// The production face uses two swept trapezoidal scales, speed on the left
// and RPM on the right, surrounding the central trip/assistance area.
function scalePoint(cx: number, fraction: number): [number, number] {
  const f = T.MathUtils.clamp(fraction, 0, 1);
  const side = cx < 640 ? -1 : 1;
  const points = [[-138, 380], [-184, 358], [-150, 178], [-88, 104], [140, 86]];
  const t = f * (points.length - 1), i = Math.min(points.length - 2, Math.floor(t));
  const a = points[i]!, b = points[i + 1]!;
  return [cx - side * T.MathUtils.lerp(a[0]!, b[0]!, t - i), T.MathUtils.lerp(a[1]!, b[1]!, t - i)];
}

function drawSylphyDialArtwork(c: CanvasRenderingContext2D, config: InstrumentClusterConfig, day: boolean): void {
  const bg = c.createLinearGradient(0, 0, 0, 480);
  bg.addColorStop(0, day ? '#d7e8ef' : '#0c1825');
  bg.addColorStop(0.6, day ? '#afc8d6' : '#07101b');
  bg.addColorStop(1, day ? '#688caa' : '#142c43');
  c.fillStyle = bg; c.fillRect(0, 0, 1280, 480);
  // Fine perspective carpet under the center vehicle, baked once per theme.
  c.strokeStyle = day ? 'rgba(239,250,255,0.22)' : 'rgba(100,173,226,0.08)';
  c.lineWidth = 1;
  for (let i = -20; i <= 20; i++) {
    c.beginPath(); c.moveTo(640 + i * 4, 210); c.lineTo(640 + i * 42, 480); c.stroke();
  }
  for (const cx of [242, 1038]) {
    c.save();
    c.strokeStyle = day ? '#eefaff' : '#79b9db';
    c.lineWidth = 2;
    c.shadowColor = '#c4efff'; c.shadowBlur = day ? 3 : 9;
    c.beginPath();
    for (let i = 0; i <= 80; i++) {
      const [x, y] = scalePoint(cx, i / 80);
      if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
    }
    c.stroke(); c.shadowBlur = 0;
    const speed = cx < 640;
    const count = speed ? Math.round(config.maximumSpeedKmh / 20) : Math.ceil(config.maximumRPM / 1000);
    const inward = speed ? 1 : -1;
    for (let i = 0; i <= count * 2; i++) {
      const f = i / (count * 2), [x, y] = scalePoint(cx, f), major = i % 2 === 0;
      const red = !speed && f * config.maximumRPM >= config.redlineRPM;
      c.strokeStyle = red ? '#d34b4e' : day ? '#526a7d' : '#b7d7e9';
      c.lineWidth = major ? 2 : 1;
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + inward * (major ? 15 : 7), y + 3); c.stroke();
      if (major) text(c, String(speed ? i / 2 * 20 : i / 2), x + inward * 29, y + 4, 17, red ? '#d34b4e' : day ? '#283c4b' : '#dcecf5');
    }
    c.restore();
  }
}

function drawNissanNeedle(c: CanvasRenderingContext2D, cx: number, frac: number, accentColor: string): void {
  const [x, y] = scalePoint(cx, frac), inward = cx < 640 ? 1 : -1;
  c.save();
  c.strokeStyle = accentColor; c.shadowColor = accentColor; c.shadowBlur = 7;
  c.lineWidth = 3; c.beginPath(); c.moveTo(x - inward * 4, y); c.lineTo(x + inward * 22, y + 4); c.stroke();
  c.restore();
}

function drawTopDownSylphy(c: CanvasRenderingContext2D, cx: number, cy: number, scale = 1): void {
  c.save();
  c.translate(cx, cy);
  c.scale(scale, scale);
  c.fillStyle = '#2b3b4e';
  c.strokeStyle = '#6ec4ff';
  c.lineWidth = 2;
  roundRect(c, -46, -104, 92, 208, 22);
  c.fill();
  c.stroke();
  c.fillStyle = '#111a26';
  roundRect(c, -34, -40, 68, 90, 12);
  c.fill();
  c.strokeStyle = 'rgba(120, 200, 255, 0.55)';
  c.strokeRect(-28, -22, 56, 54);
  c.restore();
}

function drawSegmentedBar(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  frac: number,
  segs: number,
  color: string,
): void {
  const f = T.MathUtils.clamp(frac, 0, 1);
  const gap = 3;
  const sw = (w - gap * (segs - 1)) / segs;
  for (let i = 0; i < segs; i++) {
    const active = (i + 0.5) / segs <= f + 0.02;
    c.fillStyle = active ? color : 'rgba(130, 165, 200, 0.18)';
    roundRect(c, x + i * (sw + gap), y, sw, 8, 2);
    c.fill();
  }
}

/**
 * 12.3-inch 15th-Gen Nissan Sylphy Digital Instrument Cluster.
 */
export class Sylphy2026Instruments extends T.Group {
  public readonly canvas = canvas(1280, 480);
  public readonly texture = screenTexture(this.canvas);
  public readonly material = sylphyScreenMaterial(this.texture);
  private readonly scaleArtwork: HTMLCanvasElement;
  private readonly dayArtwork: HTMLCanvasElement;
  private elapsed = Infinity;
  private immediate = '';
  private rpm = 0;
  private speed = 0;
  public view: 'trip' | 'assist' | 'navigation' = 'trip';

  public constructor(
    private readonly config: InstrumentClusterConfig = {
      maximumSpeedKmh: 220,
      maximumRPM: 8000,
      redlineRPM: 6500,
      needleResponse: 11,
      displayStyle: 'sylphy-digital',
      featureClass: 'advanced',
    },
    assets?: VehicleAssetRegistry,
  ) {
    super();
    this.name = 'Sylphy 12.3 inch Digital Instrument Cluster';
    const maxRpm = Math.max(8, Math.ceil(config.maximumRPM / 1000)) * 1000;
    const key = `sylphy-2026-trapezoid-v3/${maxRpm}/${config.maximumSpeedKmh}/${config.redlineRPM}`;
    if (assets) {
      this.scaleArtwork = assets.canvas(key, 1280, 480, ctx => drawSylphyDialArtwork(ctx, config, false));
    } else {
      this.scaleArtwork = canvas(1280, 480);
      const ctx = this.scaleArtwork.getContext('2d');
      if (ctx) drawSylphyDialArtwork(ctx, config, false);
    }

    this.dayArtwork = assets ? assets.canvas(key + '/day', 1280, 480, ctx => drawSylphyDialArtwork(ctx, config, true)) : canvas(1280, 480);
    if (!assets) {
      const ctx = this.dayArtwork.getContext('2d');
      if (ctx) drawSylphyDialArtwork(ctx, config, true);
    }

    const face = new T.Mesh(new T.PlaneGeometry(0.296, 0.111), this.material);
    face.name = 'Sylphy independent digital instrument face';
    face.position.z = 0.002;
    this.add(face);
  }

  public cycleView(): void {
    this.view = this.view === 'trip' ? 'assist' : this.view === 'assist' ? 'navigation' : 'trip';
    this.elapsed = Infinity;
  }

  public update(t: InstrumentTelemetry, dt = 1 / 60): void {
    const safeDt = Math.max(0, dt);
    const on = t.ignitionOn ?? t.engineRunning ?? true;
    const key = JSON.stringify([on, t.gear, Math.round(Math.abs(t.speedKmh)), t.indicators, t.tpmsState?.warning, this.view, t.driveMode]);
    this.elapsed += safeDt;
    const maxScaleRpm = Math.max(8000, Math.ceil(this.config.maximumRPM / 1000) * 1000);
    this.rpm = T.MathUtils.damp(this.rpm, Math.max(0, t.rpm), this.config.needleResponse, safeDt);
    this.speed = T.MathUtils.damp(this.speed, Math.abs(t.speedKmh), this.config.needleResponse, safeDt);
    const day = T.MathUtils.clamp(t.ambientDaylight ?? 1, 0, 1);

    if (this.elapsed < 0.05 && key === this.immediate) {
      this.material.emissiveIntensity = on ? 0.62 + 0.32 * day : 0;
      return;
    }
    this.elapsed = 0;
    this.immediate = key;

    const c = this.canvas.getContext('2d');
    if (!c) return;
    c.fillStyle = '#03050a';
    c.fillRect(0, 0, 1280, 480);

    if (on) {
      const daylight = day > 0.45;
      c.drawImage(daylight ? this.dayArtwork : this.scaleArtwork, 0, 0);
      const ink = daylight ? '#1e3445' : '#edf6fc';
      const eco = t.driveMode === 'ECO';
      const arcColor = eco ? 'rgba(82, 224, 152, 0.72)' : 'rgba(78, 178, 255, 0.72)';
      drawNissanNeedle(c, 1038, this.rpm / maxScaleRpm, arcColor);
      drawNissanNeedle(c, 242, T.MathUtils.clamp(this.speed / this.config.maximumSpeedKmh, 0, 1), arcColor);

      const softCyan = daylight ? '#36536b' : '#94badc';
      const trip = t.trip;
      const tripA = trip?.tripA;

      text(c, String(Math.round(Math.abs(t.speedKmh))), 242, 238, 66, ink, 'center', 500);
      text(c, 'km/h', 242, 288, 19, softCyan);
      const selectorLabel = String(t.gear).charAt(0);
      text(c, selectorLabel, 1038, 226, 58, ink, 'center', 500);
      text(c, eco ? '经济' : '标准', 1038, 280, 18, softCyan);
      text(c, 'RPM×1000', 1038, 334, 15, softCyan);
      text(c, `ODO ${trip ? Math.round(trip.totalDistanceKm) : '—'} km`, 242, 398, 17, softCyan);
      const fuelFrac = t.fuelLevel ?? 0;
      drawSegmentedBar(c, 972, 388, 132, fuelFrac, 8, fuelFrac < 0.16 ? '#d59235' : '#5ca4ce');
      text(c, t.fuelLevel === undefined ? '燃油 —' : `燃油 ${Math.round(fuelFrac * 100)}%`, 1038, 414, 15, softCyan);

      // Top header strip: clock, turn signals, outside temp
      const now = new Date();
      text(c, `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`, 500, 32, 20, softCyan, 'center', 500);
      text(c, t.outsideTemperatureC === undefined ? '22.5 °C' : `${t.outsideTemperatureC.toFixed(1)} °C`, 780, 32, 20, softCyan, 'center', 500);
      const ind = t.indicators ?? {};
      if (ind.leftTurn) text(c, '◀', 432, 32, 26, '#4be384', 'center', 700);
      if (ind.rightTurn) text(c, '▶', 848, 32, 26, '#4be384', 'center', 700);

      // Central digital speedometer + Nissan PRND ladder
      text(c, '车辆信息', 640, 108, 24, ink, 'center', 500);

      // Nissan 3D perspective carpet & central telemetry card
      const scene = t.drivingScene;
      c.save();
      c.beginPath();
      c.rect(454, 176, 372, 206);
      c.clip();
      if (this.view === 'assist' && scene?.lanes.length) {
        scene.lanes.forEach((lane, i) => {
          c.setLineDash(scene.laneMarkings?.[i] === 'dashed' ? [9, 9] : []);
          c.strokeStyle = i < 2 ? '#65bfff' : '#4be384';
          c.lineWidth = 3;
          c.beginPath();
          lane.forEach((p, j) => {
            const depth = 1 + Math.max(0, p.forward) / 8;
            const lx = 640 + (p.x * 48) / depth;
            const ly = 374 - Math.max(0, p.forward) * 4.2;
            j ? c.lineTo(lx, ly) : c.moveTo(lx, ly);
          });
          c.stroke();
        });
        c.setLineDash([]);
        drawTopDownSylphy(c, 640, 342, 0.16);
      } else if (this.view === 'navigation' && activeNavigation(t.sharedVehicle?.navigation.guidance)) {
        drawNavigationBanner(c, t.sharedVehicle?.navigation.guidance, { x: 460, y: 190, width: 360, height: 150 }, true);
      } else {
        // Subtle Nissan highway lane perspective lines + Trip & Eco bar
        c.strokeStyle = 'rgba(101, 191, 255, 0.25)';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(576, 190); c.lineTo(516, 374);
        c.moveTo(704, 190); c.lineTo(764, 374);
        c.stroke();

        const avgFuel = tripA?.averageFuelConsumptionLPer100km == null
          ? '5.9 L/100km'
          : `${tripA.averageFuelConsumptionLPer100km.toFixed(1)} L/100km`;
        const distStr = tripA ? `${tripA.distanceKm.toFixed(1)} km` : '0.0 km';
        const avgSpd = tripA?.averageSpeedKmh == null ? '0 km/h' : `${Math.round(tripA.averageSpeedKmh)} km/h`;

        c.fillStyle = 'rgba(12, 24, 42, 0.78)';
        roundRect(c, 480, 194, 320, 154, 14);
        c.fill();
        c.strokeStyle = 'rgba(101, 191, 255, 0.30)';
        c.lineWidth = 1.2;
        c.stroke();

        text(c, '平均油耗', 562, 222, 16, '#94badc');
        text(c, avgFuel, 562, 252, 21, '#f1f7fd', 'center', 600);
        text(c, '本次里程', 718, 222, 16, '#94badc');
        text(c, distStr, 718, 252, 21, '#f1f7fd', 'center', 600);
        text(c, `平均车速 ${avgSpd}`, 640, 298, 17, '#c6dcf0');
        text(c, eco ? 'ECO 经济模式运行中' : 'XTRONIC CVT · 正常模式', 640, 328, 15, eco ? '#63dc96' : '#7eaad4', 'center', 600);
      }
      c.restore();

      drawCompactNavigationGuidance(c, t.sharedVehicle?.navigation.guidance, { x: 468, y: 386, width: 344, height: 22 });
      drawLaneAssistSelection(c, t.laneAssist, 'bmw', 640, 418, 0.78);

      // Horizontal Nissan PRND selector bar at bottom-left
      const selector = String(t.gear).startsWith('P') ? 'P'
        : String(t.gear).startsWith('R') ? 'R'
        : String(t.gear).startsWith('N') ? 'N'
        : 'D';
      const modes = ['P', 'R', 'N', 'D'] as const;
      modes.forEach((m, idx) => {
        const mx = 176 + idx * 44;
        const active = m === selector;
        if (active) {
          c.fillStyle = m === 'P' ? 'rgba(234, 84, 98, 0.24)' : m === 'R' ? 'rgba(240, 166, 66, 0.24)' : 'rgba(101, 191, 255, 0.24)';
          roundRect(c, mx - 18, 424, 36, 36, 8);
          c.fill();
        }
        const col = active ? (m === 'P' ? '#ff6977' : m === 'R' ? '#f7b252' : '#78ccff') : '#5d738b';
        text(c, m, mx, 442, active ? 28 : 20, col, 'center', active ? 700 : 500);
      });

      // Telltales
      const lamps: [boolean | undefined, string, string, number][] = [
        [ind.parkingBrake, '(P)', '#ed5362', 94],
        [ind.autoHold, 'HOLD', '#63dc96', 376],
        [ind.positionLights, 'POS', '#65bfff', 440],
        [ind.headlights, 'LOW', '#63dc96', 494],
        [ind.highBeam, 'HIGH', '#5aaeff', 548],
        [ind.absWarning, 'ABS', '#f2b844', 762],
        [ind.engineWarning, 'ENG', '#f2b844', 816],
        [ind.tcsActive || ind.escActive || ind.tcsOff || ind.escOff, ind.tcsOff || ind.escOff ? 'ESC OFF' : 'ESC', '#f2b844', 896],
        [t.tpmsState?.warning ?? t.sharedVehicle?.tpmsState.warning, '(!)', '#f2b844', 964],
      ];
      for (const [active, label, color, lx] of lamps) {
        if (active) text(c, label, lx, 442, 16, color, 'center', 700);
      }

      const cruiseText = ind.cruise ? `ProPILOT ${Math.round(t.cruiseTargetSpeedKmh ?? 0)}` : (eco ? 'ECO' : 'ProPILOT 待命');
      text(c, cruiseText, 1086, 442, 18, ind.cruise ? '#63dc96' : '#85a6c8', 'center', 600);
    }

    this.material.emissiveIntensity = on ? 0.62 + 0.32 * day : 0;
    this.texture.needsUpdate = true;
  }
}

export const SYLPHY_PAGES = ['navigation', 'vehicle', 'tyres', 'parking'] as const;
export type SylphyPage = typeof SYLPHY_PAGES[number];

/**
 * 12.3-inch NissanConnect 2.0+ Widescreen Infotainment Display (dark-glass anti-glare theme).
 */
export class Sylphy2026CenterDisplay {
  public readonly canvas = canvas(1280, 720);
  public readonly texture = screenTexture(this.canvas);
  public page: SylphyPage = 'navigation';
  public effectivePage: SylphyPage = 'navigation';
  private readonly mapCanvas = canvas(1280, 720);
  private elapsed = Infinity;
  private on = true;
  private modeKey = '';

  public get isParkingView(): boolean {
    return this.on && this.effectivePage === 'parking';
  }

  public cyclePage(): void {
    this.page = SYLPHY_PAGES[(SYLPHY_PAGES.indexOf(this.page) + 1) % 4]!;
    this.elapsed = Infinity;
  }

  public click(uv: T.Vector2): boolean {
    if (!this.on) return false;
    if (uv.y >= 0.85) {
      this.page = SYLPHY_PAGES[Math.min(3, Math.max(0, Math.floor(uv.x * 4)))]!;
      this.elapsed = Infinity;
      return true;
    }
    if (uv.x <= 0.08 && uv.y >= 0.14 && uv.y <= 0.78) {
      const idx = Math.min(3, Math.max(0, Math.floor(((uv.y - 0.14) / 0.64) * 4)));
      this.page = SYLPHY_PAGES[idx]!;
      this.elapsed = Infinity;
      return true;
    }
    return false;
  }

  public update(t: InstrumentTelemetry, dt: number): void {
    this.elapsed += Math.max(0, dt);
    const on = t.ignitionOn ?? t.engineRunning ?? true;
    this.on = on;
    const day = T.MathUtils.clamp(t.ambientDaylight ?? 1, 0, 1);
    const sv = t.sharedVehicle?.surroundView;
    const nextPage: SylphyPage = (sv?.supported ? sv.active : String(t.gear).startsWith('R')) ? 'parking' : this.page;
    const key = `${on}|${nextPage}|${day > 0.45}|${t.gear}|${Math.round(Math.abs(t.speedKmh))}|${sv?.reason}|${sv?.cameraAngle}|${t.sharedVehicle?.parking?.nearestDistanceM?.toFixed(2)}|${t.driveMode}`;
    if (this.elapsed < 0.12 && key === this.modeKey) return;
    this.elapsed = 0;
    this.modeKey = key;
    this.effectivePage = nextPage;

    const c = this.canvas.getContext('2d');
    if (!c) return;
    // Deep anti-glare NissanConnect dark glass palette (always legible in sunlight & night)
    const bgColor = '#0b121c';
    const cardBg = '#131d2c';
    const cardSub = '#192639';
    const cardBorder = '#28394f';
    const ink = '#eef5fc';
    const inkMuted = '#8da4be';
    const accent = '#5cb8ff';
    const dockBg = '#080d15';

    c.fillStyle = '#04070c';
    c.fillRect(0, 0, 1280, 720);
    if (!on) { this.texture.needsUpdate = true; return; }

    c.fillStyle = bgColor;
    c.fillRect(0, 0, 1280, 720);

    // Top NissanConnect status header
    c.fillStyle = '#0e1724';
    c.fillRect(0, 0, 1280, 56);
    c.fillStyle = cardBorder;
    c.fillRect(0, 55, 1280, 1);
    text(c, 'NISSAN Connect 超智联 · 第十五代轩逸', 112, 28, 19, ink, 'left', 600);

    const now = new Date();
    text(c, `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`, 680, 28, 20, ink, 'center', 600);
    const outT = t.outsideTemperatureC === undefined ? '22.5 °C' : `${t.outsideTemperatureC.toFixed(1)} °C`;
    text(c, `CarPlay  ·  ${outT}  ·  ${t.driveMode === 'ECO' ? 'ECO' : 'NORMAL'}`, 1248, 28, 18, accent, 'right', 600);

    // Left vertical quick-launcher dock (authentic NissanConnect 2.0+ sidebar)
    c.fillStyle = '#09101a';
    c.fillRect(0, 56, 86, 564);
    c.fillStyle = cardBorder;
    c.fillRect(85, 56, 1, 564);
    const railIcons = [
      ['导航', '⌖'],
      ['车辆', '◈'],
      ['胎压', '◎'],
      ['泊车', '▣'],
    ] as const;
    railIcons.forEach(([lbl, sym], idx) => {
      const active = SYLPHY_PAGES[idx] === this.effectivePage;
      const ry = 104 + idx * 124;
      if (active) {
        c.fillStyle = 'rgba(92, 184, 255, 0.18)';
        roundRect(c, 10, ry - 42, 66, 84, 14);
        c.fill();
        c.fillStyle = accent;
        c.fillRect(0, ry - 26, 4, 52);
      }
      text(c, sym, 43, ry - 10, 24, active ? accent : '#768da6');
      text(c, lbl, 43, ry + 22, 14, active ? '#ffffff' : '#768da6', 'center', active ? 600 : 500);
    });

    const selector = String(t.gear).startsWith('P') ? 'P'
      : String(t.gear).startsWith('R') ? 'R'
      : String(t.gear).startsWith('N') ? 'N'
      : 'D';
    const fuelPct = t.fuelLevel === undefined ? '—' : `${Math.round(t.fuelLevel * 100)}%`;

    // Main page content area (x = 104 .. 1258, y = 72 .. 604)
    const scene = t.drivingScene;
    if (this.effectivePage === 'navigation') {
      // Main map card + right-side NissanConnect split widget column (Media + Trip + Weather)
      c.fillStyle = cardBg;
      roundRect(c, 104, 72, 816, 530, 18);
      c.fill();
      c.strokeStyle = cardBorder;
      c.lineWidth = 1.5;
      c.stroke();

      if (scene?.map.available) {
        const p = scene.mapPose;
        const mc = this.mapCanvas.getContext('2d');
        if (mc) {
          c.save();
          roundRect(c, 104, 72, 816, 530, 18);
          c.clip();
          scene.map.draw(mc, { x: 104, y: 72, width: 816, height: 530 }, p.x, p.z, p.yaw, 96);
          c.drawImage(this.mapCanvas, 0, 0);
          scene.map.drawNavigation(c, { x: 104, y: 72, width: 816, height: 530 }, p.x, p.z, 96, p.yaw);
          c.restore();
        }
        drawNavigationBanner(c, t.sharedVehicle?.navigation.guidance, { x: 124, y: 92, width: 410, height: 108 });
      } else {
        c.fillStyle = '#0e1724';
        roundRect(c, 120, 88, 784, 498, 14);
        c.fill();
        c.strokeStyle = 'rgba(92, 184, 255, 0.16)';
        c.stroke();
        // Subtle stylized map grid when off-network
        c.strokeStyle = 'rgba(92, 184, 255, 0.08)';
        c.lineWidth = 1;
        for (let gx = 160; gx < 900; gx += 64) {
          c.beginPath(); c.moveTo(gx, 96); c.lineTo(gx, 578); c.stroke();
        }
        for (let gy = 136; gy < 580; gy += 64) {
          c.beginPath(); c.moveTo(128, gy); c.lineTo(896, gy); c.stroke();
        }
        c.fillStyle = cardSub;
        roundRect(c, 336, 266, 352, 134, 16);
        c.fill();
        c.strokeStyle = cardBorder;
        c.stroke();
        text(c, '高德车载在线导航 · 待命', 512, 316, 24, ink, 'center', 600);
        text(c, '当前场地未载入区域路网', 512, 356, 17, inkMuted);
      }

      // Right-hand NissanConnect desktop cards (x = 938 .. 1258)
      c.fillStyle = cardBg;
      roundRect(c, 938, 72, 320, 255, 18);
      c.fill();
      c.strokeStyle = cardBorder;
      c.stroke();
      drawTopDownSylphy(c, 1020, 198, 0.62);
      text(c, '轩逸 1.6L CVT', 1170, 128, 20, ink, 'center', 600);
      text(c, `${selector} 挡 · ${Math.round(Math.abs(t.speedKmh))} km/h`, 1170, 174, 22, accent, 'center', 600);
      text(c, `燃油 ${fuelPct}`, 1170, 220, 18, inkMuted);
      text(c, `水温 ${t.coolantTemperatureC === undefined ? '—' : Math.round(t.coolantTemperatureC)} °C`, 1170, 258, 18, inkMuted);

      c.fillStyle = cardBg;
      roundRect(c, 938, 345, 320, 257, 18);
      c.fill();
      c.strokeStyle = cardBorder;
      c.stroke();
      text(c, '多媒体 · 无线 CarPlay', 964, 382, 18, accent, 'left', 600);
      c.fillStyle = cardSub;
      roundRect(c, 962, 412, 272, 106, 12);
      c.fill();
      text(c, '城市轻音乐 · FM 97.4', 1098, 450, 19, ink, 'center', 600);
      text(c, '◀◀      ▶ / ❚❚      ▶▶', 1098, 492, 18, '#b8cde2');
      text(c, '语音助手“你好日产”已就绪', 1098, 564, 16, inkMuted);
    } else if (this.effectivePage === 'vehicle') {
      c.fillStyle = cardBg;
      roundRect(c, 104, 72, 1154, 530, 18);
      c.fill();
      c.strokeStyle = cardBorder;
      c.stroke();
      text(c, '2026 第十五代轩逸 · 1.6L CVT 旗舰版', 681, 122, 28, ink, 'center', 600);
      drawTopDownSylphy(c, 681, 346, 0.94);
      for (const [cx, label, val] of [
        [296, '燃油余量', fuelPct],
        [296, '冷却液温度', t.coolantTemperatureC === undefined ? '— °C' : `${Math.round(t.coolantTemperatureC)} °C`],
        [1066, 'CVT 挡位', selector],
        [1066, '驾驶模式', t.driveMode === 'ECO' ? 'ECO' : 'NORMAL'],
      ] as const) {
        const idx = cx < 681 ? (label === '燃油余量' ? 0 : 1) : (label === 'CVT 挡位' ? 0 : 1);
        const ry = 205 + idx * 185;
        c.fillStyle = cardSub;
        roundRect(c, cx - 125, ry, 250, 142, 16);
        c.fill();
        c.strokeStyle = cardBorder;
        c.stroke();
        text(c, label, cx, ry + 42, 19, inkMuted);
        text(c, val, cx, ry + 92, 34, accent, 'center', 600);
      }
    } else if (this.effectivePage === 'tyres') {
      c.fillStyle = cardBg;
      roundRect(c, 104, 72, 1154, 530, 18);
      c.fill();
      c.strokeStyle = cardBorder;
      c.stroke();
      text(c, '胎压监测 · TPMS (标准冷态 230 kPa)', 681, 120, 26, ink, 'center', 600);
      drawTopDownSylphy(c, 681, 348, 0.92);
      const tpms = t.tpmsState ?? t.sharedVehicle?.tpmsState;
      (['frontLeft', 'frontRight', 'rearLeft', 'rearRight'] as const).forEach((id, n) => {
        const tyre = tpms?.[id];
        const x = n % 2 ? 1020 : 342;
        const y = n < 2 ? 258 : 452;
        const reading = tpms?.available && tyre?.valid && tyre.pressureKPa !== null ? String(tyre.pressureKPa) : '—';
        const warn = tyre?.valid && tyre.pressureState !== 'NORMAL';
        c.fillStyle = cardSub;
        roundRect(c, x - 125, y - 64, 250, 128, 16);
        c.fill();
        c.strokeStyle = warn ? '#e0962a' : cardBorder;
        c.stroke();
        text(c, ['左前', '右前', '左后', '右后'][n]!, x, y - 36, 18, inkMuted);
        text(c, `${reading} kPa`, x, y + 16, 34, warn ? '#e0962a' : ink, 'center', 600);
      });
    } else {
      c.fillStyle = cardBg;
      roundRect(c, 104, 72, 1154, 530, 18);
      c.fill();
      c.strokeStyle = cardBorder;
      c.stroke();
      const title = String(t.gear).startsWith('R') ? '倒车影像 · 360° 全景辅助'
        : sv?.reason === 'NARROW_PASSAGE' ? '全景影像 · 狭窄路段'
        : sv?.reason === 'OBSTACLE_DANGER' ? '全景影像 · 障碍物预警' : '360° 全景影像';
      text(c, title, 780, 108, 25, ink, 'center', 600);

      // Left radar perimeter panel inside parking page
      c.fillStyle = cardSub;
      roundRect(c, 122, 134, 192, 408, 14);
      c.fill();
      drawTopDownSylphy(c, 218, 338, 0.68);
      const parking = scene?.proximity ?? t.sharedVehicle?.parking;
      const positions: readonly [number, number, number, number][] = [
        [146, 200, 36, 14], [190, 182, 56, 14], [254, 200, 36, 14], [288, 308, 14, 54],
        [254, 456, 36, 14], [190, 474, 56, 14], [146, 456, 36, 14], [134, 308, 14, 54],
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
      c.strokeStyle = cardBorder;
      c.stroke();
      text(c, '360° 全景俯视', 511, 338, 22, inkMuted, 'center', 500);
      text(c, sv?.cameraAngle === 'FRONT' ? '前视广角' : '倒车广角', 969, 338, 22, inkMuted, 'center', 500);
      text(
        c,
        parking?.active ? (parking.nearestDistanceM === null ? '四周无障碍' : `最近距离 ${parking.nearestDistanceM.toFixed(2)} m`) : '泊车雷达待命',
        786, 572, 21, inkMuted,
      );
    }

    // Bottom dark NissanConnect dock & dual-zone A/C readout (uv.y >= 0.85)
    c.fillStyle = dockBg;
    c.fillRect(0, 620, 1280, 100);
    c.fillStyle = 'rgba(92, 184, 255, 0.28)';
    c.fillRect(0, 620, 1280, 1.5);
    ['导航', '车辆', '胎压', '泊车'].forEach((label, n) => {
      const active = SYLPHY_PAGES[n] === this.effectivePage;
      const cx = n * 320 + 160;
      if (active) {
        c.fillStyle = 'rgba(92, 184, 255, 0.16)';
        roundRect(c, n * 320 + 54, 634, 212, 70, 14);
        c.fill();
        c.fillStyle = accent;
        c.fillRect(n * 320 + 90, 696, 140, 4);
      }
      text(c, label, cx, 669, 26, active ? '#ffffff' : '#859bb2', 'center', active ? 600 : 500);
    });
    text(c, '23.0°', 38, 670, 21, '#d8e6f5', 'left', 600);
    text(c, '23.0°', 1242, 670, 21, '#d8e6f5', 'right', 600);

    this.texture.needsUpdate = true;
  }
}
