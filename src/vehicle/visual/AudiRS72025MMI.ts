import rs7VehicleArtwork from './assets/audi-rs7/mmi-car.png';
import type { VehicleAssetRegistry } from './VehicleAssetRegistry';
import * as T from 'three';
import { AdaptiveMapZoom } from '../../ui/LocalRoadMap';
import { drawNavigationBanner } from '../../ui/NavigationDisplay';
import { pressureText, tyrePressureReading, tyrePressureWarning } from './LuxuryVehicleStatusPage';
import { drawSurroundCameraViewportFrame, drawSurroundRadarWidget, surroundNearestLabel } from './SurroundViewDisplayHelper';
import type { InstrumentTelemetry } from './InstrumentCluster';
import type { DisplayClickAction } from './Cockpit';

const W = 1024, H = 600;
const modes = ['ECO', 'NORMAL', 'SPORT', 'SPORT_PLUS'] as const;
const names = ['efficiency', 'auto', 'RS 1', 'RS 2'] as const;
const tabs = ['导航', 'RS 监视器', '行程数据', 'Audi drive select'] as const;
const palette = {
  bg: '#06080c', card: '#121820', border: '#323a44', text: '#edf1f6', muted: '#8e9ba9',
  accent: '#e02838', carBody: '#69747e', carGlass: '#1a242d',
};
export const AUDI_RS7_CAMERA_VIEWPORT = { x: 25 / W, y: 85 / H, width: 670 / W, height: 410 / H };

