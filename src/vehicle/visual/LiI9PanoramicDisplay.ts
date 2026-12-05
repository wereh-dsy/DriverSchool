import * as THREE from 'three';
import { drawNavigationBanner } from '../../ui/NavigationDisplay';
import { LANE_ASSIST_LABELS, LaneAssistMode } from '../control/LaneAssistState';
import type { InstrumentTelemetry } from './InstrumentCluster';
import { tpmsDisplayKey, tyrePressureReading, tyrePressureWarning } from './LuxuryVehicleStatusPage';
import { surfaceRounded } from './SurfaceVehicleGeometry';

const WIDTH = 1536, HEIGHT = 464;
const mapRect = { x: 324, y: 72, width: 692, height: 344 };
export const LI_I9_SCREEN = {
  width: .704, height: .213,
  cameraViewport: { x: mapRect.x / WIDTH, y: mapRect.y / HEIGHT, width: mapRect.width / WIDTH, height: mapRect.height / HEIGHT },
} as const;

const modes: Readonly<Record<string, string>> = { NORMAL: '标准', SPORT: '运动', ECO: '节能', SNOW: '雪地' };

/** Original i9 home screen. Uses one texture and the existing map, proximity and
 * vehicle telemetry. The right side stays independent when the camera takes over. */
export class LiI9PanoramicDisplay extends THREE.Group {
  private readonly canvas = document.createElement('canvas');
  private readonly texture: THREE.CanvasTexture;
  public readonly screen: THREE.Mesh;
  private elapsed = Infinity;
  private key = '';

  public constructor() {
    super();
    this.name = 'Li i9 29-inch panoramic screen';
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.screen = new THREE.Mesh(new THREE.PlaneGeometry(LI_I9_SCREEN.width, LI_I9_SCREEN.height),
      new THREE.MeshBasicMaterial({ map: this.texture, color: 0xf4f4f4, toneMapped: false }));
    this.screen.name = 'Li i9 active panoramic display';
    this.screen.position.z = .0096;
    const bezel = surfaceRounded('Li i9 bonded panoramic screen bezel', [.721, .229, .018], [0, 0, 0],
      new THREE.MeshStandardMaterial({ color: 0x101416, roughness: .30 }), .011);
    this.add(bezel, this.screen);
  }

