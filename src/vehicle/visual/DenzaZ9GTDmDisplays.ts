import * as T from 'three';
import type { InstrumentTelemetry } from './InstrumentCluster';
import type { VehicleDriveMode } from '../config';
import { activeNavigation, drawNavigationBanner } from '../../ui/NavigationDisplay';
import {
  drawSurroundAngleDock,
  drawSurroundCameraViewportFrame,
  drawSurroundRadarWidget,
  hitSurroundAngleDock,
  surroundNearestColor,
  surroundNearestLabel,
  surroundSideClearanceText,
  surroundTriggerLabel,
  type SurroundDisplayPalette,
} from './SurroundViewDisplayHelper';
import type { SurroundViewCameraAngle, SurroundViewState } from '../control/SurroundViewController';
import type { LocalProximityState } from '../control/LocalVehicleProximity';

export type DenzaCenterPage = 'e3' | 'navigation' | 'surround';

interface ClusterTheme {
  readonly label: string;
  readonly subLabel: string;
  readonly primary: string;
  readonly secondary: string;
  readonly glowRgba: string;
  readonly horizonRgba: string;
  readonly bgBottom: string;
}

function getClusterTheme(mode: VehicleDriveMode | undefined): ClusterTheme {
  switch (mode) {
    case 'SPORT':
      return {
        label: '运动', subLabel: 'SPORT',
        primary: '#ff333b', secondary: '#ff9036',
        glowRgba: 'rgba(255, 48, 56, 0.28)', horizonRgba: 'rgba(255, 74, 52, 0.36)',
        bgBottom: '#1a060a',
      };
    case 'ECO':
      return {
        label: '经济', subLabel: 'ECO',
        primary: '#1fd69c', secondary: '#7bf5cf',
        glowRgba: 'rgba(31, 214, 156, 0.24)', horizonRgba: 'rgba(38, 224, 166, 0.30)',
        bgBottom: '#051612',
      };
    case 'SNOW':
      return {
        label: '雪地', subLabel: 'SNOW',
        primary: '#6cd6ff', secondary: '#d8f4ff',
        glowRgba: 'rgba(108, 214, 255, 0.26)', horizonRgba: 'rgba(130, 222, 255, 0.32)',
        bgBottom: '#071522',
      };
    default:
      return {
        label: '舒适', subLabel: 'COMFORT',
        primary: '#3eb8ff', secondary: '#a8e0ff',
        glowRgba: 'rgba(62, 184, 255, 0.24)', horizonRgba: 'rgba(72, 178, 255, 0.30)',
        bgBottom: '#07101c',
      };
  }
}

interface CenterPalette {
  readonly dark: boolean;
  readonly bg: string;
  readonly card: string;
  readonly cardElevated: string;
  readonly border: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly textMuted: string;
  readonly accent: string;
  readonly electric: string;
  readonly hybrid: string;
  readonly sport: string;
  readonly barTrack: string;
}

const CENTER_DARK: CenterPalette = {
  dark: true,
  bg: '#080b10',
  card: 'rgba(18, 24, 34, 0.92)',
  cardElevated: 'rgba(28, 36, 50, 0.94)',
  border: 'rgba(255, 255, 255, 0.10)',
  textPrimary: '#f4f7fb',
  textSecondary: '#9ca9b8',
  textMuted: '#637080',
  accent: '#44b6ff',
  electric: '#20cf98',
  hybrid: '#f59a2e',
  sport: '#ff3b42',
  barTrack: '#1f2836',
};

