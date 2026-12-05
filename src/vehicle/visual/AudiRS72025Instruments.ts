import * as T from 'three';
import { lateralBoundaryColor } from './LateralAssistDisplay';
import type { InstrumentClusterConfig, InstrumentTelemetry } from './InstrumentCluster';

const W = 1280, H = 480;
const WHITE = '#f1efe9', SILVER = '#c8cfd6', MUTED = '#8e969e', RED = '#e82638', AMBER = '#f3b742', GREEN = '#4ed884';
const read = (n: number | null | undefined, d = 0) => (typeof n === 'number' && Number.isFinite(n) ? n.toFixed(d) : '—');

type RSLayout = 0 | 1 | 2; // 0 = RS Sport (twin dials), 1 = RS Performance (hockey-stick), 2 = RS Runway (twin perspective)

/** Authentic Audi RS chamfered square digital numerals & gear glyphs. */
const GLYPHS: Record<string, readonly (readonly [number, number])[]> = {
  '0': [[.20, .05], [.70, .05], [.84, .19], [.84, .81], [.70, .95], [.20, .95], [.06, .81], [.06, .19], [.20, .05]],
  '1': [[.22, .22], [.48, .05], [.48, .95]],
  '2': [[.08, .18], [.20, .05], [.70, .05], [.84, .18], [.84, .37], [.70, .50], [.20, .50], [.06, .64], [.06, .95], [.84, .95]],
  '3': [[.08, .05], [.70, .05], [.84, .18], [.84, .37], [.70, .50], [.34, .50], [.70, .50], [.84, .63], [.84, .82], [.70, .95], [.08, .95]],
  '4': [[.70, .95], [.70, .05], [.56, .05], [.06, .66], [.06, .70], [.86, .70]],
  '5': [[.82, .05], [.08, .05], [.08, .48], [.70, .48], [.84, .61], [.84, .82], [.70, .95], [.08, .95]],
  '6': [[.78, .05], [.22, .05], [.06, .21], [.06, .82], [.20, .95], [.70, .95], [.84, .82], [.84, .61], [.70, .49], [.06, .49]],
  '7': [[.06, .05], [.84, .05], [.84, .16], [.34, .95]],
  '8': [[.20, .50], [.06, .37], [.06, .18], [.20, .05], [.70, .05], [.84, .18], [.84, .37], [.70, .50], [.20, .50], [.06, .63], [.06, .82], [.20, .95], [.70, .95], [.84, .82], [.84, .63], [.70, .50]],
  '9': [[.08, .95], [.68, .95], [.84, .79], [.84, .18], [.70, .05], [.20, .05], [.06, .18], [.06, .38], [.20, .50], [.84, .50]],
  'P': [[.10, .95], [.10, .05], [.68, .05], [.84, .19], [.84, .42], [.68, .56], [.10, .56]],
  'N': [[.10, .95], [.10, .05], [.82, .95], [.82, .05]],
  'R': [[.10, .95], [.10, .05], [.68, .05], [.84, .19], [.84, .42], [.68, .55], [.10, .55], [.48, .55], [.84, .95]],
  'D': [[.10, .95], [.10, .05], [.60, .05], [.84, .28], [.84, .72], [.60, .95], [.10, .95]],
  'S': [[.82, .16], [.70, .05], [.20, .05], [.08, .17], [.08, .38], [.20, .50], [.70, .50], [.84, .62], [.84, .83], [.70, .95], [.20, .95], [.08, .84]],
  'M': [[.06, .95], [.06, .05], [.46, .58], [.86, .05], [.86, .95]],
  '—': [[.14, .50], [.78, .50]],
};

function rsNumber(c: CanvasRenderingContext2D, value: string, x: number, y: number, height: number, color = WHITE, strokeScale = .108): void {
  const width = height * .66, advance = width * 1.04;
  c.save();
  c.translate(x - (value.length * advance - (advance - width)) / 2, y - height / 2);
  c.strokeStyle = color; c.lineWidth = height * strokeScale; c.lineJoin = 'bevel'; c.lineCap = 'butt';
  for (const ch of value) {
    const pts = GLYPHS[ch];
    if (pts) {
      c.beginPath();
      pts.forEach(([px, py], i) => (i ? c.lineTo(px * width, py * height) : c.moveTo(px * width, py * height)));
      c.stroke();
    }
    c.translate(advance, 0);
  }
  c.restore();
}

function drawText(c: CanvasRenderingContext2D, s: string, x: number, y: number, size = 22, color = WHITE, align: CanvasTextAlign = 'center', weight = 500): void {
  c.font = `${weight} ${size}px "Bahnschrift", "Segoe UI", "Microsoft YaHei", sans-serif`;
  c.textAlign = align; c.textBaseline = 'middle'; c.fillStyle = color; c.fillText(s, x, y);
}

function strokePoly(c: CanvasRenderingContext2D, pts: readonly (readonly [number, number])[], color: string | CanvasGradient, width = 2, close = false): void {
  c.strokeStyle = color; c.lineWidth = width; c.lineJoin = 'round'; c.lineCap = 'butt';
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  if (close) c.closePath();
  c.stroke();
}

function drawRhombus(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  c.fillStyle = RED;
  c.beginPath();
  c.moveTo(x + w * .28, y - h / 2); c.lineTo(x + w, y - h / 2);
  c.lineTo(x + w * .72, y + h / 2); c.lineTo(x, y + h / 2);
  c.closePath(); c.fill();
}