  public update(telemetry: InstrumentTelemetry, dt: number): void {
    this.elapsed += dt;
    if (this.elapsed < .10) return;
    this.elapsed = 0;
    const data = telemetry.electricDisplay, ev = telemetry.ev, lamps = telemetry.indicators;
    const guidance = telemetry.sharedVehicle?.navigation.guidance;
    const tyres = telemetry.tpmsState ?? telemetry.sharedVehicle?.tpmsState;
    const speed = Math.round(Math.abs(telemetry.speedKmh));
    const power = Math.round(ev?.batteryPowerKw ?? 0), range = Math.round(ev?.estimatedRangeKm ?? 0);
    const soc = ev ? Math.round(ev.stateOfCharge * 100) : null;
    const trip = telemetry.trip?.tripA.distanceKm;
    const clock = data?.localTime;
    const night = (telemetry.ambientDaylight ?? 1) < .32;
    const nearest = data?.parking ? data.proximity.nearestDistanceM : null;
    const alerts = [lamps?.leftTurn ? '←' : '', lamps?.rightTurn ? '→' : '',
      lamps?.highBeam ? '远光' : lamps?.headlights ? '近光' : '',
      lamps?.parkingBrake ? '驻车' : lamps?.autoHold ? '自动驻车' : '',
      lamps?.cruise ? `巡航 ${Math.round(telemetry.cruiseTargetSpeedKmh ?? 0)}` : '',
      tyres?.warning ? '胎压' : lamps?.escActive ? '稳定控制' : ''].filter(Boolean).join('   ');
    const key = [telemetry.ignitionOn, telemetry.driveAvailable, telemetry.gear, telemetry.driveMode,
      speed, power, range, soc, clock, trip?.toFixed(1), alerts, night, guidance?.version, tpmsDisplayKey(tyres),
      data?.reverse, nearest?.toFixed(1), data?.map.version, data?.x.toFixed(1), data?.z.toFixed(1), data?.yaw.toFixed(2),
      data?.viewMetres.toFixed(0), telemetry.laneAssist?.version].join('|');
    if (this.key === key) return;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    this.key = key;
    const colors = night
      ? { base: '#191e20', panel: '#272e2e', quiet: '#adb9b5', ink: '#f3f2eb', accent: '#abceae', amber: '#e6b088' }
      : { base: '#eaece6', panel: '#f8f8f2', quiet: '#54635c', ink: '#152623', accent: '#356553', amber: '#9b5432' };
    const text = (value: string, x: number, y: number, size: number, color = colors.ink,
      weight = 500, align: CanvasTextAlign = 'left'): void => {
      ctx.fillStyle = color;
      ctx.font = `${weight} ${size}px "Microsoft YaHei UI", "Segoe UI", sans-serif`;
      ctx.textAlign = align;
      ctx.fillText(value, x, y);
    };
    const card = (x: number, y: number, w: number, h: number, color = colors.panel): void => {
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.roundRect(x, y, w, h, 20); ctx.fill();
    };
    ctx.fillStyle = telemetry.ignitionOn === false ? '#101416' : colors.base;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    this.texture.needsUpdate = true;
    if (telemetry.ignitionOn === false) return;

    const reverse = data?.reverse ?? telemetry.gear === 'R';
    text('驾驶', 28, 46, 23, colors.quiet, 600);
    text(reverse ? '后方影像' : '导航', mapRect.x + 2, 46, 23, colors.quiet, 600);
    text('车辆状态', 1044, 46, 23, colors.quiet, 600);
    if (clock) text(clock, 1505, 46, 24, colors.quiet, 600, 'right');
    card(20, 72, 284, 344);
    text(String(telemetry.gear), 48, 123, 35, colors.accent, 700);
    text(telemetry.driveAvailable ? (modes[telemetry.driveMode ?? ''] ?? '可行驶') : '未就绪', 277, 121, 20, colors.quiet, 500, 'right');
    text(String(speed), 42, 241, 112, colors.ink, 650);
    text('km/h', 272, 238, 21, colors.quiet, 500, 'right');
    ctx.fillStyle = colors.base;
    ctx.fillRect(45, 286, 234, 6);
    const fraction = Math.min(1, Math.abs(power) / (power < 0 ? 150 : 456));
    ctx.fillStyle = power < 0 ? colors.accent : colors.ink;
    ctx.fillRect(power < 0 ? 162 - fraction * 117 : 162, 286, fraction * 117, 6);
    text(`${power < 0 ? '回收' : '功率'}  ${Math.abs(power)} kW`, 45, 327, 24, colors.quiet);
    const lane = telemetry.laneAssist;
    const laneLabel = lane && lane.mode !== LaneAssistMode.OFF ? ` · ${LANE_ASSIST_LABELS[lane.mode]}` : '';
    text(alerts || `${telemetry.driveAvailable ? '可行驶' : '停车'}${laneLabel}`, 45, 384, 18, alerts ? colors.amber : colors.quiet);

    card(mapRect.x, mapRect.y, mapRect.width, mapRect.height, reverse ? '#24292a' : colors.panel);
    if (!reverse && data?.map.available) {
      ctx.save();
      ctx.beginPath(); ctx.roundRect(mapRect.x, mapRect.y, mapRect.width, mapRect.height, 20); ctx.clip();
      data.map.draw(ctx, mapRect, data.x, data.z, data.yaw, data.viewMetres);
      if (night) { ctx.fillStyle = '#17222470'; ctx.fillRect(mapRect.x, mapRect.y, mapRect.width, mapRect.height); }
      drawNavigationBanner(ctx, guidance, { x: 345, y: 89, width: 455, height: 100 });
      ctx.restore();
    } else if (!reverse) text('当前场地无导航地图', mapRect.x + mapRect.width / 2, 249, 28, colors.quiet, 500, 'center');
    if (nearest != null) text(`最近障碍物  ${nearest.toFixed(1)} m`, 672, 449, 19, colors.amber, 600, 'center');

    card(1036, 72, 480, 170);
    text('剩余续航', 1061, 116, 22, colors.quiet);
    text(ev ? `${range} km` : '—', 1059, 190, 64, colors.ink, 650);
    text(soc === null ? '—' : `${soc}%`, 1489, 168, 31, colors.accent, 650, 'right');
    ctx.fillStyle = colors.base; ctx.fillRect(1381, 183, 108, 6);
    ctx.fillStyle = colors.accent; ctx.fillRect(1381, 183, 108 * (soc ?? 0) / 100, 6);
    card(1036, 256, 480, 160);
    if (tyres?.available) {
      text('轮胎压力  kPa', 1061, 296, 22, colors.quiet);
      for (let index = 0; index < 4; index++) {
        const pressure = tyrePressureReading({ vehicleName: '', tpmsState: tyres }, index);
        const x = 1062 + 112 * index;
        text(['左前', '右前', '左后', '右后'][index]!, x, 337, 17, colors.quiet);
        text(pressure == null ? '—' : String(Math.round(pressure)), x, 379, 31,
          tyrePressureWarning({ vehicleName: '', tpmsState: tyres }, index) ? colors.amber : colors.ink, 650);
      }
    } else {
      text('本次行程', 1061, 307, 22, colors.quiet);
      text(trip == null ? '—' : `${trip.toFixed(1)} km`, 1060, 377, 43, colors.ink, 650);
    }
  }
}
