import {
  CanvasTexture,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  type Object3D,
} from 'three';
import type { WindshieldHUDRenderData } from '../adas/visualization/ADASVisualizationTypes';
import { VEHICLE_RENDER_LAYERS } from '../visual/VehicleRenderLayers';
import {
  clampHUDHeightLevel,
  clampHUDFontSizeLevel,
  computeHUDFontScale,
  computeHUDPlaneCenterY,
  resolveVehicleHUDProfile,
} from './VehicleHUDProfile';
import type { VehicleHUDProfile } from './VehicleHUDTypes';

const HUD_CANVAS_W = 960;
const HUD_CANVAS_H = 360;

type Canvas2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function createHudCanvas(w: number, h: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  return { width: w, height: h } as unknown as HTMLCanvasElement;
}

/**
 * Vehicle-bound 3D virtual-imaging windshield HUD plane.
 * Parented inside VehicleVisual.root on VEHICLE_RENDER_LAYERS.INTERIOR:
 * - Stays fixed in vehicle coordinate space when the driver turns their head.
 * - Produces genuine 3D parallax across seat height, head position, and FOV.
 * - Naturally occluded by A-pillars, dashboard cowl, steering wheel, and interior mirror.
 * - Redraws its transparent CanvasTexture strictly on displayed-content change.
 */
export class WindshieldHUDPlane {
  public readonly mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly canvas: OffscreenCanvas | HTMLCanvasElement;
  private readonly ctx: Canvas2D | null;
  private readonly texture: CanvasTexture;
  private readonly geometry: PlaneGeometry;
  private readonly material: MeshBasicMaterial;

  private profile: VehicleHUDProfile = resolveVehicleHUDProfile('default');
  private activeHeightLevel = 0;
  private lastSignature = '';