/** Authentic 2025 Audi RS 7 Virtual Cockpit Plus (1920x720) with RS Sport, RS Performance & RS Runway layouts. */
export class AudiRS72025Instruments extends T.Group {
  private readonly canvas = document.createElement('canvas');
  private readonly texture: T.CanvasTexture;
  private readonly material: T.MeshBasicMaterial;
  private elapsed = Infinity;
  private clock = 0;
  private lastKey = '';
  private rpm = 0;
  private layoutOverride: RSLayout | undefined;
  private mode: InstrumentTelemetry['driveMode'];

  private defaultLayout(mode: InstrumentTelemetry['driveMode']): RSLayout {
    if (mode === 'SPORT_PLUS') return 2; // RS Runway
    if (mode === 'SPORT') return 1;      // RS Performance (hockey-stick)
    return 0;                            // RS Sport (twin dials)
  }

  public cycleLayout(): boolean {
    const current = this.layoutOverride ?? this.defaultLayout(this.mode);
    this.layoutOverride = ((current + 1) % 3) as RSLayout;
    this.lastKey = '';
    this.elapsed = Infinity;
    return true;
  }

  public constructor(private readonly config: InstrumentClusterConfig) {
    super();
    this.canvas.width = 1920;
    this.canvas.height = 720;
    this.texture = new T.CanvasTexture(this.canvas);
    this.texture.colorSpace = T.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.material = new T.MeshBasicMaterial({ map: this.texture, toneMapped: false, fog: false });
    // Chamfered octagonal C8 Virtual Cockpit screen contour matching the physical satin bezel.
    const shape = new T.Shape();
    const hw = .149, hh = .056, chTop = .028, chBot = .012;
    shape.moveTo(-hw + chBot, -hh);
    shape.lineTo(hw - chBot, -hh);
    shape.lineTo(hw, -hh + chBot);
    shape.lineTo(hw, hh - chTop);
    shape.lineTo(hw - chTop, hh);
    shape.lineTo(-hw + chTop, hh);
    shape.lineTo(-hw, hh - chTop);
    shape.lineTo(-hw, -hh + chBot);
    shape.closePath();
    const geometry = new T.ShapeGeometry(shape, 4), uv = geometry.getAttribute('uv'), p = geometry.getAttribute('position');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / (hw * 2) + .5, p.getY(i) / (hh * 2) + .5);
    const screen = new T.Mesh(geometry, this.material);
    screen.name = 'RS7 12.3-inch RS virtual cockpit plus';
    this.add(screen);
    this.update({ rpm: 0, speedKmh: 0, gear: 'P', ignitionOn: false }, 0);
  }

  public update(t: InstrumentTelemetry, dt: number): void {
    const on = t.ignitionOn ?? t.engineRunning ?? false;
    const step = Math.max(0, dt), day = t.ambientDaylight ?? 1;
    this.clock += step;
    this.elapsed += step;
    this.rpm = on ? T.MathUtils.damp(this.rpm, Number.isFinite(t.rpm) ? Math.max(0, t.rpm) : 0, this.config.needleResponse, step) : 0;
    this.material.color.setScalar(on ? (day < .35 ? .68 : .95) : .35);
    if (t.driveMode !== this.mode) { this.mode = t.driveMode; this.layoutOverride = undefined; }

    const layout: RSLayout = this.layoutOverride ?? this.defaultLayout(t.driveMode);
    const modeLabel = t.driveMode === 'SPORT' ? 'RS 1' : t.driveMode === 'SPORT_PLUS' ? 'RS 2' : t.driveMode === 'ECO' ? 'efficiency' : 'auto';
    const isRSMode = t.driveMode === 'SPORT' || t.driveMode === 'SPORT_PLUS';
    const p = t.icePerformance, trip = t.trip?.tripA;
    const lamps = t.indicators, manual = t.manualSelectionActive ?? false;
    const redline = this.config.redlineRPM;
    const shiftWarn = manual && this.rpm >= redline - 1100;
    const flashOn = Math.floor(this.clock * 8) % 2 === 0;

    const key = [
      on, modeLabel, layout, t.gear, Math.round(Math.abs(t.speedKmh)), Math.round(this.rpm / 15),
      Math.round((p?.shaftPowerW ?? 0) / 1500), Math.round((p?.netTorqueNm ?? 0) / 4), read(p?.boostPressureBar, 2),
      read(trip?.distanceKm, 1), read(trip?.averageFuelConsumptionLPer100km, 1), read(t.fuelLevel, 2),
      read(t.coolantTemperatureC), read(t.transmissionTemperatureC), read(t.fuelRangeKm), read(t.outsideTemperatureC, 1),
      read(t.cruiseTargetSpeedKmh), t.laneAssist?.mode, t.drivingScene?.lateralAssist?.lccActive, t.drivingScene?.lateralAssist?.lkaActive,
      t.measuredAcceleration ? `${Math.round(t.measuredAcceleration.lateralMps2 * 5)},${Math.round(t.measuredAcceleration.longitudinalMps2 * 5)}` : '',
      JSON.stringify(lamps), t.tpmsState?.warning, shiftWarn ? (flashOn ? 1 : 0) : 0,
    ].join('|');

    if (this.elapsed < 1 / 24 || key === this.lastKey) return;
    this.elapsed = 0;
    this.lastKey = key;

    const c = this.canvas.getContext('2d')!;
    c.setTransform(1.5, 0, 0, 1.5, 0, 0);
    // Deep anti-glare OLED black backdrop with subtle carbon-slate center depth.
    const bg = c.createRadialGradient(W / 2, H * .52, 60, W / 2, H * .52, 680);
    bg.addColorStop(0, '#0d1015'); bg.addColorStop(.55, '#06080b'); bg.addColorStop(1, '#020304');
    c.fillStyle = bg; c.fillRect(0, 0, W, H);
    this.texture.needsUpdate = true;
    if (!on) return;

    const rawGear = String(t.gear);
    const gearNumber = rawGear.replace(/^[DMS]/, '') || rawGear;
    const shiftColor = this.rpm >= redline - 150 ? RED : this.rpm >= redline - 550 ? AMBER : GREEN;

    // 1. Curved flanking LED coolant (left) & fuel (right) wing gauges (authentic C8 pods).
    this.drawSideWings(c, t.coolantTemperatureC, t.fuelLevel);

    // 2. Signature Audi Sport top horizon glow & status bar.
    const topGlow = c.createLinearGradient(145, 22, 1135, 22);
    topGlow.addColorStop(0, 'rgba(220,30,48,0)'); topGlow.addColorStop(.18, 'rgba(224,34,52,0.85)');
    topGlow.addColorStop(.5, 'rgba(240,42,58,0.95)'); topGlow.addColorStop(.82, 'rgba(224,34,52,0.85)');
    topGlow.addColorStop(1, 'rgba(220,30,48,0)');
    c.fillStyle = topGlow; c.fillRect(145, 22, 990, 2.5);
    strokePoly(c, [[132, 66], [1148, 66]], '#3c424a', 1);

    // Top-left: red fuel range pill + cruise target speed when active.
    c.fillStyle = '#c42232'; c.fillRect(156, 36, 10, 14);
    drawText(c, t.fuelRangeKm == null ? '— km' : read(t.fuelRangeKm) + ' km', 176, 44, 19, WHITE, 'left', 600);
    if (lamps?.cruise && t.cruiseTargetSpeedKmh != null) {
      drawText(c, `CRUISE ${Math.round(t.cruiseTargetSpeedKmh)}`, 320, 44, 16, GREEN, 'left', 600);
    }

    // Top-center: Audi Virtual Cockpit subtle header status bar (active layout name).
    const layoutTag = layout === 2 ? 'RS RUNWAY' : layout === 1 ? 'RS PERFORMANCE' : 'RS SPORT';
    drawText(c, layoutTag, W / 2, 44, 15, '#9ea7b1', 'center', 600);

    // Top-right: drive mode badge with red Audi Sport rhombus for RS1 / RS2.
    if (isRSMode) drawRhombus(c, 1054, 44, 18, 15);
    drawText(c, modeLabel, 1126, 44, 19, isRSMode ? WHITE : SILVER, 'right', 600);

    // 3. Render active Virtual Cockpit Plus layout.
    if (layout === 1) {
      this.drawRSPerformance(c, t, gearNumber, manual, shiftWarn, shiftColor, flashOn);
    } else if (layout === 2) {
      this.drawRSRunway(c, t, gearNumber, manual, shiftWarn, shiftColor, flashOn);
    } else {
      this.drawRSSport(c, t, modeLabel, isRSMode, gearNumber, manual);
    }

    // 4. Motorsport RS Shift Light bar along top of center zone when in manual mode near redline.
    if (shiftWarn) {
      this.drawShiftLights(c, flashOn);
    }

    // 5. Bottom horizon line, crisp Audi vector telltales, outside temp & odometer/trip strip.
    const botLine = c.createLinearGradient(120, 408, 1160, 408);
    botLine.addColorStop(0, '#3a4048'); botLine.addColorStop(.5, '#8c929a'); botLine.addColorStop(1, '#3a4048');
    strokePoly(c, [[120, 408], [1160, 408]], botLine, 1.2);
    this.drawTelltales(c, t);
    drawText(c, t.outsideTemperatureC == null ? '— °C' : `${read(t.outsideTemperatureC, 1)} °C`, 192, 439, 18, SILVER, 'left', 500);
    drawText(c, `${read(t.trip?.totalDistanceKm, 0)} km`, 560, 439, 19, WHITE, 'center', 600);
    drawText(c, `Trip ${read(trip?.distanceKm, 1)} km`, 760, 439, 18, SILVER, 'center', 500);
    drawText(c, manual ? 'M' : rawGear[0] ?? 'P', 1085, 439, 18, isRSMode ? RED : SILVER, 'right', 700);
  }

  /** Curved flanking segmented LED Coolant (°C) & Fuel gauges mirroring the physical C8 bezel wings. */
  private drawSideWings(c: CanvasRenderingContext2D, coolantC: number | undefined, fuelLevel: number | undefined): void {
    const drawWing = (left: boolean, frac: number | undefined, lowWarn: boolean) => {
      const segments = 8;
      // Subtle curved inner divider arc.
      c.strokeStyle = '#363d46'; c.lineWidth = 1.6;
      c.beginPath();
      if (left) { c.moveTo(106, 98); c.quadraticCurveTo(84, 240, 106, 384); }
      else { c.moveTo(W - 106, 98); c.quadraticCurveTo(W - 84, 240, W - 106, 384); }
      c.stroke();

      for (let i = 0; i < segments; i++) {
        const u = i / (segments - 1); // 0 = bottom, 1 = top
        const y = 354 - u * 224;
        const curve = Math.sin(u * Math.PI) * 14;
        const xBase = left ? 52 - curve : W - 52 + curve;
        const lit = frac !== undefined && u <= T.MathUtils.clamp(frac, 0, 1) + .04;
        const isRedZone = left ? i >= 6 : i <= 1;
        c.fillStyle = lit ? (isRedZone || lowWarn ? RED : WHITE) : (isRedZone ? '#3d151b' : '#20262e');
        c.beginPath();
        c.roundRect(left ? xBase : xBase - 22, y - 5, 22, 10, 2);
        c.fill();
      }
      // Labels & icons matching rs7-2025-cockpit.jpg & audi-interior.jpg.
      if (left) {
        drawText(c, '130', 62, 104, 13, RED, 'center', 700);
        drawText(c, '90', 76, 242, 13, MUTED, 'center', 600);
        drawText(c, '50', 62, 382, 13, SILVER, 'center', 600);
        // Thermometer icon.
        c.strokeStyle = SILVER; c.lineWidth = 1.6;
        c.beginPath(); c.moveTo(86, 174); c.lineTo(86, 192); c.stroke();
        c.beginPath(); c.arc(86, 194, 3, 0, Math.PI * 2); c.fillStyle = SILVER; c.fill();
        drawText(c, '°C', 74, 152, 12, MUTED, 'center', 600);
      } else {
        drawText(c, '1/1', W - 62, 104, 13, SILVER, 'center', 600);
        drawText(c, '1/2', W - 76, 242, 13, MUTED, 'center', 600);
        drawText(c, 'R', W - 62, 382, 13, RED, 'center', 700);
        // Fuel pump icon.
        c.strokeStyle = lowWarn ? AMBER : SILVER; c.lineWidth = 1.6;
        c.strokeRect(W - 92, 176, 11, 15);
        c.beginPath(); c.moveTo(W - 81, 180); c.lineTo(W - 77, 184); c.lineTo(W - 77, 190); c.stroke();
      }
    };

    const coolantFrac = coolantC === undefined ? undefined : T.MathUtils.clamp((coolantC - 50) / 80, 0, 1);
    const fuelFrac = fuelLevel === undefined ? undefined : T.MathUtils.clamp(fuelLevel, 0, 1);
    drawWing(true, coolantFrac, coolantC !== undefined && coolantC >= 115);
    drawWing(false, fuelFrac, fuelFrac !== undefined && fuelFrac < .14);
  }

  /** Layout 1: RS Performance Hockey-Stick / Boomerang Angular Tachometer (faithful to rs7-2025-cockpit.jpg). */
  private drawRSPerformance(
    c: CanvasRenderingContext2D, t: InstrumentTelemetry, gearNumber: string,
    manual: boolean, shiftWarn: boolean, shiftColor: string, flashOn: boolean,
  ): void {
    const trip = t.trip?.tripA, p = t.icePerformance, scale = this.config.performanceScale;

    // Left telemetry card: 行驶数据 + thermal footer.
    drawText(c, '行驶数据', 238, 122, 21, WHITE, 'center', 600);
    strokePoly(c, [[140, 142], [336, 142]], '#58606a', 1);
    drawText(c, read(trip?.distanceKm, 1) + ' km', 238, 188, 29, WHITE, 'center', 600);
    drawText(c, read(trip?.averageFuelConsumptionLPer100km, 1) + ' L/100km', 238, 232, 19, SILVER, 'center', 500);
    drawText(c, '续航  ' + read(t.fuelRangeKm) + ' km', 238, 276, 18, MUTED, 'center', 500);
    const tempLine = t.transmissionTemperatureC != null
      ? `油温 ${Math.round(t.transmissionTemperatureC)} °C  ·  水温 ${read(t.coolantTemperatureC)} °C`
      : `冷却液  ${read(t.coolantTemperatureC)} °C`;
    drawText(c, tempLine, 238, 326, 15, MUTED, 'center', 500);
    drawText(c, t.chassisStatus ? `空悬 ${Math.round((t.chassisStatus.rideHeight - t.chassisStatus.nominalHeight) * 1000)} mm` : 'quattro · 8AT', 238, 358, 14, '#7d8792', 'center', 500);

    // Center: Iconic Audi RS Hockey-Stick / Boomerang Tachometer.
    // Exact geometry: steep diagonal rising from (392, 344) -> elbow (498, 158) -> horizontal bar to (788, 158).
    const outerPoly: readonly (readonly [number, number])[] = [
      [376, 340], [484, 154], [504, 138], [790, 138], [806, 154], [792, 178], [520, 178], [506, 190], [414, 352],
    ];
    const trackPt = (f: number): [number, number] => {
      const clamped = T.MathUtils.clamp(f, 0, 1), total = 480, d = clamped * total;
      return d < 194 ? [396 + 106 * (d / 194), 344 - 186 * (d / 194)] : [502 + (d - 194), 158];
    };

    // Soft ambient crimson glow behind the redline end of the boomerang.
    const redGlow = c.createRadialGradient(742, 158, 8, 742, 158, 88);
    redGlow.addColorStop(0, 'rgba(232,38,56,0.28)'); redGlow.addColorStop(1, 'rgba(232,38,56,0)');
    c.fillStyle = redGlow; c.fillRect(640, 82, 190, 140);

    // Recessed smoked track interior.
    c.save();
    c.beginPath(); outerPoly.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath();
    const trackBg = c.createLinearGradient(0, 138, 0, 352);
    trackBg.addColorStop(0, '#1c222a'); trackBg.addColorStop(.5, '#11161c'); trackBg.addColorStop(1, '#1a2028');
    c.fillStyle = trackBg; c.fill();
    c.clip();

    // Fine graduation ticks inside the track (every 250 rpm).
    for (let i = 1; i < 32; i++) {
      const f = i / 32, pt = trackPt(f), major = i % 4 === 0;
      const isDiag = f * 480 < 194;
      const nx = isDiag ? -.87 : 0, ny = isDiag ? -.49 : -1;
      const len = major ? 18 : 9;
      strokePoly(c, [[pt[0] - nx * len, pt[1] - ny * len], [pt[0] + nx * len, pt[1] + ny * len]],
        f >= 6.7 / 8 ? 'rgba(240,60,72,0.55)' : 'rgba(210,218,226,0.28)', major ? 1.8 : 1);
    }

    // Glowing filled RPM ribbon.
    const rpmFrac = T.MathUtils.clamp(this.rpm / 8000, 0, 1);
    if (rpmFrac > .005) {
      const activePts: [number, number][] = [trackPt(0)];
      if (rpmFrac * 480 > 194) activePts.push([502, 158]);
      activePts.push(trackPt(rpmFrac));
      const fillGrad = c.createLinearGradient(396, 344, 788, 158);
      if (shiftWarn && flashOn) {
        fillGrad.addColorStop(0, '#d8dde2'); fillGrad.addColorStop(.72, shiftColor); fillGrad.addColorStop(1, shiftColor);
      } else {
        fillGrad.addColorStop(0, '#d8d6cf'); fillGrad.addColorStop(.58, '#f5f3ed'); fillGrad.addColorStop(.86, '#ffffff'); fillGrad.addColorStop(1, '#ff4d5c');
      }
      strokePoly(c, activePts, fillGrad, 26);
      // Luminous leading tip marker.
      const tip = trackPt(rpmFrac);
      const isDiag = rpmFrac * 480 < 194;
      strokePoly(c, isDiag ? [[tip[0] - 12, tip[1] - 6], [tip[0] + 12, tip[1] + 6]] : [[tip[0], tip[1] - 18], [tip[0], tip[1] + 18]],
        shiftWarn ? shiftColor : RED, 5);
    }

    // Signature glowing Audi Sport crimson redline zone (6.7k .. 8k).
    const redStart = trackPt(6.7 / 8), redEnd = trackPt(1);
    const redGrad = c.createLinearGradient(redStart[0], 138, redEnd[0], 178);
    redGrad.addColorStop(0, '#d91f30'); redGrad.addColorStop(.5, '#f23042'); redGrad.addColorStop(1, '#a81422');
    strokePoly(c, [redStart, redEnd], redGrad, 28);
    c.restore();

    // Crisp platinum-silver outer bevel border of the boomerang.
    strokePoly(c, outerPoly, '#e2e5ea', 2.2, true);

    // Numerals 1..8 cleanly positioned outside the rising diagonal & above the horizontal arm.
    for (let i = 1; i <= 8; i++) {
      const pt = trackPt(i / 8);
      const isDiag = i <= 3;
      const nx = isDiag ? pt[0] - 28 : pt[0];
      const ny = isDiag ? pt[1] - 10 : pt[1] - 32;
      drawText(c, String(i), nx, ny, 22, i >= 7 ? RED : WHITE, 'center', 700);
    }
    drawText(c, 'READY', 392, 372, 11, GREEN, 'center', 700);
    drawText(c, '1/min × 1000', 462, 372, 11, MUTED, 'center', 500);

    // Digital speed + Gear + Lane icon tucked cleanly under the horizontal arm (exact rs7-2025-cockpit.jpg placement).
    rsNumber(c, read(Math.abs(t.speedKmh)), 624, 242, 62, WHITE);
    drawText(c, 'km/h', 624, 284, 15, MUTED, 'center', 500);
    rsNumber(c, gearNumber, 624, 336, 44, WHITE);
    drawText(c, manual ? 'MANUAL' : 'AUTO', 624, 372, 12, manual ? RED : MUTED, 'center', 700);
    this.drawLaneAssistGlyph(c, 728, 338, t);

    // Right: Power & Torque circular rings + BOOST bar.
    this.drawPerformanceRight(c, p, scale, shiftWarn, shiftColor);
  }

  /** Layout 2: RS Runway Twin Perspective Converging Tachometer (faithful to audi-interior.jpg). */
  private drawRSRunway(
    c: CanvasRenderingContext2D, t: InstrumentTelemetry, gearNumber: string,
    manual: boolean, shiftWarn: boolean, shiftColor: string, flashOn: boolean,
  ): void {
    const p = t.icePerformance, scale = this.config.performanceScale;

    // Left: Compact Audi RS G-Force Meter + Trip readout.
    this.drawGMeter(c, 232, 198, 56, t);
    drawText(c, `${read(t.trip?.tripA?.distanceKm, 1)} km`, 232, 294, 23, WHITE, 'center', 600);
    drawText(c, `${read(t.trip?.tripA?.averageFuelConsumptionLPer100km, 1)} L/100km`, 232, 330, 17, SILVER, 'center', 500);
    drawText(c, `冷却液 ${read(t.coolantTemperatureC)} °C`, 232, 362, 14, MUTED, 'center', 500);

    // Center: Iconic RS Runway twin converging perspective lanes (1 at top/far -> 8 at bottom/foreground!).
    const cx = 594, yTop = 104, yBot = 368;
    const rpmFrac = T.MathUtils.clamp(this.rpm / 8000, 0, 1);

    // Helper mapping normalized progress u in [0=1k/far, 1=8k/near] with perspective foreshortening.
    const yAt = (u: number) => yTop + (yBot - yTop) * Math.pow(u, 1.32);
    const innerHalf = (u: number) => 62 + 54 * Math.pow(u, 1.25);
    const laneW = (u: number) => 30 + 34 * Math.pow(u, 1.25);

    for (const side of [-1, 1]) {
      const quad = (u0: number, u1: number): [number, number][] => {
        const y0 = yAt(u0), y1 = yAt(u1);
        const ix0 = cx + side * innerHalf(u0), ox0 = cx + side * (innerHalf(u0) + laneW(u0));
        const ix1 = cx + side * innerHalf(u1), ox1 = cx + side * (innerHalf(u1) + laneW(u1));
        return [[ix0, y0], [ox0, y0], [ox1, y1], [ix1, y1]];
      };

      // Dark smoked perspective rail backdrop.
      const fullQ = quad(0, 1);
      c.fillStyle = '#11161d';
      c.beginPath(); fullQ.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.fill();

      // Perspective segmented RPM bars (28 segments from 1k top to 8k bottom foreground).
      const segs = 28;
      for (let s = 0; s < segs; s++) {
        const u0 = s / segs, u1 = (s + .76) / segs;
        const rpmHere = (s + .5) / segs;
        const isRed = rpmHere >= 6.7 / 8;
        const active = rpmHere <= rpmFrac;
        const q = quad(u0, u1);
        if (active) {
          c.fillStyle = isRed ? RED : (shiftWarn && flashOn && rpmHere > .72 ? shiftColor : '#f0ede6');
        } else {
          c.fillStyle = isRed ? 'rgba(210,30,44,0.42)' : 'rgba(130,145,160,0.12)';
        }
        c.beginPath(); q.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.fill();
      }

      // Crisp metallic runway border & redline foreground rim.
      strokePoly(c, fullQ, '#d6dce2', 1.8, true);
      const redQ = quad(6.7 / 8, 1);
      strokePoly(c, redQ, RED, 2.2, true);

      // Perspective numerals 1..8 along the runway lanes (scaling larger toward foreground!).
      for (let i = 1; i <= 8; i++) {
        const u = (i - .5) / 8, y = yAt(u);
        const x = cx + side * (innerHalf(u) + laneW(u) * .5);
        const fontSize = Math.round(13 + u * 13);
        const lit = i / 8 <= rpmFrac + .04;
        drawText(c, String(i), x, y, fontSize, i >= 7 ? RED : (lit ? '#101418' : '#c6cdd5'), 'center', 700);
      }
    }

    // Center column between the twin runway rails (matching audi-interior.jpg!).
    drawText(c, '1/min × 1000', cx, 106, 12, MUTED, 'center', 500);
    this.drawLaneAssistGlyph(c, cx, 146, t);
    rsNumber(c, gearNumber, cx, 224, 52, WHITE);
    drawText(c, manual ? 'MANUAL' : 'AUTO', cx, 266, 13, manual ? RED : MUTED, 'center', 700);
    rsNumber(c, read(Math.abs(t.speedKmh)), cx, 326, 56, WHITE);
    drawText(c, 'km/h', cx, 368, 15, MUTED, 'center', 500);

    // Right: Power & Torque rings + BOOST bar.
    this.drawPerformanceRight(c, p, scale, shiftWarn, shiftColor);
  }

  /** Layout 0: Classic RS Sport Twin-Dial Virtual Cockpit upgraded with brushed bezels, needle trails & G-meter. */
  private drawRSSport(
    c: CanvasRenderingContext2D, t: InstrumentTelemetry, modeLabel: string,
    isRSMode: boolean, gearNumber: string, manual: boolean,
  ): void {
    const trip = t.trip?.tripA;
    const drawDial = (x: number, value: number, max: number, majorStep: number, unit: string, isTach: boolean) => {
      const r = 152, cy = 236, start = Math.PI * .76, sweep = Math.PI * 1.48;
      // Deep radial slate face.
      const face = c.createRadialGradient(x, cy, 48, x, cy, r + 16);
      face.addColorStop(0, '#05080d'); face.addColorStop(.70, '#0d1520'); face.addColorStop(.92, '#1b2633'); face.addColorStop(1, '#313c48');
      c.fillStyle = face; c.beginPath(); c.arc(x, cy, r + 14, 0, Math.PI * 2); c.fill();
      // Multi-ring brushed metallic outer bezel.
      c.strokeStyle = '#9aa6b4'; c.lineWidth = 2.2; c.beginPath(); c.arc(x, cy, r + 13, 0, Math.PI * 2); c.stroke();
      c.strokeStyle = '#2b3644'; c.lineWidth = 1.2; c.beginPath(); c.arc(x, cy, r + 4, start, start + sweep); c.stroke();

      // Swept luminous trail behind needle.
      const frac = T.MathUtils.clamp(value / max, 0, 1);
      const needleAngle = start + sweep * frac;
      if (frac > .01) {
        const trailStart = Math.max(start, needleAngle - .32);
        const trail = c.createRadialGradient(x, cy, 34, x, cy, r);
        trail.addColorStop(0, 'rgba(232,38,56,0.02)'); trail.addColorStop(1, 'rgba(232,38,56,0.28)');
        c.fillStyle = trail; c.beginPath(); c.moveTo(x, cy); c.arc(x, cy, r - 2, trailStart, needleAngle); c.closePath(); c.fill();
      }

      // Redline arc on tachometer (6.7k .. 8k).
      if (isTach) {
        c.strokeStyle = RED; c.lineWidth = 7;
        c.beginPath(); c.arc(x, cy, r - 4, start + sweep * (6.7 / 8), start + sweep); c.stroke();
      }

      // Precision graduation ticks & numerals.
      const totalTicks = (max / majorStep) * 5;
      for (let i = 0; i <= totalTicks; i++) {
        const f = i / totalTicks, a = start + sweep * f, major = i % 5 === 0;
        const isRed = isTach && f >= 6.7 / 8;
        const tickCol = isRed ? RED : major ? WHITE : '#7c8896';
        strokePoly(c, [
          [x + Math.cos(a) * r, cy + Math.sin(a) * r],
          [x + Math.cos(a) * (major ? r - 17 : r - 8), cy + Math.sin(a) * (major ? r - 17 : r - 8)],
        ], tickCol, major ? 2.4 : 1.1);
        if (major) {
          drawText(c, String(Math.round(i / 5 * majorStep)), x + Math.cos(a) * (r - 36), cy + Math.sin(a) * (r - 36), 21, isRed ? RED : WHITE, 'center', 600);
        }
      }

      // Sculpted luminous Audi RS needle + metallic hub cap.
      const cos = Math.cos(needleAngle), sin = Math.sin(needleAngle);
      c.fillStyle = RED;
      c.beginPath();
      c.moveTo(x - cos * 18 - sin * 4, cy - sin * 18 + cos * 4);
      c.lineTo(x + cos * (r - 14) - sin * 1.4, cy + sin * (r - 14) + cos * 1.4);
      c.lineTo(x + cos * (r - 14) + sin * 1.4, cy + sin * (r - 14) - cos * 1.4);
      c.lineTo(x - cos * 18 + sin * 4, cy - sin * 18 - cos * 4);
      c.closePath(); c.fill();
      const cap = c.createRadialGradient(x, cy, 2, x, cy, 18);
      cap.addColorStop(0, '#5a6470'); cap.addColorStop(.55, '#1d252f'); cap.addColorStop(1, '#0b1016');
      c.fillStyle = cap; c.beginPath(); c.arc(x, cy, 17, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#8b96a3'; c.lineWidth = 1.4; c.stroke();

      // Digital inner readout.
      rsNumber(c, isTach ? gearNumber : read(Math.abs(t.speedKmh)), x, cy + 50, isTach ? 38 : 42, WHITE);
      drawText(c, isTach && manual ? 'MANUAL' : unit, x, cy + 88, 14, isTach && manual ? RED : MUTED, 'center', 600);
    };

    drawDial(336, this.rpm / 1000, 8, 1, '1/min × 1000', true);
    drawDial(944, Math.abs(t.speedKmh), 320, 40, 'km/h', false);

    // Center telemetry column between twin dials.
    if (isRSMode) drawRhombus(c, 594, 114, 16, 13);
    drawText(c, isRSMode ? modeLabel : '行驶数据', isRSMode ? 650 : 640, 114, 21, WHITE, 'center', 600);
    strokePoly(c, [[556, 134], [724, 134]], '#444c56', 1);
    drawText(c, `${read(trip?.distanceKm, 1)} km`, 640, 168, 25, WHITE, 'center', 600);
    drawText(c, `${read(trip?.averageFuelConsumptionLPer100km, 1)} L/100km`, 640, 200, 17, SILVER, 'center', 500);
    this.drawGMeter(c, 640, 294, 52, t);
  }

  /** Shared Power/Torque twin rings & graduated BOOST bar (matches rs7-2025-cockpit.jpg & audi-interior.jpg). */
  private drawPerformanceRight(
    c: CanvasRenderingContext2D, p: InstrumentTelemetry['icePerformance'],
    scale: InstrumentClusterConfig['performanceScale'], shiftWarn: boolean, shiftColor: string,
  ): void {
    const ring = (x: number, title: string, value: number | undefined) => {
      const cy = 248, r = 55;
      drawText(c, title, x, 164, 18, SILVER, 'center', 500);
      // Dark metallic recessed dial face.
      const g = c.createRadialGradient(x, cy, 12, x, cy, r);
      g.addColorStop(0, '#070a0f'); g.addColorStop(.82, '#111821'); g.addColorStop(1, '#1d2631');
      c.fillStyle = g; c.beginPath(); c.arc(x, cy, r, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#4e5864'; c.lineWidth = 2.6; c.beginPath(); c.arc(x, cy, r, 0, Math.PI * 2); c.stroke();
      c.strokeStyle = '#252e38'; c.lineWidth = 1; c.beginPath(); c.arc(x, cy, r - 9, 0, Math.PI * 2); c.stroke();

      if (value !== undefined) {
        const clamped = T.MathUtils.clamp(value, 0, 1);
        c.strokeStyle = clamped > .88 ? RED : (shiftWarn ? shiftColor : '#f2efe9');
        c.lineWidth = 4.5;
        c.beginPath(); c.arc(x, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamped); c.stroke();
      }
      // Small '%' ABOVE the chamfered number (exact factory RS Virtual Cockpit layout!).
      drawText(c, '%', x, cy - 26, 13, MUTED, 'center', 600);
      if (value === undefined) drawText(c, '—', x, cy + 8, 32, WHITE, 'center', 600);
      else rsNumber(c, String(Math.round(T.MathUtils.clamp(value, 0, 1) * 100)), x, cy + 8, 34, WHITE);
    };

    ring(916, 'Power', p && scale ? Math.max(0, p.shaftPowerW) / (scale.powerKW * 1000) : undefined);
    ring(1078, 'Torque', p && scale ? Math.max(0, p.netTorqueNm) / scale.torqueNm : undefined);

    // Graduated BOOST horizontal bar underneath both rings.
    const bx0 = 852, bx1 = 1142, by = 348, bw = bx1 - bx0;
    c.fillStyle = '#1b222c'; c.fillRect(bx0, by - 4, bw, 8);
    if (p && scale) {
      const frac = T.MathUtils.clamp(p.boostPressureBar / scale.boostBar, 0, 1);
      const bg = c.createLinearGradient(bx0, by, bx1, by);
      bg.addColorStop(0, '#9db4c8'); bg.addColorStop(.78, '#eef3f8'); bg.addColorStop(1, RED);
      c.fillStyle = bg; c.fillRect(bx0, by - 4, bw * frac, 8);
    }
    for (let i = 0; i <= 8; i++) {
      const tx = bx0 + bw * (i / 8);
      strokePoly(c, [[tx, by - 7], [tx, by + 7]], '#5c6672', i % 4 === 0 ? 1.6 : 1);
    }
    drawText(c, 'MIN', bx0, by + 20, 11, MUTED, 'left', 600);
    drawText(c, 'BOOST', (bx0 + bx1) / 2, by + 20, 14, SILVER, 'center', 600);
    drawText(c, 'MAX', bx1, by + 20, 11, MUTED, 'right', 600);
  }

  private drawGMeter(c: CanvasRenderingContext2D, cx: number, cy: number, r: number, t: InstrumentTelemetry): void {
    const a = t.measuredAcceleration;
    const gx = a ? T.MathUtils.clamp(a.lateralMps2 / 9.81, -1.2, 1.2) : 0;
    const gy = a ? T.MathUtils.clamp(a.longitudinalMps2 / 9.81, -1.2, 1.2) : 0;
    c.fillStyle = '#0b1016'; c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#475362'; c.lineWidth = 1.6; c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = '#283340'; c.lineWidth = 1; c.beginPath(); c.arc(cx, cy, r * .5, 0, Math.PI * 2); c.stroke();
    strokePoly(c, [[cx - r, cy], [cx + r, cy]], '#26313d', 1);
    strokePoly(c, [[cx, cy - r], [cx, cy + r]], '#26313d', 1);
    if (a) {
      const dx = cx + T.MathUtils.clamp(gx, -1, 1) * (r - 6), dy = cy + T.MathUtils.clamp(gy, -1, 1) * (r - 6);
      strokePoly(c, [[cx, cy], [dx, dy]], 'rgba(232,38,56,0.65)', 2);
      c.fillStyle = RED; c.beginPath(); c.arc(dx, dy, 5, 0, Math.PI * 2); c.fill();
      c.fillStyle = WHITE; c.beginPath(); c.arc(dx, dy, 2.2, 0, Math.PI * 2); c.fill();
    }
    const gMag = a ? Math.hypot(gx, gy).toFixed(2) + ' G' : 'G-Meter';
    drawText(c, gMag, cx, cy + r + 15, 13, MUTED, 'center', 600);
  }

  private drawLaneAssistGlyph(c: CanvasRenderingContext2D, x: number, y: number, t: InstrumentTelemetry): void {
    const assist = t.drivingScene?.lateralAssist ?? t.sharedVehicle?.lateralAssist;
    const leftCol = lateralBoundaryColor(assist, 0, '#525c68');
    const rightCol = lateralBoundaryColor(assist, 1, '#525c68');
    strokePoly(c, [[x - 22, y + 14], [x - 13, y - 14]], leftCol, 2.2);
    strokePoly(c, [[x + 22, y + 14], [x + 13, y - 14]], rightCol, 2.2);
    c.strokeStyle = assist?.lccActive || assist?.lkaActive ? WHITE : '#6f7984'; c.lineWidth = 1.6;
    c.beginPath(); c.roundRect(x - 7, y - 6, 14, 18, 3); c.stroke();
  }

  /** Motorsport-derived segmented green -> yellow -> flashing red RS shift light strip. */
  private drawShiftLights(c: CanvasRenderingContext2D, flashOn: boolean): void {
    const redline = this.config.redlineRPM;
    const progress = T.MathUtils.clamp((this.rpm - (redline - 1100)) / 1050, 0, 1);
    const total = 12, litCount = Math.ceil(progress * total);
    const startX = 460, segW = 24, gap = 6;
    for (let i = 0; i < total; i++) {
      if (i >= litCount) break;
      if (progress > .88 && !flashOn) continue;
      const col = i < 4 ? GREEN : i < 8 ? AMBER : RED;
      c.fillStyle = col;
      c.fillRect(startX + i * (segW + gap), 74, segW, 9);
    }
  }

  private drawTelltales(c: CanvasRenderingContext2D, t: InstrumentTelemetry): void {
    const lamps = t.indicators;
    const items: Array<[boolean | undefined, string, string]> = [
      [lamps?.leftTurn, '◀', GREEN], [lamps?.rightTurn, '▶', GREEN],
      [lamps?.parkingBrake, 'Ⓟ', RED], [lamps?.autoHold, 'HOLD', GREEN],
      [lamps?.absWarning, 'ABS', AMBER], [lamps?.escActive || lamps?.tcsActive, 'ESC', AMBER],
      [lamps?.escOff || lamps?.tcsOff, 'ESC OFF', AMBER], [lamps?.engineWarning, 'ENGINE', AMBER],
      [lamps?.batteryWarning, 'BATTERY', RED], [t.tpmsState?.warning, 'TPMS', AMBER],
      [lamps?.highBeam, 'HIGH', '#5aa6ff'], [lamps?.headlights && !lamps.highBeam, 'LOW', GREEN],
      [lamps?.cruise, 'CRUISE', GREEN],
    ];
    let tx = 132;
    for (const [active, label, color] of items) {
      if (!active) continue;
      drawText(c, label, tx, 392, 13, color, 'left', 700);
      tx += Math.max(36, label.length * 10 + 18);
    }
  }
}