function rrect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function drawTxt(
  ctx: CanvasRenderingContext2D,
  s: string, x: number, y: number, size: number, color: string,
  weight = '500', align: CanvasTextAlign = 'left',
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px "Segoe UI", "Microsoft YaHei", sans-serif`;
  ctx.textAlign = align;
  ctx.fillText(s, x, y);
  ctx.restore();
}

function drawIsoLamp(
  ctx: CanvasRenderingContext2D,
  kind: 'position' | 'lowBeam' | 'highBeam' | 'rearFog',
  cx: number, cy: number,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  if (kind === 'position') {
    ctx.strokeStyle = '#30e580';
    ctx.beginPath(); ctx.arc(-4, 0, 6, Math.PI * 0.5, Math.PI * 1.5); ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.arc(4, 0, 6, -Math.PI * 0.5, Math.PI * 0.5); ctx.closePath(); ctx.stroke();
  } else if (kind === 'lowBeam') {
    ctx.strokeStyle = '#30e580';
    ctx.beginPath(); ctx.moveTo(2, -8); ctx.quadraticCurveTo(13, -7, 13, 0); ctx.quadraticCurveTo(13, 7, 2, 8); ctx.closePath(); ctx.stroke();
    for (const dy of [-5.5, -1.8, 1.8, 5.5]) { ctx.beginPath(); ctx.moveTo(-2, dy); ctx.lineTo(-12, dy + 3.2); ctx.stroke(); }
  } else if (kind === 'highBeam') {
    ctx.strokeStyle = '#409eff';
    ctx.beginPath(); ctx.moveTo(2, -8); ctx.quadraticCurveTo(13, -7, 13, 0); ctx.quadraticCurveTo(13, 7, 2, 8); ctx.closePath(); ctx.stroke();
    for (const dy of [-5.5, -1.8, 1.8, 5.5]) { ctx.beginPath(); ctx.moveTo(-2, dy); ctx.lineTo(-13, dy); ctx.stroke(); }
  } else {
    ctx.strokeStyle = '#f8ac2c';
    ctx.beginPath(); ctx.moveTo(-2, -8); ctx.quadraticCurveTo(-13, -7, -13, 0); ctx.quadraticCurveTo(-13, 7, -2, 8); ctx.closePath(); ctx.stroke();
    for (const dy of [-4.5, 0, 4.5]) { ctx.beginPath(); ctx.moveTo(2, dy); ctx.lineTo(13, dy); ctx.stroke(); }
  }
  ctx.restore();
}

/**
 * Custom 2026 Denza Z9GT Display Engine:
 * - center=false -> 13.2" 2.5K Recessed Optical Full-LCD Instrument Cluster (1536 x 512)
 *   Featuring sweeping luminous GT wing arcs, immersive 3D SR road & Fjord-Green Z9GT render,
 *   floating geometric speedometer with optical bloom, and mode-reactive theme light.
 * - center=true  -> 17.3" Floating DiLink 5.0 Touchscreen (1280 x 768)
 *   Featuring e³ tri-motor live flow, heading-up live road-network navigation map, and 360° view.
 */
export class DenzaZ9GTDisplay extends T.Group {
  public readonly screen: T.Mesh;
  public readonly screenWidth: number;
  public readonly screenHeight: number;
  public readonly cameraViewport = { x: 0.025, y: 0.115, width: 0.56, height: 0.68 };

  private readonly canvas: HTMLCanvasElement | null;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly texture: T.CanvasTexture | null;
  private readonly mat: T.MeshStandardMaterial;
  private page: DenzaCenterPage = 'e3';
  private userPage: DenzaCenterPage = 'e3';
  private lastSurroundActive = false;
  private roadScroll = 0;
  private animPhase = 0;
  private smoothSpeed = 0;
  private smoothPower = 0;
  private smoothRpm = 0;
  private elapsed = 0;

  public constructor(private readonly center = false) {
    super();
    this.name = center ? 'Denza Z9GT 17.3in DiLink 5.0 display' : 'Denza Z9GT 13.2in 2.5K optical cluster';
    this.screenWidth = center ? 0.372 : 0.312;
    this.screenHeight = center ? 0.222 : 0.106;

    const bezelMat = new T.MeshStandardMaterial({ color: 0x070a0f, roughness: 0.16, metalness: 0.24 });
    const trimMat = new T.MeshStandardMaterial({ color: 0x9aa4ae, roughness: 0.22, metalness: 0.86 });

    if (center) {
      // Ultra-slim floating tablet aluminum chassis + chamfered obsidian bezel
      const bezel = new T.Mesh(new T.BoxGeometry(this.screenWidth + 0.012, this.screenHeight + 0.012, 0.011), bezelMat);
      bezel.position.z = -0.0065;
      const frame = new T.Mesh(new T.BoxGeometry(this.screenWidth + 0.016, this.screenHeight + 0.016, 0.006), trimMat);
      frame.position.z = -0.0095;
      this.add(bezel, frame);
    } else {
      // Flush recessed obsidian glass bezel with subtle brushed upper/lower trim lines
      const recess = new T.Mesh(new T.BoxGeometry(this.screenWidth + 0.016, this.screenHeight + 0.014, 0.010), bezelMat);
      recess.position.z = -0.006;
      const topLine = new T.Mesh(new T.BoxGeometry(this.screenWidth + 0.018, 0.003, 0.006), trimMat);
      topLine.position.set(0, this.screenHeight * 0.5 + 0.007, -0.002);
      this.add(recess, topLine);
    }

    if (typeof document !== 'undefined') {
      this.canvas = document.createElement('canvas');
      this.canvas.width = center ? 1280 : 1536;
      this.canvas.height = center ? 768 : 512;
      this.ctx = this.canvas.getContext('2d');
      this.texture = new T.CanvasTexture(this.canvas);
      this.texture.colorSpace = T.SRGBColorSpace;
      this.texture.anisotropy = 4;
    } else {
      this.canvas = null; this.ctx = null; this.texture = null;
    }

    // Anti-glare OLED optical glass: zero sun/room diffuse blowout, pure crisp emissive rendering!
    this.mat = new T.MeshStandardMaterial({
      color: 0x05070b,
      emissive: 0xffffff,
      emissiveMap: this.texture ?? undefined,
      emissiveIntensity: 0.94,
      roughness: 0.24,
      metalness: 0.04,
      envMapIntensity: 0.14,
      toneMapped: false,
    });
    this.screen = new T.Mesh(new T.PlaneGeometry(this.screenWidth, this.screenHeight), this.mat);
    this.screen.name = center ? 'Denza center screen plane' : 'Denza cluster screen plane';
    this.add(this.screen);
  }

  public get isParkingView(): boolean {
    return this.center && this.page === 'surround';
  }

  public cyclePage(): void {
    if (!this.center) return;
    const order: readonly DenzaCenterPage[] = ['e3', 'navigation', 'surround'];
    this.page = order[(order.indexOf(this.page) + 1) % order.length] ?? 'e3';
    this.userPage = this.page;
  }

  public click(uv: T.Vector2): boolean | { consumed: true; setAngle?: SurroundViewCameraAngle; driveMode?: VehicleDriveMode } {
    if (!this.center) return false;
    const x = uv.x * 1280;
    const y = (1 - uv.y) * 768;

    // Bottom DiLink Dock (y: 678..756)
    if (y >= 674 && y <= 760) {
      if (x >= 320 && x < 540) { this.page = this.userPage = 'e3'; return true; }
      if (x >= 540 && x < 760) { this.page = this.userPage = 'navigation'; return true; }
      if (x >= 760 && x < 980) { this.page = this.userPage = 'surround'; return true; }
    }

    // Surround view angle pills
    if (this.page === 'surround') {
      const hitAngle = hitSurroundAngleDock(x, y, 30, 594, 720, 56);
      if (hitAngle) return { consumed: true, setAngle: hitAngle };
    }

    // e³ page clickable drive mode pills (x: 800..1234, y: 540..612)
    if (this.page === 'e3' && y >= 534 && y <= 618 && x >= 796 && x <= 1238) {
      const modes: readonly VehicleDriveMode[] = ['ECO', 'NORMAL', 'SPORT', 'SNOW'];
      const idx = Math.floor(((x - 796) / 442) * modes.length);
      const selected = modes[Math.max(0, Math.min(modes.length - 1, idx))];
      if (selected) return { consumed: true, driveMode: selected };
    }

    return false;
  }

  public update(t: InstrumentTelemetry, dt: number): void {
    if (!this.ctx || !this.canvas || !this.texture) return;
    const safeDt = Math.min(0.1, Math.max(0, dt));
    const speedMps = Math.max(0, t.speedKmh) / 3.6;
    this.roadScroll = (this.roadScroll + speedMps * safeDt * 0.14) % 1;
    this.animPhase = (this.animPhase + safeDt * 1.6) % 1;
    this.elapsed += safeDt;

    // Smooth optical needles/sweeps without jitter
    const alpha = 1 - Math.exp(-14 * safeDt);
    this.smoothSpeed += (Math.max(0, t.speedKmh) - this.smoothSpeed) * alpha;
    const ev = t.ev, ehs = t.ehs;
    const rawKw = (ev ? (ev.drivePowerKw > 0.2 ? ev.drivePowerKw : -ev.regenPowerKw) : 0)
      + ((ehs?.enginePowerW ?? 0) / 1000) * (ehs?.state === 'PARALLEL' || ehs?.state === 'DIRECT' ? 1 : 0);
    this.smoothPower += (rawKw - this.smoothPower) * alpha;
    this.smoothRpm += ((t.rpm ?? 0) - this.smoothRpm) * alpha;

    const on = t.ignitionOn !== false;
    const daylight = T.MathUtils.clamp(t.ambientDaylight ?? 1, 0, 1);
    // Crisp luminous optical balance: punchy in daylight, rich glare-free glow at night
    this.mat.emissiveIntensity = on
      ? (this.center ? T.MathUtils.lerp(0.72, 0.94, daylight) : T.MathUtils.lerp(0.84, 1.04, daylight))
      : 0.015;

    if (this.center) {
      const sv = t.sharedVehicle?.surroundView;
      const svActive = Boolean(sv?.active);
      if (svActive && !this.lastSurroundActive) this.page = 'surround';
      else if (!svActive && this.lastSurroundActive && this.page === 'surround') this.page = this.userPage;
      this.lastSurroundActive = svActive;
    }

    if (this.elapsed < 1 / 28) return;
    this.elapsed = 0;

    if (!on) {
      this.ctx.fillStyle = '#040609';
      this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      drawTxt(this.ctx, 'DENZA  Z9GT', this.canvas.width * 0.5, this.canvas.height * 0.52,
        this.center ? 34 : 30, '#1e2733', '600', 'center');
      this.texture.needsUpdate = true;
      return;
    }

    if (this.center) {
      // Flagship 2026 Z9GT obsidian DiLink 5.0 theme stays crisp & glare-free day and night
      this.drawCenter(this.ctx, t, CENTER_DARK);
    } else {
      this.drawOpticalCluster(this.ctx, t);
    }
    this.texture.needsUpdate = true;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 1. CUSTOM 2026 DENZA Z9GT 13.2" 2.5K OPTICAL CLUSTER (1536 x 512)
  //    Pure frameless glass depth, twin sweeping luminous GT wing arcs,
  //    immersive 3D SR highway & Fjord-Green Z9GT silhouette, optical bloom.
  // ═══════════════════════════════════════════════════════════════════════════
  private drawOpticalCluster(ctx: CanvasRenderingContext2D, t: InstrumentTelemetry): void {
    const W = 1536, H = 512;
    const th = getClusterTheme(t.driveMode);
    const ehs = t.ehs;
    const ev = t.ev;
    const ind = t.indicators ?? {};

    // 1. Deep optical obsidian canvas + subtle vertical atmospheric depth
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#04060a');
    bg.addColorStop(0.55, '#070b12');
    bg.addColorStop(1, th.bgBottom);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Volumetric center horizon aura (gives real OLED optical depth!)
    const aura = ctx.createRadialGradient(W * 0.5, 250, 20, W * 0.5, 270, 520);
    aura.addColorStop(0, th.horizonRgba);
    aura.addColorStop(0.5, th.glowRgba);
    aura.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, W, H);

    // 2. IMMERSIVE CENTER 3D SR (SURROUNDING REALITY) ROAD & EGO Z9GT STAGE
    this.drawClusterSRStage(ctx, W, H, t, th);

    // 3. LEFT LUMINOUS CONCAVE GT WING ARC (POWER / REGEN SWEEP)
    this.drawLeftPowerWing(ctx, W, H, t, th);

    // 4. RIGHT LUMINOUS CONCAVE GT WING ARC (2.0T RPM / e³ TRI-MOTOR & TPMS)
    this.drawRightTelemetryWing(ctx, W, H, t, th);

    // 5. TOP FLOATING SPEEDOMETER + PRND + MODE + ISO TELLTALES
    const speedInt = Math.round(this.smoothSpeed);
    ctx.save();
    ctx.shadowColor = th.primary;
    ctx.shadowBlur = 24;
    drawTxt(ctx, String(speedInt), W * 0.5, 162, 108, '#ffffff', '700', 'center');
    ctx.restore();
    drawTxt(ctx, 'km/h', W * 0.5, 192, 20, '#9eb0c4', '600', 'center');

    // Sleek luminous PRND gear selector strip under speed
    const gearStr = String(t.gear ?? 'P');
    const activeGear = gearStr === 'R' ? 'R' : gearStr === 'N' ? 'N' : gearStr === 'P' ? 'P' : 'D';
    const gears = ['P', 'R', 'N', 'D'] as const;
    gears.forEach((g, idx) => {
      const gx = W * 0.5 - 75 + idx * 50;
      const isAct = g === activeGear;
      if (isAct) {
        rrect(ctx, gx - 18, 206, 36, 28, 8);
        ctx.fillStyle = `${th.primary}38`; ctx.fill();
        ctx.strokeStyle = th.primary; ctx.lineWidth = 1.6; ctx.stroke();
      }
      drawTxt(ctx, g, gx, 227, isAct ? 22 : 17, isAct ? '#ffffff' : '#536274', isAct ? '800' : '600', 'center');
    });

    // Top optical hairline + telltale bar
    const topLine = ctx.createLinearGradient(220, 0, W - 220, 0);
    topLine.addColorStop(0, 'rgba(255,255,255,0)');
    topLine.addColorStop(0.5, th.primary);
    topLine.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = topLine;
    ctx.fillRect(220, 4, W - 440, 2.5);

    // Left top telltales: READY + lighting icons
    drawTxt(ctx, 'READY', 46, 40, 19, t.driveAvailable !== false ? '#28e68f' : '#5e6b7a', '700', 'left');
    let lx = 152;
    if (ind.positionLights) { drawIsoLamp(ctx, 'position', lx, 33); lx += 38; }
    if (ind.headlights) { drawIsoLamp(ctx, 'lowBeam', lx, 33); lx += 38; }
    if (ind.highBeam) { drawIsoLamp(ctx, 'highBeam', lx, 33); lx += 38; }
    if (ind.rearFogLights) { drawIsoLamp(ctx, 'rearFog', lx, 33); }

    // Turn signal luminous chevrons
    if (ind.leftTurn) {
      ctx.save(); ctx.shadowColor = '#28f084'; ctx.shadowBlur = 14;
      drawTxt(ctx, '◀', 430, 42, 30, '#2bf288', '700', 'center');
      ctx.restore();
    }
    if (ind.rightTurn) {
      ctx.save(); ctx.shadowColor = '#28f084'; ctx.shadowBlur = 14;
      drawTxt(ctx, '▶', W - 430, 42, 30, '#2bf288', '700', 'center');
      ctx.restore();
    }

    // Center-top mode & ADAS badge
    drawTxt(ctx, `${th.label} · ${th.subLabel}`, W * 0.5, 40, 18, th.secondary, '700', 'center');
    if (t.sharedVehicle?.navigation.speedLimit) {
      const lim = Math.round(t.sharedVehicle.navigation.speedLimit * 3.6);
      ctx.save();
      ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#e53935'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(W * 0.5 + 150, 34, 19, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      drawTxt(ctx, String(lim), W * 0.5 + 150, 41, 18, '#11161d', '800', 'center');
      ctx.restore();
    }

    // Right top status: Auto Hold, EPB, ESC, Outside Temp
    let rx = W - 46;
    if (t.outsideTemperatureC !== undefined) {
      drawTxt(ctx, `${Math.round(t.outsideTemperatureC)}°C`, rx, 40, 19, '#b8c6d6', '600', 'right');
      rx -= 76;
    }
    if (ind.autoHold) { drawTxt(ctx, 'HOLD', rx, 40, 18, '#28e68f', '700', 'right'); rx -= 72; }
    if (ind.parkingBrake) { drawTxt(ctx, '(P)', rx, 40, 18, '#ff4d52', '700', 'right'); rx -= 52; }
    if (ind.tcsActive || ind.escActive) { drawTxt(ctx, 'ESC', rx, 40, 18, '#ffbe2e', '700', 'right'); }

    // 6. BOTTOM UNIFIED RANGE & CHASSIS STATUS RIBBON (Clean, No Boxes)
    const soc = Math.round((ev?.stateOfCharge ?? 0.85) * 100);
    const evKm = Math.round(ev?.estimatedRangeKm ?? soc * 4.01);
    const fuelPct = Math.round((t.fuelLevel ?? 1) * 100);
    const fuelKm = Math.round(t.fuelRangeKm ?? fuelPct * 9.0);
    const ehsMode = ehs?.mode ?? 'HEV';
    const ehsState = ehs?.state === 'DIRECT' ? '直驱' : ehs?.state === 'PARALLEL' ? '并联' : ehs?.state === 'SERIES' ? '串联' : '纯电';

    // Bottom left: Blade 2.0 EV + Fuel dual hairline gauge
    drawTxt(ctx, `⚡ ${soc}%  ${evKm} km`, 54, 466, 18, '#28e68f', '700');
    rrect(ctx, 54, 476, 172, 6, 3); ctx.fillStyle = '#1b2633'; ctx.fill();
    rrect(ctx, 54, 476, 172 * (soc / 100), 6, 3); ctx.fillStyle = '#24df98'; ctx.fill();

    drawTxt(ctx, `⛽ ${fuelPct}%  综合 ${evKm + fuelKm} km`, 248, 466, 18, '#f8a836', '600');
    rrect(ctx, 248, 476, 172, 6, 3); ctx.fillStyle = '#1b2633'; ctx.fill();
    rrect(ctx, 248, 476, 172 * (fuelPct / 100), 6, 3); ctx.fillStyle = '#f59c2a'; ctx.fill();

    // Bottom center: Cruise / ADAS / DiSus-A / Spoiler telemetry
    if (ind.cruise && t.cruiseTargetSpeedKmh !== undefined) {
      drawTxt(ctx, `CRUISE  ${Math.round(t.cruiseTargetSpeedKmh)} km/h`, W * 0.5, 480, 19, '#44d6ff', '700', 'center');
    } else if (t.laneAssist && t.laneAssist.mode !== 'OFF') {
      drawTxt(ctx, `天神之眼 · ${t.laneAssist.mode} 已激活`, W * 0.5, 480, 18, '#44d6ff', '700', 'center');
    } else {
      const rideMm = Math.round(((t.chassisStatus?.rideHeight ?? 0.145) - 0.145) * 1000);
      const spPct = Math.round((t.activeSpoilerDeployment ?? 0) * 100);
      drawTxt(ctx, `云辇-A ${rideMm >= 0 ? '+' : ''}${rideMm} mm  ·  主动尾翼 ${spPct}%  ·  ${ehsMode}/${ehsState}`,
        W * 0.5, 480, 17, '#9db0c4', '600', 'center');
    }

    // Bottom right: Odometer
    const odo = (t.trip?.totalDistanceKm ?? 0).toFixed(1);
    drawTxt(ctx, `ODO  ${odo} km`, W - 54, 478, 17, '#7e8fa3', '600', 'right');

    // Subtle anti-reflective optical glass sheen across upper edge
    const sheen = ctx.createLinearGradient(0, 0, 0, 130);
    sheen.addColorStop(0, 'rgba(255,255,255,0.065)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, W, 130);
  }

  private drawClusterSRStage(
    ctx: CanvasRenderingContext2D, W: number, _H: number, t: InstrumentTelemetry, th: ClusterTheme,
  ): void {
    const cx = W * 0.5;
    const horizonY = 248, botY = 452;
    const curv = T.MathUtils.clamp((t.sharedVehicle?.lane.curvature ?? 0) * 900, -90, 90);
    const lkaOn = t.laneAssist && t.laneAssist.mode !== 'OFF';

    // Horizon atmospheric glow line
    const hGrad = ctx.createLinearGradient(cx - 340, horizonY, cx + 340, horizonY);
    hGrad.addColorStop(0, 'rgba(0,0,0,0)');
    hGrad.addColorStop(0.5, th.primary);
    hGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.strokeStyle = hGrad;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(cx - 340, horizonY); ctx.lineTo(cx + 340, horizonY); ctx.stroke();

    // Illuminated ego lane carpet (soft translucent perspective ribbon)
    const laneGrad = ctx.createLinearGradient(cx, horizonY, cx, botY);
    laneGrad.addColorStop(0, 'rgba(0,0,0,0)');
    laneGrad.addColorStop(0.35, lkaOn ? 'rgba(54, 210, 255, 0.22)' : th.glowRgba);
    laneGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = laneGrad;
    ctx.beginPath();
    ctx.moveTo(cx - 56 + curv, horizonY);
    ctx.lineTo(cx + 56 + curv, horizonY);
    ctx.lineTo(cx + 215, botY);
    ctx.lineTo(cx - 215, botY);
    ctx.closePath();
    ctx.fill();

    // Animated scrolling perspective speed ticks in road lane
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 6; i++) {
      const p = ((i / 6) + this.roadScroll) % 1;
      const p2 = p * p;
      const y = horizonY + p2 * (botY - horizonY);
      const hw = 54 + p2 * 155;
      const ox = curv * (1 - p2);
      ctx.beginPath(); ctx.moveTo(cx - hw + ox, y); ctx.lineTo(cx + hw + ox, y); ctx.stroke();
    }

    // Left & Right Glowing Lane Boundary Lines (curving smoothly with road curvature)
    ctx.save();
    ctx.strokeStyle = lkaOn ? '#38d8ff' : 'rgba(190, 212, 232, 0.55)';
    ctx.lineWidth = lkaOn ? 4.0 : 2.6;
    if (lkaOn) { ctx.shadowColor = '#38d8ff'; ctx.shadowBlur = 12; }
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + s * 56 + curv, horizonY);
      ctx.quadraticCurveTo(cx + s * 116 + curv * 0.35, (horizonY + botY) * 0.52, cx + s * 218, botY);
      ctx.stroke();
    }
    // Outer adjacent lane faint dashed guides
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(140, 165, 190, 0.20)';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([12, 14]);
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + s * 135 + curv, horizonY + 12);
      ctx.lineTo(cx + s * 365, botY);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();

    // 3D-Shaded Fjord-Green Denza Z9GT Rear-3/4 Ego Vehicle on SR Stage
    const carY = 368;
    // Soft ground contact shadow + headlamp light beam ahead
    if (t.indicators?.headlights || t.indicators?.positionLights) {
      const beam = ctx.createLinearGradient(cx, carY - 26, cx, horizonY + 10);
      beam.addColorStop(0, 'rgba(220, 242, 255, 0.28)');
      beam.addColorStop(1, 'rgba(220, 242, 255, 0)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(cx - 42, carY - 26); ctx.lineTo(cx + 42, carY - 26);
      ctx.lineTo(cx + 105, horizonY + 12); ctx.lineTo(cx - 105, horizonY + 12);
      ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.beginPath(); ctx.ellipse(cx, carY + 38, 66, 14, 0, 0, Math.PI * 2); ctx.fill();

    // Sculpted shooting-brake rear haunch body silhouette
    const bodyGrad = ctx.createLinearGradient(cx, carY - 38, cx, carY + 34);
    bodyGrad.addColorStop(0, '#2a7567');
    bodyGrad.addColorStop(0.45, '#1b4f46');
    bodyGrad.addColorStop(1, '#0d2622');
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.moveTo(cx - 56, carY + 26);
    ctx.lineTo(cx - 60, carY + 2);
    ctx.quadraticCurveTo(cx - 52, carY - 22, cx - 36, carY - 36);
    ctx.lineTo(cx + 36, carY - 36);
    ctx.quadraticCurveTo(cx + 52, carY - 22, cx + 60, carY + 2);
    ctx.lineTo(cx + 56, carY + 26);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(170, 225, 212, 0.35)'; ctx.lineWidth = 1.4; ctx.stroke();

    // Rear smoked shooting-brake hatchback glass
    ctx.fillStyle = '#091316';
    ctx.beginPath();
    ctx.moveTo(cx - 33, carY - 31); ctx.lineTo(cx + 33, carY - 31);
    ctx.lineTo(cx + 44, carY - 7); ctx.lineTo(cx - 44, carY - 7);
    ctx.closePath(); ctx.fill();

    // Active rear electric spoiler highlight when deployed
    if ((t.activeSpoilerDeployment ?? 0) > 0.12) {
      const lift = (t.activeSpoilerDeployment ?? 0) * 6;
      ctx.strokeStyle = '#90e2d0'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(cx - 44, carY - 7 - lift); ctx.lineTo(cx + 44, carY - 7 - lift); ctx.stroke();
    }

    // Glowing Full-Width "时光沙漏" Hourglass Red Taillight Bar (brightens on braking!)
    const braking = (t.brake ?? 0) > 0.05 || Boolean(t.ev?.regenBrakeLight);
    ctx.save();
    ctx.strokeStyle = braking ? '#ff2a32' : '#d6222c';
    ctx.lineWidth = braking ? 5.5 : 3.4;
    ctx.shadowColor = '#ff2028';
    ctx.shadowBlur = braking ? 18 : 8;
    ctx.beginPath();
    ctx.moveTo(cx - 52, carY + 5);
    ctx.lineTo(cx + 52, carY + 5);
    ctx.stroke();
    ctx.restore();
  }

  private drawLeftPowerWing(
    ctx: CanvasRenderingContext2D, _W: number, H: number, t: InstrumentTelemetry, th: ClusterTheme,
  ): void {
    // Concave sweeping left GT wing arc centered to the right of the left edge
    const cx = 420, cy = H * 0.51, rad = 335;
    const aStart = Math.PI * 0.72; // bottom-left (CHG -240 kW)
    const aZero = Math.PI * 0.87;  // zero line
    const aEnd = Math.PI * 1.28;   // top-left (+640 kW)

    // Subtle track arc
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.11)';
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(cx, cy, rad, aStart, aEnd); ctx.stroke();

    // Precision laser-etched outer tick graduations
    for (let i = 0; i <= 24; i++) {
      const f = i / 24;
      const ang = T.MathUtils.lerp(aStart, aEnd, f);
      const major = i % 6 === 0;
      const r0 = rad + 11, r1 = rad + (major ? 22 : 16);
      ctx.strokeStyle = ang < aZero ? 'rgba(40,230,143,0.55)' : major ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.20)';
      ctx.lineWidth = major ? 2.2 : 1.2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
      ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      ctx.stroke();
    }

    // Active glowing power/regen arc sweep
    const kw = this.smoothPower;
    if (kw >= 0) {
      const frac = T.MathUtils.clamp(kw / 640, 0, 1);
      const aCur = T.MathUtils.lerp(aZero, aEnd, frac);
      ctx.strokeStyle = th.primary;
      ctx.lineWidth = 14;
      ctx.shadowColor = th.primary;
      ctx.shadowBlur = 18;
      ctx.beginPath(); ctx.arc(cx, cy, rad, aZero, Math.max(aZero + 0.015, aCur)); ctx.stroke();
      // Luminous tip beacon
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(cx + Math.cos(aCur) * rad, cy + Math.sin(aCur) * rad, 6.5, 0, Math.PI * 2); ctx.fill();
    } else {
      const frac = T.MathUtils.clamp(-kw / 240, 0, 1);
      const aCur = T.MathUtils.lerp(aZero, aStart, frac);
      ctx.strokeStyle = '#24e095';
      ctx.lineWidth = 14;
      ctx.shadowColor = '#24e095';
      ctx.shadowBlur = 18;
      ctx.beginPath(); ctx.arc(cx, cy, rad, aCur, aZero); ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(cx + Math.cos(aCur) * rad, cy + Math.sin(aCur) * rad, 6.5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();

    // Crisp wing labels & live kW telemetry
    drawTxt(ctx, '640', 222, 114, 15, '#7e90a4', '600');
    drawTxt(ctx, '0', 112, 340, 15, '#8ca0b5', '600');
    drawTxt(ctx, 'CHG', 210, 424, 14, '#28e68f', '700');

    drawTxt(ctx, '易三方综合功率', 142, 212, 16, '#8ea1b6', '600');
    drawTxt(ctx, `${kw >= 0 ? '+' : ''}${Math.round(kw)}`, 142, 272, 54,
      kw < -2 ? '#28e68f' : '#ffffff', '700');
    drawTxt(ctx, 'kW', 274, 272, 20, '#8ea1b6', '600');

    const ehs = t.ehs;
    const p3Kw = Math.round((ehs?.p3MechanicalPowerW ?? 0) / 1000);
    const p4Kw = Math.round((ehs?.p4MechanicalPowerW ?? 0) / 1000);
    drawTxt(ctx, `前 P3 ${p3Kw} kW  |  后双 P4 ${p4Kw} kW`, 142, 314, 15, th.secondary, '600');
  }

  private drawRightTelemetryWing(
    ctx: CanvasRenderingContext2D, W: number, H: number, t: InstrumentTelemetry, th: ClusterTheme,
  ): void {
    // Symmetrical concave sweeping right GT wing arc
    const cx = W - 420, cy = H * 0.51, rad = 335;
    const aBot = Math.PI * 0.28;  // bottom-right (0)
    const aTop = -Math.PI * 0.28; // top-right (max)

    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.11)';
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(cx, cy, rad, aTop, aBot); ctx.stroke();

    const iceRunning = this.smoothRpm > 350;
    for (let i = 0; i <= 24; i++) {
      const f = i / 24;
      const ang = T.MathUtils.lerp(aBot, aTop, f);
      const major = i % 6 === 0;
      const redZone = iceRunning && f > 0.88;
      const r0 = rad + 11, r1 = rad + (major ? 22 : 16);
      ctx.strokeStyle = redZone ? '#ff3a42' : major ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.20)';
      ctx.lineWidth = major ? 2.2 : 1.2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
      ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      ctx.stroke();
    }

    // Active sweep: 2.0T RPM in amber-crimson when running, else rear e³ P4 drive intensity!
    const frac = iceRunning
      ? T.MathUtils.clamp(this.smoothRpm / 6500, 0, 1)
      : T.MathUtils.clamp(Math.abs((t.ehs?.p4MechanicalPowerW ?? 0) / 1000) / 440, 0, 1);
    const aCur = T.MathUtils.lerp(aBot, aTop, frac);
    const arcColor = iceRunning ? (frac > 0.88 ? '#ff333b' : '#f8a22e') : th.primary;
    ctx.strokeStyle = arcColor;
    ctx.lineWidth = 14;
    ctx.shadowColor = arcColor;
    ctx.shadowBlur = 18;
    ctx.beginPath(); ctx.arc(cx, cy, rad, aCur, aBot); ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(cx + Math.cos(aCur) * rad, cy + Math.sin(aCur) * rad, 6.5, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    // Right wing live telemetry: 2.0T RPM / EV Standby + Frameless 4-Wheel TPMS
    drawTxt(ctx, iceRunning ? '2.0T 发动机转速' : '2.0T 混动引擎', W - 142, 166, 16, '#8ea1b6', '600', 'right');
    drawTxt(ctx, iceRunning ? `${Math.round(this.smoothRpm)}` : '纯电静谧', W - 142, 214,
      iceRunning ? 44 : 28, iceRunning ? '#f8a836' : '#28e68f', '700', 'right');
    if (iceRunning) drawTxt(ctx, 'rpm', W - 142, 238, 15, '#8ea1b6', '600', 'right');

    // Clean frameless TPMS micro-chassis readout
    const tpms = t.tpmsState;
    const fl = Math.round(tpms?.frontLeft.pressureKPa ?? 270);
    const fr = Math.round(tpms?.frontRight.pressureKPa ?? 270);
    const rl = Math.round(tpms?.rearLeft.pressureKPa ?? 280);
    const rr = Math.round(tpms?.rearRight.pressureKPa ?? 280);
    const tx = W - 260, ty = 326;
    drawTxt(ctx, '胎压监测 (kPa)', tx, 278, 15, '#8ea1b6', '600', 'center');
    rrect(ctx, tx - 20, ty - 34, 40, 74, 12);
    ctx.strokeStyle = 'rgba(140, 175, 205, 0.42)'; ctx.lineWidth = 1.6; ctx.stroke();
    drawTxt(ctx, `${fl}`, tx - 32, ty - 14, 19, '#edf4fb', '700', 'right');
    drawTxt(ctx, `${fr}`, tx + 32, ty - 14, 19, '#edf4fb', '700', 'left');
    drawTxt(ctx, `${rl}`, tx - 32, ty + 28, 19, '#edf4fb', '700', 'right');
    drawTxt(ctx, `${rr}`, tx + 32, ty + 28, 19, '#edf4fb', '700', 'left');
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. 17.3" FLOATING DILINK 5.0 CENTRAL TOUCHSCREEN (1280 x 768)
  // ═══════════════════════════════════════════════════════════════════════════
  private drawCenter(ctx: CanvasRenderingContext2D, t: InstrumentTelemetry, p: CenterPalette): void {
    const W = 1280, H = 768;
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, p.dark ? '#06090f' : '#e4e9f0');
    bg.addColorStop(1, p.dark ? '#0d131f' : '#eff3f8');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Top DiLink Status Strip
    drawTxt(ctx, 'DENZA OS 5.0 · 2026 Z9GT DM 易三方闪充尊荣型', 32, 42, 20, p.textPrimary, '700');
    const soc = Math.round((t.ev?.stateOfCharge ?? 0.85) * 100);
    drawTxt(ctx, `5G   ·   ⚡ ${soc}%   ·   ${Math.round(this.smoothSpeed)} km/h`, W - 32, 42, 19, p.electric, '700', 'right');
    ctx.fillStyle = p.border;
    ctx.fillRect(28, 58, W - 56, 1.5);

    if (this.page === 'e3') this.drawCenterE3(ctx, t, p);
    else if (this.page === 'navigation') this.drawCenterNav(ctx, t, p);
    else this.drawCenterSurround(ctx, t, p);

    // Floating Glassmorphic Bottom DiLink Dock
    rrect(ctx, 28, 676, W - 56, 76, 22);
    ctx.fillStyle = p.card; ctx.fill();
    ctx.strokeStyle = p.border; ctx.lineWidth = 1.4; ctx.stroke();

    // Dual-zone climate readouts on left & right of dock
    drawTxt(ctx, '23.0°', 102, 718, 25, p.textPrimary, '700', 'center');
    drawTxt(ctx, 'AUTO A/C', 102, 739, 12, p.textMuted, '600', 'center');
    drawTxt(ctx, '23.0°', W - 102, 718, 25, p.textPrimary, '700', 'center');
    drawTxt(ctx, 'DEVIALET', W - 102, 739, 12, p.textMuted, '600', 'center');

    const tabs: readonly { id: DenzaCenterPage; label: string; cx: number }[] = [
      { id: 'e3', label: '易三方 · 底盘能量流', cx: 430 },
      { id: 'navigation', label: '高德实时导航', cx: 650 },
      { id: 'surround', label: '360° 透明底盘', cx: 870 },
    ];
    for (const tab of tabs) {
      const act = this.page === tab.id;
      rrect(ctx, tab.cx - 102, 688, 204, 52, 14);
      ctx.fillStyle = act ? (p.dark ? 'rgba(68,182,255,0.22)' : 'rgba(24,136,216,0.16)') : 'transparent';
      ctx.fill();
      if (act) { ctx.strokeStyle = p.accent; ctx.lineWidth = 1.5; ctx.stroke(); }
      drawTxt(ctx, tab.label, tab.cx, 720, 19, act ? p.accent : p.textSecondary, act ? '700' : '600', 'center');
    }
  }

  private drawCenterE3(ctx: CanvasRenderingContext2D, t: InstrumentTelemetry, p: CenterPalette): void {
    const ehs = t.ehs, ev = t.ev;
    const th = getClusterTheme(t.driveMode);

    // Left Hero Card: e³ Tri-Motor Live Chassis Power & Rear-Steer Visualization
    rrect(ctx, 28, 76, 734, 580, 22);
    ctx.fillStyle = p.card; ctx.fill();
    ctx.strokeStyle = p.border; ctx.lineWidth = 1.4; ctx.stroke();

    drawTxt(ctx, '易三方三电机四驱 · 实时能量流', 56, 118, 24, p.textPrimary, '700');
    drawTxt(ctx, `${ehs?.mode ?? 'HEV'} · ${ehs?.state ?? 'EV'}`, 732, 118, 19, th.primary, '700', 'right');

    const cx = 395, cy = 374;
    // Translucent top-down Z9GT silhouette
    rrect(ctx, cx - 122, cy - 196, 244, 392, 56);
    ctx.fillStyle = p.dark ? 'rgba(22, 46, 44, 0.52)' : 'rgba(30, 80, 72, 0.14)'; ctx.fill();
    ctx.strokeStyle = th.primary; ctx.lineWidth = 2.2; ctx.stroke();

    // 4 wheels (rear wheels visually subtle-angled for ±10° RWS cue)
    const wheelCoords = [
      [cx - 138, cy - 128], [cx + 116, cy - 128],
      [cx - 138, cy + 90], [cx + 116, cy + 90],
    ] as const;
    for (const [wx, wy] of wheelCoords) {
      rrect(ctx, wx, wy, 22, 54, 6);
      ctx.fillStyle = '#334154'; ctx.fill();
    }

    // Power nodes: 2.0T Engine, Front P3 (200 kW), 63.8 kWh Blade 2.0, Rear L/R P4 (2x220 kW)
    const iceActive = (ehs?.enginePowerW ?? 0) > 500 || (t.rpm ?? 0) > 300;
    const p3Kw = Math.round((ehs?.p3MechanicalPowerW ?? 0) / 1000);
    const p4Kw = Math.round((ehs?.p4MechanicalPowerW ?? 0) / 1000);

    // Animated HV energy flow lines
    ctx.save();
    ctx.strokeStyle = p.electric; ctx.lineWidth = 3.5;
    ctx.setLineDash([12, 10]); ctx.lineDashOffset = -this.animPhase * 44;
    ctx.beginPath(); ctx.moveTo(cx, cy - 102); ctx.lineTo(cx, cy + 96); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - 56, cy + 96); ctx.lineTo(cx + 56, cy + 96); ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    rrect(ctx, cx - 78, cy - 170, 156, 48, 10);
    ctx.fillStyle = iceActive ? 'rgba(245,154,46,0.28)' : p.barTrack; ctx.fill();
    ctx.strokeStyle = iceActive ? p.hybrid : p.border; ctx.stroke();
    drawTxt(ctx, `2.0T · ${Math.round((ehs?.enginePowerW ?? 0) / 1000)} kW`, cx, cy - 139, 17,
      iceActive ? p.hybrid : p.textMuted, '700', 'center');

    rrect(ctx, cx - 78, cy - 108, 156, 44, 10);
    ctx.fillStyle = Math.abs(p3Kw) > 1 ? 'rgba(68,182,255,0.24)' : p.barTrack; ctx.fill();
    ctx.strokeStyle = Math.abs(p3Kw) > 1 ? p.accent : p.border; ctx.stroke();
    drawTxt(ctx, `前 P3 · ${p3Kw} kW`, cx, cy - 80, 17, p3Kw < 0 ? p.electric : p.accent, '700', 'center');

    const soc = Math.round((ev?.stateOfCharge ?? 0.85) * 100);
    rrect(ctx, cx - 84, cy - 38, 168, 92, 14);
    ctx.fillStyle = 'rgba(32,207,152,0.18)'; ctx.fill();
    ctx.strokeStyle = p.electric; ctx.lineWidth = 1.8; ctx.stroke();
    drawTxt(ctx, '二代闪充刀片电池', cx, cy - 6, 15, p.electric, '700', 'center');
    drawTxt(ctx, `${soc}% · 63.8 kWh`, cx, cy + 28, 22, p.textPrimary, '700', 'center');

    for (const s of [-1, 1]) {
      rrect(ctx, cx + s * 56 - 48, cy + 84, 96, 68, 10);
      ctx.fillStyle = Math.abs(p4Kw) > 1 ? `${th.primary}30` : p.barTrack; ctx.fill();
      ctx.strokeStyle = Math.abs(p4Kw) > 1 ? th.primary : p.border; ctx.stroke();
      drawTxt(ctx, s < 0 ? '后左 P4' : '后右 P4', cx + s * 56, cy + 110, 14, p.textSecondary, '600', 'center');
      drawTxt(ctx, `${Math.round(p4Kw * 0.5)} kW`, cx + s * 56, cy + 138, 17,
        p4Kw < 0 ? p.electric : th.primary, '700', 'center');
    }

    // Right Column: DiSus-A Air Suspension, ±10° RWS, Active Spoiler & Clickable Drive Modes
    rrect(ctx, 782, 76, 470, 580, 22);
    ctx.fillStyle = p.card; ctx.fill();
    ctx.strokeStyle = p.border; ctx.lineWidth = 1.4; ctx.stroke();

    drawTxt(ctx, '云辇-A · 易三方整车状态', 810, 118, 23, p.textPrimary, '700');
    const rideMm = Math.round(((t.chassisStatus?.rideHeight ?? 0.145) - 0.145) * 1000);
    const spPct = Math.round((t.activeSpoilerDeployment ?? 0) * 100);
    const infoRows = [
      ['云辇-A 双腔空悬', `${rideMm >= 0 ? '+' : ''}${rideMm} mm · ${t.chassisStatus?.dampingMode ?? 'NORMAL'}`],
      ['后轮双电机转向', '±10° 主动转向 · 4.62 m'],
      ['主动电动尾翼', spPct > 5 ? `展开 ${spPct}%` : '收起 (≥90 km/h 展开)'],
      ['二代兆瓦闪充', '10-70% 5 min · 10-97% 9 min'],
      ['纯电 / 综合续航', `${Math.round(ev?.estimatedRangeKm ?? 340)} / ${Math.round((ev?.estimatedRangeKm ?? 340) + (t.fuelRangeKm ?? 900))} km`],
      ['整车驱动架构', '2.0T + 前200 / 后2×220 kW'],
    ] as const;
    infoRows.forEach(([k, v], i) => {
      const y = 172 + i * 54;
      drawTxt(ctx, k, 810, y, 16, p.textSecondary, '600');
      drawTxt(ctx, v, 1224, y, 16, p.textPrimary, '700', 'right');
      ctx.fillStyle = p.border; ctx.fillRect(810, y + 18, 414, 1);
    });

    drawTxt(ctx, '驾驶模式快捷切换 (点击)', 810, 520, 15, p.textSecondary, '600');
    const btns: readonly { id: VehicleDriveMode; label: string }[] = [
      { id: 'ECO', label: '经济' },
      { id: 'NORMAL', label: '舒适' },
      { id: 'SPORT', label: '运动' },
      { id: 'SNOW', label: '雪地' },
    ];
    btns.forEach((b, i) => {
      const bx = 804 + i * 109;
      const act = (t.driveMode ?? 'NORMAL') === b.id;
      const accent = getClusterTheme(b.id).primary;
      rrect(ctx, bx, 540, 100, 72, 16);
      ctx.fillStyle = act ? accent : p.cardElevated; ctx.fill();
      if (!act) { ctx.strokeStyle = p.border; ctx.stroke(); }
      drawTxt(ctx, b.label, bx + 50, 583, 20, act ? '#ffffff' : p.textSecondary, '700', 'center');
    });
  }

  private drawCenterNav(ctx: CanvasRenderingContext2D, t: InstrumentTelemetry, p: CenterPalette): void {
    const mx = 28, my = 76, mw = 1224, mh = 580;
    rrect(ctx, mx, my, mw, mh, 22);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = p.dark ? '#0c131e' : '#dce5f0';
    ctx.fillRect(mx, my, mw, mh);

    // Render live heading-up road network around the vehicle pose!
    const navData = t.sharedVehicle?.navigation;
    const pose = navData?.pose;
    const net = navData?.nearbyNetwork;
    const cx = mx + mw * 0.5, cy = my + mh * 0.58;
    const scale = 3.2; // px per metre
    if (pose && net) {
      const cos = Math.cos(-pose.yaw), sin = Math.sin(-pose.yaw);
      const toScreen = (wx: number, wz: number): [number, number] => {
        const dx = wx - pose.x, dz = wz - pose.z;
        const rx = dx * cos - dz * sin;
        const rz = dx * sin + dz * cos;
        return [cx + rx * scale, cy + rz * scale];
      };
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const seg of net.segments) {
        if (seg.centerline.length < 2) continue;
        ctx.strokeStyle = p.dark ? '#253449' : '#ffffff';
        ctx.lineWidth = Math.max(6, (seg.width ?? 7) * scale * 0.72);
        ctx.beginPath();
        seg.centerline.forEach((pt, idx) => {
          const [sx, sy] = toScreen(pt.x, pt.z);
          if (idx === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        });
        ctx.stroke();
      }
      // Highlight active navigation route if planned
      if (navData.route && navData.route.length >= 2) {
        ctx.strokeStyle = '#36c2ff'; ctx.lineWidth = 10;
        ctx.beginPath();
        navData.route.forEach((pt, idx) => {
          const [sx, sy] = toScreen(pt.x, pt.z);
          if (idx === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        });
        ctx.stroke();
      }
    } else {
      drawTxt(ctx, 'DiLink 车机导航 · 自由巡航', cx, cy - 90, 26, p.textPrimary, '700', 'center');
      drawTxt(ctx, '按 M 打开全景地图设置导航目的地', cx, cy - 48, 18, p.textSecondary, '500', 'center');
    }

    // Glowing Ego Vehicle Arrow
    ctx.save();
    ctx.shadowColor = p.accent; ctx.shadowBlur = 16;
    ctx.fillStyle = p.accent;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 22); ctx.lineTo(cx + 18, cy + 16); ctx.lineTo(cx, cy + 6); ctx.lineTo(cx - 18, cy + 16);
    ctx.closePath(); ctx.fill();
    ctx.restore();

    // Active Turn-by-Turn Guidance Banner
    const guidance = navData?.guidance;
    if (activeNavigation(guidance)) {
      drawNavigationBanner(ctx, guidance, { x: mx + 24, y: my + 20, width: 580, height: 112 });
    }
    ctx.restore();
    rrect(ctx, mx, my, mw, mh, 22);
    ctx.strokeStyle = p.border; ctx.lineWidth = 1.4; ctx.stroke();
  }

  private drawCenterSurround(ctx: CanvasRenderingContext2D, t: InstrumentTelemetry, p: CenterPalette): void {
    const sv: SurroundViewState | undefined = t.sharedVehicle?.surroundView;
    const prox: LocalProximityState | undefined = t.sharedVehicle?.parking;
    const sp: SurroundDisplayPalette = {
      bg: p.bg, card: p.dark ? '#141b26' : '#ffffff', border: p.border,
      text: p.textPrimary, muted: p.textSecondary, accent: p.accent,
      carBody: '#1b4d44', carGlass: '#0a1418',
    };

    drawSurroundCameraViewportFrame(ctx, 32, 86, 718, 494, true, sv?.cameraAngle, sp);
    drawSurroundAngleDock(ctx, 30, 594, 720, 56, sv?.cameraAngle, sp);

    rrect(ctx, 770, 86, 482, 564, 20);
    ctx.fillStyle = p.card; ctx.fill();
    ctx.strokeStyle = p.border; ctx.stroke();

    const nearM = sv?.nearestDistanceM ?? prox?.nearestDistanceM;
    drawTxt(ctx, '360° 透明底盘 · 8 方位雷达', 798, 126, 22, p.textPrimary, '700');
    drawTxt(ctx, surroundTriggerLabel(sv?.reason, sv?.cameraAngle), 798, 158, 16, p.accent, '600');
    drawSurroundRadarWidget(ctx, 1011, 354, 1.35, prox, sv, sp);
    drawTxt(ctx, surroundNearestLabel(nearM, prox?.active ?? false), 1011, 548, 20,
      surroundNearestColor(nearM, p.textPrimary), '700', 'center');
    drawTxt(ctx, surroundSideClearanceText(sv), 1011, 582, 16, p.textSecondary, '600', 'center');
    drawTxt(ctx, '易三方 ±10° 后轮主动转向辅助就绪', 1011, 622, 15, p.electric, '700', 'center');
  }
}

/** Flush Recessed 13.2" Co-Pilot Display integrated seamlessly into the passenger dashboard glass wing. */
export class DenzaZ9GTPassengerDisplay extends T.Group {
  private readonly mat: T.MeshStandardMaterial;
  public constructor() {
    super();
    this.name = 'Denza Z9GT 13.2in co-pilot display';
    const w = 0.298, h = 0.104;
    let tex: T.CanvasTexture | null = null;
    if (typeof document !== 'undefined') {
      const cv = document.createElement('canvas'); cv.width = 768; cv.height = 268;
      const ctx = cv.getContext('2d');
      if (ctx) {
        const g = ctx.createLinearGradient(0, 0, 768, 268);
        g.addColorStop(0, '#070a10'); g.addColorStop(0.5, '#19080d'); g.addColorStop(1, '#081418');
        ctx.fillStyle = g; ctx.fillRect(0, 0, 768, 268);

        // Soft glowing Devialet acoustic waveform visualizer aesthetic
        const glow = ctx.createRadialGradient(384, 134, 10, 384, 134, 280);
        glow.addColorStop(0, 'rgba(255, 58, 66, 0.22)');
        glow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = glow; ctx.fillRect(0, 0, 768, 268);

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'; ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let x = 44; x <= 724; x += 6) {
          const t = (x - 44) / 680;
          const y = 196 + Math.sin(t * Math.PI * 10) * 14 * Math.sin(t * Math.PI);
          if (x === 44) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();

        drawTxt(ctx, 'DENZA  Z9GT', 384, 102, 38, '#f4f7fb', '700', 'center');
        drawTxt(ctx, 'DEVIALET 20-SPEAKER · 副驾专属智能娱乐座舱', 384, 148, 18, '#cbb0b4', '600', 'center');
        tex = new T.CanvasTexture(cv);
        tex.colorSpace = T.SRGBColorSpace;
        tex.anisotropy = 4;
      }
    }
    this.mat = new T.MeshStandardMaterial({
      color: 0x05070b,
      emissive: 0xffffff,
      emissiveMap: tex ?? undefined,
      emissiveIntensity: 0.80,
      roughness: 0.24,
      metalness: 0.04,
      envMapIntensity: 0.14,
      toneMapped: false,
    });
    this.add(new T.Mesh(new T.PlaneGeometry(w, h), this.mat));
  }
  public setActive(on: boolean, daylight = 1): void {
    this.mat.emissiveIntensity = on ? T.MathUtils.lerp(0.62, 0.80, daylight) : 0.015;
  }
}