  public constructor() {
    this.canvas = createHudCanvas(HUD_CANVAS_W, HUD_CANVAS_H);
    this.ctx =
      typeof (this.canvas as OffscreenCanvas).getContext === 'function'
        ? ((this.canvas as OffscreenCanvas).getContext('2d') as Canvas2D | null)
        : null;

    this.texture = new CanvasTexture(this.canvas as unknown as HTMLCanvasElement);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.minFilter = LinearFilter;
    this.texture.magFilter = LinearFilter;
    this.texture.generateMipmaps = false;

    this.geometry = new PlaneGeometry(1, 1);
    this.material = new MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      toneMapped: false,
      opacity: 1.0,
    });

    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = 'VehicleWindshieldVirtualHUD';
    this.mesh.layers.set(VEHICLE_RENDER_LAYERS.INTERIOR);
    this.mesh.renderOrder = 6;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    // Slight ergonomic inclination matching automotive windshield optical focal plane
    this.mesh.rotation.set(0.045, 0, 0);
  }

  public attachToVehicle(vehicleRoot: Object3D, vehicleId: string): void {
    this.profile = resolveVehicleHUDProfile(vehicleId);
    vehicleRoot.add(this.mesh);
    this.applyPlacement();
  }

  private applyPlacement(): void {
    const p = this.profile;
    const centerY = computeHUDPlaneCenterY(p, this.activeHeightLevel);
    this.mesh.position.set(p.centerXM, centerY, p.centerZM);
    this.mesh.scale.set(p.planeWidthM, p.planeHeightM, 1);
  }

  public update(data: WindshieldHUDRenderData | null | undefined, cockpitView: boolean): void {
    if (!data || !data.visible || !cockpitView) {
      this.mesh.visible = false;
      return;
    }

    const nextLevel = clampHUDHeightLevel(data.heightLevel);
    if (nextLevel !== this.activeHeightLevel) {
      this.activeHeightLevel = nextLevel;
      this.applyPlacement();
    } else if (!this.mesh.visible) {
      this.applyPlacement();
    }

    this.mesh.visible = true;
    this.material.opacity = data.theme === 'NIGHT' ? 0.80 : data.theme === 'DUSK' ? 0.90 : 0.96;

    const lanesKey = data.navShowLanes
      ? data.navLanes.map((l) => `${l.index}:${l.active ? 1 : 0}:${l.recommended ? 1 : 0}:${l.direction[0]}`).join(',')
      : '';
    const fontSizeLevel = clampHUDFontSizeLevel(data.fontSizeLevel);
    const highContrast = data.rainIntensity >= 0.45 || data.fogIntensity >= 0.35 ? 1 : 0;
    const sig =
      `${data.theme}|${highContrast}|fs:${fontSizeLevel}|${data.speedKmh}|${data.speedLimitKmh ?? 'n'}|${data.overspeedSeverity}|` +
      `${data.gearLabel}|${data.rangeLabel}|${data.rangeKind}|` +
      `${data.navActive ? 1 : 0}|${data.navDirection}|${data.navDistanceText}|${data.navRoadName}|${lanesKey}|` +
      `${data.warningSeverity ?? 'n'}|${data.warningTitle}|${data.warningDetail}|` +
      `${data.maneuverVisible ? 1 : 0}|${data.maneuverTone}|${data.maneuverPhrase}`;

    if (sig !== this.lastSignature) {
      this.lastSignature = sig;
      this.paint(data, highContrast === 1);
      this.texture.needsUpdate = true;
    }
  }

  private paint(data: WindshieldHUDRenderData, highContrast: boolean): void {
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.clearRect(0, 0, HUD_CANVAS_W, HUD_CANVAS_H);

    const fs = computeHUDFontScale(data.fontSizeLevel);
    const night = data.theme === 'NIGHT';
    const dusk = data.theme === 'DUSK';
    const primaryCol = night
      ? 'rgba(210, 232, 240, 0.94)'
      : dusk
        ? 'rgba(236, 248, 254, 0.96)'
        : 'rgba(246, 252, 255, 0.99)';
    const mutedCol = night
      ? 'rgba(162, 194, 206, 0.78)'
      : 'rgba(208, 232, 244, 0.84)';
    const cyanCol = night
      ? 'rgba(108, 200, 220, 0.92)'
      : 'rgba(118, 228, 252, 0.96)';
    const amberCol = night ? 'rgba(230, 174, 76, 0.94)' : 'rgba(250, 192, 80, 0.98)';
    const redCol = night ? 'rgba(238, 102, 102, 0.95)' : 'rgba(255, 112, 112, 0.99)';

    // Subtle crisp legibility halo on sunlit/wet asphalt without heavy box shadow
    ctx.shadowColor = highContrast ? 'rgba(0, 6, 12, 0.88)' : 'rgba(0, 8, 16, 0.66)';
    ctx.shadowBlur = highContrast ? 8 : 5;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 1;

    // 1. Optional slender upper optical alert/maneuver strip (extra boost for Chinese status/exception prompts)
    if (data.warningSeverity !== null) {
      const warnCol = data.warningSeverity === 'hazard' ? redCol : amberCol;
      const warnFontPx = Math.round(35 * fs);
      ctx.save();
      ctx.strokeStyle = warnCol;
      ctx.lineWidth = 3.0;
      ctx.beginPath();
      ctx.moveTo(148, 76);
      ctx.lineTo(812, 76);
      ctx.stroke();

      ctx.fillStyle = warnCol;
      ctx.font = `600 ${warnFontPx}px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = data.warningDetail ? `${data.warningTitle}  ·  ${data.warningDetail}` : data.warningTitle;
      ctx.fillText(label, HUD_CANVAS_W * 0.5, 42, HUD_CANVAS_W - 64);
      ctx.restore();
    } else if (data.maneuverVisible && data.maneuverPhrase) {
      const manCol =
        data.maneuverTone === 'hazard' ? redCol : data.maneuverTone === 'caution' ? amberCol : cyanCol;
      const manFontPx = Math.round(34 * fs);
      ctx.save();
      ctx.fillStyle = manCol;
      ctx.font = `600 ${manFontPx}px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(data.maneuverPhrase, HUD_CANVAS_W * 0.5, 44, HUD_CANVAS_W - 80);
      ctx.restore();
    }

    // 2. Central visual anchor: Vehicle Speed
    const speedCol =
      data.overspeedSeverity === 'severe'
        ? redCol
        : data.overspeedSeverity === 'mild'
          ? amberCol
          : primaryCol;
    const speedFontPx = Math.round(162 * fs);
    const unitFontPx = Math.round(27 * fs);
    ctx.save();
    ctx.fillStyle = speedCol;
    ctx.font = `300 ${speedFontPx}px "Bahnschrift", "DIN Alternate", "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(String(data.speedKmh), 480, 260, 224);

    ctx.fillStyle = mutedCol;
    ctx.font = `600 ${unitFontPx}px "Bahnschrift", "Segoe UI", sans-serif`;
    ctx.fillText('km/h', 480, 304);
    ctx.restore();

    // 3. Left flank: Speed Limit optical ring, Gear, Range (dynamically spaced so +5 font never overlaps speed)
    ctx.save();
    const limitRadius = Math.round(40 * fs);
    const limitCx = Math.round(296 - (fs - 1) * 28);
    const limitCy = 214;
    const limitRingCol =
      data.overspeedSeverity === 'severe'
        ? redCol
        : data.overspeedSeverity === 'mild'
          ? amberCol
          : 'rgba(218, 238, 248, 0.76)';
    ctx.strokeStyle = limitRingCol;
    ctx.lineWidth = 4.4;
    ctx.beginPath();
    ctx.arc(limitCx, limitCy, limitRadius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = data.overspeedSeverity !== 'none' ? limitRingCol : primaryCol;
    ctx.font = `600 ${Math.round(36 * fs)}px "Bahnschrift", "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(data.speedLimitKmh !== null ? String(data.speedLimitKmh) : '—', limitCx, limitCy + 1);

    // 3b. Subtle optical hairline divider
    const divLeftX = Math.round(limitCx - limitRadius - 22 * fs);
    ctx.strokeStyle = 'rgba(180, 224, 240, 0.26)';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(divLeftX, 174);
    ctx.lineTo(divLeftX, 264);
    ctx.stroke();

    // 3c. Gear & Range
    const gearRightX = divLeftX - Math.round(20 * fs);
    ctx.fillStyle = cyanCol;
    ctx.font = `600 ${Math.round(48 * fs)}px "Bahnschrift", "Segoe UI", sans-serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(data.gearLabel, gearRightX, 216, Math.max(80, gearRightX - 18));

    ctx.fillStyle = mutedCol;
    ctx.font = `500 ${Math.round(30 * fs)}px "Bahnschrift", "Segoe UI", "PingFang SC", sans-serif`;
    ctx.fillText(data.rangeLabel, gearRightX, 268, Math.max(96, gearRightX - 16));
    ctx.restore();

    // 4. Right flank: Compact Navigation & Optical Lane Ticks (only when navigating)
    if (data.navActive) {
      ctx.save();
      const divRightX = Math.round(616 + (fs - 1) * 28);
      ctx.strokeStyle = 'rgba(180, 224, 240, 0.26)';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(divRightX, 170);
      ctx.lineTo(divRightX, 274);
      ctx.stroke();

      // Clean vector arrow glyph
      const arrowCx = divRightX + Math.round(40 * fs);
      this.drawNavVectorArrow(ctx, arrowCx, 206, data.navDirection, cyanCol);

      const navTextX = divRightX + Math.round(78 * fs);
      const navMaxW = Math.max(140, HUD_CANVAS_W - navTextX - 18);
      ctx.fillStyle = primaryCol;
      ctx.font = `600 ${Math.round(45 * fs)}px "Bahnschrift", "Segoe UI", sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(data.navDistanceText, navTextX, 216, navMaxW);

      if (data.navRoadName) {
        ctx.fillStyle = mutedCol;
        // Extra Chinese font boost on road/maneuver text
        ctx.font = `600 ${Math.round(30 * fs)}px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.fillText(data.navRoadName, navTextX, 260, navMaxW);
      }

      if (data.navShowLanes && data.navLanes.length > 0) {
        const startX = navTextX;
        const laneY = 298;
        const laneStep = Math.round(28 * fs);
        for (let i = 0; i < data.navLanes.length && i < 6; i++) {
          const lane = data.navLanes[i]!;
          const lx = startX + i * laneStep;
          if (lx > HUD_CANVAS_W - 18) break;
          ctx.strokeStyle = lane.recommended
            ? cyanCol
            : lane.active
              ? primaryCol
              : 'rgba(180, 212, 226, 0.36)';
          ctx.lineWidth = lane.recommended ? 3.2 : 2.0;
          ctx.beginPath();
          ctx.moveTo(lx, laneY + 10);
          ctx.lineTo(lx, laneY - 10);
          if (lane.direction === 'left') {
            ctx.lineTo(lx - 7, laneY - 4);
          } else if (lane.direction === 'right') {
            ctx.lineTo(lx + 7, laneY - 4);
          } else if (lane.direction === 'uturn') {
            ctx.arc(lx - 5, laneY - 5, 5, 0, Math.PI, true);
          } else {
            ctx.moveTo(lx - 5, laneY - 4);
            ctx.lineTo(lx, laneY - 10);
            ctx.lineTo(lx + 5, laneY - 4);
          }
          ctx.stroke();
          if (lane.active) {
            ctx.fillStyle = primaryCol;
            ctx.fillRect(lx - 5, laneY + 14, 10, 2.5);
          }
        }
      }
      ctx.restore();
    }
  }

  private drawNavVectorArrow(
    ctx: Canvas2D,
    cx: number,
    cy: number,
    dir: 'straight' | 'left' | 'right' | 'uturn',
    color: string,
  ): void {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (dir === 'left') {
      ctx.moveTo(cx + 8, cy + 16);
      ctx.lineTo(cx + 8, cy - 2);
      ctx.lineTo(cx - 10, cy - 2);
      ctx.moveTo(cx - 2, cy - 10);
      ctx.lineTo(cx - 10, cy - 2);
      ctx.lineTo(cx - 2, cy + 6);
    } else if (dir === 'right') {
      ctx.moveTo(cx - 8, cy + 16);
      ctx.lineTo(cx - 8, cy - 2);
      ctx.lineTo(cx + 10, cy - 2);
      ctx.moveTo(cx + 2, cy - 10);
      ctx.lineTo(cx + 10, cy - 2);
      ctx.lineTo(cx + 2, cy + 6);
    } else if (dir === 'uturn') {
      ctx.moveTo(cx + 8, cy + 16);
      ctx.lineTo(cx + 8, cy - 4);
      ctx.arc(cx, cy - 4, 8, 0, Math.PI, true);
      ctx.lineTo(cx - 8, cy + 10);
      ctx.moveTo(cx - 14, cy + 4);
      ctx.lineTo(cx - 8, cy + 10);
      ctx.lineTo(cx - 2, cy + 4);
    } else {
      ctx.moveTo(cx, cy + 16);
      ctx.lineTo(cx, cy - 14);
      ctx.moveTo(cx - 8, cy - 6);
      ctx.lineTo(cx, cy - 14);
      ctx.lineTo(cx + 8, cy - 6);
    }
    ctx.stroke();
    ctx.restore();
  }

  public dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}