/** Audi C8 10.1-inch MMI touch response adapter; map, proximity, camera and tyre readings stay with SharedVehicleData. */
export class AudiRS72025MMI {
  private readonly canvas = document.createElement('canvas');
  public readonly texture: T.CanvasTexture;
  public effectiveParking = false;
  private readonly zoom = new AdaptiveMapZoom();
  private page = 3;
  private carImage: CanvasImageSource | null = null;
  private disposed = false;
  public readonly ready: Promise<void>;
  private elapsed = Infinity;
  private powered = false;
  private lastStaticKey = '';
  public constructor(private readonly assets?: VehicleAssetRegistry) {
    this.canvas.width = 1536; this.canvas.height = 900;
    this.ready = typeof createImageBitmap === 'function' ? this.loadArtwork() : Promise.resolve();
    void this.ready.catch(() => {});
    this.texture = new T.CanvasTexture(this.canvas); this.texture.colorSpace = T.SRGBColorSpace;
    this.texture.anisotropy = 4; this.canvas.getContext('2d')?.fillRect(0, 0, W, H);
  }
  private async loadArtwork(): Promise<void> {
    const response = await fetch(new URL(rs7VehicleArtwork, document.baseURI).href, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('RS7 MMI artwork failed to load: ' + response.status);
    const bitmap = await createImageBitmap(await response.blob());
    if (this.disposed) { bitmap.close(); return; }
    this.carImage = this.assets ? this.assets.canvas('audi-rs7:mmi-car', bitmap.width, bitmap.height, c => c.drawImage(bitmap, 0, 0)) : bitmap;
    if (this.assets) bitmap.close(); this.elapsed = Infinity;
  }
  public disposeArtwork(): void {
    this.disposed = true;
    if (!this.assets && this.carImage && typeof ImageBitmap !== 'undefined' && this.carImage instanceof ImageBitmap) this.carImage.close();
    this.carImage = null;
  }
  public cyclePage(): boolean {
    if (!this.powered || this.effectiveParking) return false;
    this.page = (this.page + 1) % tabs.length; this.elapsed = Infinity; return true;
  }
  public click(uv: T.Vector2): DisplayClickAction {
    if (!this.powered || this.effectiveParking) return { consumed: false };
    let x = uv.x * W; const y = (1 - uv.y) * H;
    if (x < 90 && y >= 100 && y < 500) { this.page = Math.floor((y - 100) / 100); this.elapsed = Infinity; return { consumed: true }; }
    x = (x - 90) / .91;
    if (this.page === 3 && y >= 150 && y <= 456) {
      const mode = x < 340 ? modes[Math.floor((y - 150) / 76)] : undefined;
      if (mode) return { consumed: true, driveMode: mode };
    }
    return { consumed: false };
  }
  public update(t: InstrumentTelemetry, dt: number): void {
    const on = t.ignitionOn ?? t.engineRunning ?? false;
    const sv = t.sharedVehicle?.surroundView;
    const parking = on && (sv?.supported ? sv.active : String(t.gear).startsWith('R'));
    this.elapsed += Math.max(0, dt);
    if (this.elapsed < .1 && on === this.powered && parking === this.effectiveParking) return;
    if (on && !parking && this.page === 3) {
      const key = String(t.driveMode) + '|' + String(!!this.carImage);
      if (key === this.lastStaticKey && this.powered === on && !this.effectiveParking) return;
      this.lastStaticKey = key;
    } else this.lastStaticKey = '';
    const elapsed = Number.isFinite(this.elapsed) ? this.elapsed : .1;
    this.elapsed = 0; this.powered = on; this.effectiveParking = parking;
    const c = this.canvas.getContext('2d'); if (!c) return;
    c.setTransform(1.5, 0, 0, 1.5, 0, 0);
    const bg = c.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#07090d'); bg.addColorStop(1, '#020305');
    c.fillStyle = bg; c.fillRect(0, 0, W, H); this.texture.needsUpdate = true;
    if (!on) return;

    const text = (label: string, x: number, y: number, size = 26, color = palette.text, align: CanvasTextAlign = 'left', weight = 500) => {
      c.fillStyle = color; c.font = `${weight} ${size}px "Bahnschrift", "Segoe UI", "Microsoft YaHei", sans-serif`;
      c.textBaseline = 'middle'; c.textAlign = align; c.fillText(label, x, y);
    };
    const card = (x: number, y: number, w: number, h: number) => {
      const gradient = c.createLinearGradient(0, y, 0, y + h); gradient.addColorStop(0, '#192029'); gradient.addColorStop(1, '#0b1016');
      c.fillStyle = gradient; c.strokeStyle = palette.border; c.lineWidth = 1; c.beginPath(); c.roundRect(x, y, w, h, 6); c.fill(); c.stroke();
    };

    // Signature Audi MMI crimson-red top accent glow bar.
    const topGlow = c.createLinearGradient(96, 12, 996, 12);
    topGlow.addColorStop(0, '#e32436'); topGlow.addColorStop(.55, '#a81c2b'); topGlow.addColorStop(1, '#3b1018');
    c.fillStyle = topGlow; c.fillRect(96, 12, 904, 3);
    text(parking ? '驻车辅助 · 360° 全景影像' : this.page === 3 ? '车辆' : tabs[this.page]!, 114, 42, 20, '#e83344', 'left', 600);
    text('Audi MMI · RS 7', 996, 42, 17, '#a7aeb6', 'right');
    c.fillStyle = '#242b34'; c.fillRect(96, 66, 904, 1);

    c.save(); if (!parking) { c.translate(90, 0); c.scale(.91, 1); }
    if (parking) {
      drawSurroundCameraViewportFrame(c, 25, 85, 670, 410, true, sv?.cameraAngle, palette);
      card(714, 85, 285, 410);
      drawSurroundRadarWidget(c, 856, 275, .88, t.sharedVehicle?.parking, undefined, palette);
      text(surroundNearestLabel(sv?.nearestDistanceM ?? t.sharedVehicle?.parking.nearestDistanceM,
        t.sharedVehicle?.parking.active ?? false), 856, 462, 21, palette.muted, 'center');
    } else if (this.page === 0) {
      card(24, 84, 730, 410); card(771, 84, 229, 410);
      const nav = t.sharedVehicle?.navigation;
      if (nav?.map.available) {
        const range = Math.max(300, this.zoom.update(elapsed, Math.abs(t.speedKmh) / 3.6, nav.complexity, String(t.gear)[0]!) * 2);
        c.save(); c.beginPath(); c.rect(25, 85, 728, 408); c.clip();
        nav.map.draw(c, { x: 25, y: 85, width: 728, height: 408 }, nav.pose.x, nav.pose.z, nav.pose.yaw, range);
        drawNavigationBanner(c, nav.guidance, { x: 40, y: 100, width: 520, height: 98 }); c.restore();
      } else { text('本场地暂无导航地图', 389, 285, 28, palette.muted, 'center'); }
      text('当前道路', 792, 124, 21, palette.muted);
      const road = nav?.roadName || '—'; text(road.length > 8 ? road.slice(0, 8) + '…' : road, 792, 174, 23);
      text('道路限速', 792, 252, 21, palette.muted);
      text(nav?.speedLimit == null ? '—' : Math.round(nav.speedLimit) + ' km/h', 792, 298, 27);
      text('预计续航', 792, 388, 21, palette.muted); text(t.fuelRangeKm == null ? '—' : Math.round(t.fuelRangeKm) + ' km', 792, 438, 27);
    } else if (this.page === 1) {
      card(24, 84, 460, 440); card(504, 84, 496, 440);
      text('RS 性能监视器', 47, 118, 24, palette.text, 'left', 600);
      const p = t.icePerformance;
      const rows: ReadonlyArray<[string, string]> = [
        ['冷却液温度', t.coolantTemperatureC == null ? '—' : Math.round(t.coolantTemperatureC) + ' °C'],
        ['变速箱油温', t.transmissionTemperatureC == null ? '—' : Math.round(t.transmissionTemperatureC) + ' °C'],
        ['涡轮增压', p?.boostPressureBar == null ? '—' : p.boostPressureBar.toFixed(2) + ' bar'],
        ['输出功率 / 扭矩', p ? `${Math.round(Math.max(0, p.shaftPowerW) / 1000)} kW · ${Math.round(Math.max(0, p.netTorqueNm))} N·m` : '—'],
        ['空气悬架模式', names[modes.indexOf(t.driveMode as typeof modes[number])] ?? 'auto'],
      ];
      for (const [i, [label, value]] of rows.entries()) {
        text(label, 47, 184 + i * 64, 20, palette.muted);
        text(value, 460, 184 + i * 64, 21, palette.text, 'right', 600);
        c.fillStyle = '#202731'; c.fillRect(47, 214 + i * 64, 413, 1);
      }
      text('轮胎压力监控 · kPa', 529, 118, 24, palette.text, 'left', 600);
      const status = { vehicleName: 'RS 7', tpmsState: t.tpmsState ?? t.sharedVehicle?.tpmsState, tyres: t.tyres };
      drawSurroundRadarWidget(c, 751, 312, .67, undefined, undefined, palette);
      for (const [i, name] of ['左前', '右前', '左后', '右后'].entries()) {
        const x = i % 2 ? 904 : 598, y = i < 2 ? 236 : 415;
        text(name, x, y - 26, 18, palette.muted, 'center');
        text(pressureText(tyrePressureReading(status, i)), x, y + 14, 34,
          tyrePressureWarning(status, i) ? '#ffbd67' : palette.text, 'center', 600);
      }
    } else if (this.page === 2) {
      const trip = t.trip?.tripA;
      for (const [i, [label, value]] of [
        ['行程 A', trip ? trip.distanceKm.toFixed(2) + ' km' : '—'],
        ['平均车速', trip?.averageSpeedKmh == null ? '—' : trip.averageSpeedKmh.toFixed(1) + ' km/h'],
        ['平均油耗', trip?.averageFuelConsumptionLPer100km == null ? '—' : trip.averageFuelConsumptionLPer100km.toFixed(1) + ' L/100km'],
      ].entries()) {
        const x = 24 + i * 330; card(x, 100, 312, 283); text(label!, x + 22, 154, 24, palette.muted);
        text(value!, x + 22, 262, 34, palette.text, 'left', 600);
      }
      text(t.trip ? `总里程  ${t.trip.totalDistanceKm.toFixed(1)} km` : '总里程  —', 47, 449, 26, palette.muted);
    } else {
      // Faithful Audi drive select screen (matching rs7-2025-cockpit.jpg).
      text('Audi drive select', 27, 106, 28, palette.text, 'left', 600);
      for (const [i, mode] of modes.entries()) {
        const y = 150 + i * 76, active = t.driveMode === mode;
        if (active) {
          const g = c.createLinearGradient(24, 0, 340, 0);
          g.addColorStop(0, '#c22031'); g.addColorStop(.75, '#4b111c'); g.addColorStop(1, '#120b0f');
          c.fillStyle = g; c.fillRect(24, y, 316, 64);
          c.fillStyle = '#f03445'; c.fillRect(24, y, 4, 64);
        }
        text(names[i]!, 48, y + 32, 29, active ? '#ffffff' : palette.muted, 'left', active ? 600 : 500);
        c.fillStyle = '#2d343e'; c.fillRect(24, y + 65, 316, 1);
      }
      // Studio reflection floor glow under the RS 7 vehicle graphic.
      const floorGlow = c.createRadialGradient(670, 440, 30, 670, 440, 290);
      floorGlow.addColorStop(0, 'rgba(130,150,175,0.22)'); floorGlow.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = floorGlow; c.fillRect(346, 310, 650, 220);
      if (this.carImage) {
        c.save(); c.globalAlpha = .98; c.drawImage(this.carImage, 346, 186, 650, 320); c.restore();
      }
      // Subtle RS1 / RS2 profile badge strip on top-right (as seen in rs7-2025-cockpit.jpg).
      for (const [idx, lbl] of ['RS 1', 'RS 2'].entries()) {
        const bx = 860, by = 152 + idx * 48, isSel = (idx === 0 && t.driveMode === 'SPORT') || (idx === 1 && t.driveMode === 'SPORT_PLUS');
        c.fillStyle = isSel ? '#2b1218' : '#11161d'; c.strokeStyle = isSel ? '#df2a3b' : '#2f3742'; c.lineWidth = 1.5;
        c.beginPath(); c.roundRect(bx, by, 118, 36, 5); c.fill(); c.stroke();
        c.fillStyle = '#d92232'; c.beginPath(); c.moveTo(bx + 14, by + 10); c.lineTo(bx + 24, by + 10); c.lineTo(bx + 19, by + 26); c.lineTo(bx + 9, by + 26); c.closePath(); c.fill();
        text(lbl, bx + 34, by + 19, 18, isSel ? '#ffffff' : '#9ca6b2', 'left', 600);
      }
    }
    c.restore();

    if (parking) text('注意观察车辆周围环境', W / 2, 560, 24, palette.muted, 'center');
    else {
      c.strokeStyle = '#38404a'; c.lineWidth = 1; c.beginPath(); c.moveTo(89, 78); c.lineTo(89, 558); c.stroke();
      for (let i = 0; i < 4; i++) {
        const y = 140 + i * 100, active = i === this.page;
        if (active) {
          const g = c.createLinearGradient(0, y, 76, y); g.addColorStop(0, '#851825'); g.addColorStop(1, '#260a10');
          c.fillStyle = g; c.fillRect(0, y - 38, 76, 76);
          c.fillStyle = '#f03042'; c.fillRect(0, y - 38, 4, 76);
        }
        c.strokeStyle = active ? '#f2efe9' : '#959ca4'; c.lineWidth = 2.4; c.lineJoin = 'round'; c.beginPath();
        if (i === 0) { c.moveTo(25, y + 15); c.lineTo(39, y - 17); c.lineTo(54, y + 15); c.lineTo(39, y + 7); c.closePath(); }
        else if (i === 1 || i === 3) {
          c.moveTo(20, y + 12); c.lineTo(20, y - 1); c.lineTo(26, y - 8); c.lineTo(31, y - 19); c.lineTo(48, y - 19); c.lineTo(54, y - 8); c.lineTo(59, y - 1); c.lineTo(59, y + 12); c.closePath();
          c.moveTo(27, y - 7); c.lineTo(52, y - 7); c.moveTo(26, y + 4); c.lineTo(32, y + 4); c.moveTo(47, y + 4); c.lineTo(53, y + 4);
        } else { c.rect(24, y - 19, 30, 37); for (let j = 0; j < 3; j++) { c.moveTo(30, y - 9 + j * 9); c.lineTo(48, y - 9 + j * 9); } }
        c.stroke();
        if (i === 3) { c.strokeStyle = '#e02838'; c.beginPath(); c.moveTo(24, y + 21); c.lineTo(54, y + 21); c.stroke(); }
      }
    }
  }
}
