import * as T from 'three';
import type { InstrumentClusterConfig, InstrumentTelemetry } from './InstrumentCluster';

const WIDTH = 1140, HEIGHT = 480;
const MODE_LABELS: Partial<Record<NonNullable<InstrumentTelemetry['driveMode']>, string>> = {
  NORMAL: '舒适', SPORT: '运动', ECO: '经济', SNOW: '雪地',
};

const DAY = { top: '#e9f4fb', bottom: '#b7cfe3', ink: '#203951', muted: '#506c85', secondary: '#276296',
  glass: '#8ab5d4', shell: '#436989', rail: '#246bbe', ribbon: 'rgba(82,156,225,.26)', line: 'rgba(61,100,142,.24)' };
const NIGHT = { top: '#18273a', bottom: '#07111f', ink: '#e3f1fc', muted: '#95adc7', secondary: '#83c5f0',
  glass: '#6386a4', shell: '#2c465f', rail: '#74befd', ribbon: 'rgba(56,120,215,.20)', line: 'rgba(144,187,222,.24)' };
const read = (value: number | null | undefined, digits = 0): string =>
  typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—';

/** Reference-style light/dark cockpit presentation backed by live game telemetry. */
export class HongqiH9Instruments extends T.Group {
  private readonly canvas = document.createElement('canvas');
  private readonly texture: T.CanvasTexture;
  private readonly material: T.MeshBasicMaterial;
  private elapsed = Infinity;
  private paintKey = '';
  private on = false;
  private night = false;
  private rpm = 0;
  private brightness = .86;

  public constructor(private readonly config: InstrumentClusterConfig) {
    super();
    this.canvas.width = WIDTH; this.canvas.height = HEIGHT;
    this.texture = new T.CanvasTexture(this.canvas);
    this.texture.colorSpace = T.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.material = new T.MeshBasicMaterial({ map: this.texture, toneMapped: false, fog: false });
    const display = new T.Mesh(new T.PlaneGeometry(.288, .1213), this.material);
    display.name = 'H9 12.3-inch digital instruments'; this.add(display);
    this.update({ rpm: 0, speedKmh: 0, gear: 'P', ignitionOn: false }, 0);
  }

  public update(t: InstrumentTelemetry, dt: number): void {
    const on = t.ignitionOn ?? t.engineRunning ?? false;
    const daylight = t.ambientDaylight ?? 1;
    const night = daylight < (this.night ? .41 : .32);
    const step = Math.max(0, dt);
    this.rpm = on ? T.MathUtils.damp(this.rpm, Number.isFinite(t.rpm) ? Math.max(0, t.rpm) : 0, this.config.needleResponse, step) : 0;
    this.brightness = T.MathUtils.damp(this.brightness, on ? night ? .65 : .94 : .53, 7, step);
    this.material.color.setScalar(this.brightness);
    this.elapsed += dt;
    if (this.elapsed < 1 / 18 && on === this.on && night === this.night) return;
    this.elapsed = 0; this.on = on; this.night = night;

    const indicators = t.indicators;
    const trip = t.trip?.tripA;
    const lane = t.sharedVehicle?.laneObservation;
    const running = t.driveAvailable ?? t.engineRunning ?? false;
    const autoStop = t.startStopState?.state === 'AUTO_STOPPED';
    const lamps: readonly (readonly [boolean | undefined, string, string])[] = [
      [indicators?.leftTurn, '◀', '#1f9f68'], [indicators?.positionLights, '小灯', '#269e78'],
      [indicators?.highBeam, '远光', '#247ccd'], [indicators?.headlights && !indicators.highBeam, '近光', '#269e78'],
      [indicators?.parkingBrake, 'Ⓟ', '#d74950'], [indicators?.autoHold, 'HOLD', '#269e78'],
      [indicators?.cruise, '巡航', '#278b72'], [indicators?.absWarning, 'ABS', '#af690f'],
      [indicators?.escActive || indicators?.tcsActive, 'ESC', '#af690f'], [indicators?.tcsOff || indicators?.escOff, 'ESC OFF', '#af690f'],
      [indicators?.engineWarning, '发动机', '#ad6513'], [indicators?.batteryWarning, '电瓶', '#d74950'],
      [t.tpmsState?.warning, '胎压', '#ad6513'], [indicators?.rightTurn, '▶', '#1f9f68'],
    ];
    const cruise = indicators?.cruise ? t.cruiseTargetSpeedKmh : undefined;
    const steeringState = t.sharedVehicle?.lateralAssist;
    const key = on ? [night, read(Math.abs(t.speedKmh)), read(this.rpm / 1000, 1), Math.round(this.rpm / 55),
      t.gear, t.driveMode, running, autoStop, read(t.fuelLevel, 2), read(t.coolantTemperatureC), read(t.fuelRangeKm),
      read(t.trip?.totalDistanceKm, 1), read(trip?.distanceKm, 1), read(trip?.averageFuelConsumptionLPer100km, 1),
      Math.floor((trip?.operatingTimeSeconds ?? 0) / 60), read(t.outsideTemperatureC), read(cruise),
      lane?.valid, read(lane?.lateralOffset, 1), read(lane?.headingError, 2), steeringState?.correctingSide,
      lamps.map(([active]) => Number(!!active)).join('')].join('|') : 'off';
    if (this.paintKey === key) return;
    this.paintKey = key;
    const c = this.canvas.getContext('2d');
    if (!c) return;
    this.texture.needsUpdate = true;
    c.fillStyle = '#070b11'; c.fillRect(0, 0, WIDTH, HEIGHT);
    if (!on) return;

    const palette = night ? NIGHT : DAY;
    const ground = c.createLinearGradient(0, 0, 0, HEIGHT);
    ground.addColorStop(0, palette.top); ground.addColorStop(1, palette.bottom);
    c.fillStyle = ground; c.fillRect(0, 0, WIDTH, HEIGHT);
    const halo = c.createRadialGradient(570, 264, 42, 570, 264, 305);
    halo.addColorStop(0, night ? 'rgba(60,104,159,.22)' : 'rgba(255,255,255,.63)');
    halo.addColorStop(1, 'rgba(143,189,226,0)');
    c.fillStyle = halo; c.fillRect(267, 53, 606, 350);
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const text = (label: string, x: number, y: number, size: number, color = palette.ink) => {
      c.font = `${size > 32 ? 600 : 400} ${size}px "Segoe UI", "Microsoft YaHei", sans-serif`;
      c.fillStyle = color; c.fillText(label, x, y);
    };
    const mode = t.driveMode ?? 'NORMAL';
    const accent = mode === 'SPORT' ? (night ? '#ff9997' : '#b44454') : mode === 'ECO' ? (night ? '#94dec4' : '#20886d') : palette.secondary;
    c.strokeStyle = palette.line; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(58, 63); c.lineTo(1082, 63); c.stroke();
    text(MODE_LABELS[mode] ?? mode, 570, 37, 25, accent);
    if (running || autoStop) text(autoStop ? 'AUTO STOP' : 'READY', 426, 111, 18, night ? '#83d8b0' : '#278a70');
    text(read(Math.abs(t.speedKmh)), 570, 121, 94);
    text('km/h', 570, 179, 22, palette.muted);
    c.strokeStyle = accent; c.lineWidth = 2; c.beginPath(); c.roundRect(658, 102, 67, 39, 10); c.stroke();
    text(String(t.gear), 691, 121, 24, accent);

    // The luminous shape is gauge artwork. It responds to logical lane data when a lane is available.
    const lateral = lane?.valid ? T.MathUtils.clamp(lane.lateralOffset * 23, -24, 24) : 0;
    const heading = lane?.valid ? T.MathUtils.clamp(lane.headingError * 95, -23, 23) : 0;
    for (const sign of [-1, 1]) {
      const start = 570 + sign * 64 - heading, end = 570 + sign * 210 - lateral;
      const active = sign < 0 ? steeringState?.correctingSide === 'left' : steeringState?.correctingSide === 'right';
      const glow = c.createLinearGradient(0, 208, 0, 372);
      glow.addColorStop(0, 'rgba(110,166,225,0)'); glow.addColorStop(1, palette.ribbon);
      c.fillStyle = glow; c.beginPath(); c.moveTo(start, 214);
      c.bezierCurveTo(start + sign * 12, 260, end - sign * 40, 329, end - sign * 22, 372);
      c.lineTo(end + sign * 52, 363); c.quadraticCurveTo(end - sign * 64, 291, start + sign * 10, 214); c.fill();
      c.strokeStyle = active ? '#e3a052' : palette.rail; c.globalAlpha = lane?.valid ? .72 : .44;
      c.lineWidth = 3.2; c.beginPath(); c.moveTo(start, 217);
      c.bezierCurveTo(start + sign * 15, 279, end - sign * 52, 329, end, 368); c.stroke(); c.globalAlpha = 1;
    }
    c.save(); c.translate(570, 290);
    c.fillStyle = night ? 'rgba(0,0,0,.32)' : 'rgba(50,95,141,.17)';
    c.beginPath(); c.ellipse(0, 22, 31, 48, 0, 0, Math.PI * 2); c.fill();
    const paint = c.createLinearGradient(-25, -45, 26, 42);
    paint.addColorStop(0, palette.glass); paint.addColorStop(.53, palette.shell); paint.addColorStop(1, palette.ink);
    c.fillStyle = paint; c.beginPath();
    c.moveTo(-14, -55); c.quadraticCurveTo(0, -61, 14, -55); c.quadraticCurveTo(22, -52, 22, -34);
    c.lineTo(23, 41); c.quadraticCurveTo(20, 56, 0, 57); c.quadraticCurveTo(-22, 56, -23, 41);
    c.lineTo(-22, -34); c.quadraticCurveTo(-22, -51, -14, -55); c.fill();
    c.fillStyle = '#283a50'; c.beginPath(); c.roundRect(-15, -28, 30, 49, 8); c.fill();
    c.strokeStyle = '#b0c4d6'; c.lineWidth = 1.3; c.beginPath(); c.moveTo(-14, 24); c.quadraticCurveTo(0, 29, 14, 24); c.stroke();
    c.restore();

    text('小计行程', 196, 170, 25);
    text(read(trip?.distanceKm, 1), 140, 218, 35, palette.secondary); text('km', 140, 248, 17, palette.muted);
    text(read(trip?.averageFuelConsumptionLPer100km, 1), 246, 218, 35, palette.secondary);
    text('L/100 km', 246, 248, 17, palette.muted);
    const minutes = trip ? Math.floor(trip.operatingTimeSeconds / 60) : undefined;
    text(minutes === undefined ? '—' : `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`, 196, 291, 19, palette.muted);
    text(cruise === undefined ? '续航里程' : '巡航设定', 943, 170, 25);
    const distanceOrSpeed = read(cruise ?? t.fuelRangeKm);
    text(distanceOrSpeed === '—' ? distanceOrSpeed : `${distanceOrSpeed} ${cruise === undefined ? 'km' : 'km/h'}`, 943, 217, 39, palette.secondary);
    text(`总里程  ${read(t.trip?.totalDistanceKm, 1)} km`, 943, 262, 18, palette.muted);
    if (t.outsideTemperatureC !== undefined) text(`外温  ${read(t.outsideTemperatureC)} °C`, 943, 289, 18, palette.muted);

    const gauge = (x: number, width: number, label: string, value: number | undefined, fraction: number, high: string, low: string) => {
      c.fillStyle = palette.line; c.fillRect(x, 414, width, 4);
      if (value !== undefined && Number.isFinite(value)) {
        c.fillStyle = palette.rail; c.fillRect(x, 414, width * T.MathUtils.clamp(fraction, 0, 1), 4);
      }
      text(low, x, 436, 16, palette.muted); text(high, x + width, 436, 16, palette.muted);
      text(label, x + width / 2, 391, 18, palette.muted);
    };
    gauge(90, 233, `水温  ${read(t.coolantTemperatureC)} °C`, t.coolantTemperatureC,
      ((t.coolantTemperatureC ?? 50) - 50) / 80, '130', '50');
    const fuel = read(t.fuelLevel === undefined ? undefined : t.fuelLevel * 100);
    gauge(817, 233, `燃油  ${fuel === '—' ? fuel : `${fuel}%`}`, t.fuelLevel,
      t.fuelLevel ?? 0, 'F', 'E');
    text(read(this.rpm / 1000, 1), 570, 398, 32, this.rpm >= this.config.redlineRPM ? '#d74e62' : accent);
    text('×1000 r/min', 570, 428, 16, palette.muted);
    c.fillStyle = palette.line; c.fillRect(444, 452, 252, 3);
    c.fillStyle = this.rpm >= this.config.redlineRPM ? '#d74e62' : accent;
    c.fillRect(444, 452, 252 * T.MathUtils.clamp(this.rpm / this.config.maximumRPM, 0, 1), 3);
    const activeLamps = lamps.filter(([active]) => active);
    for (let i = 0; i < activeLamps.length; i++) {
      const [, label, color] = activeLamps[i]!;
      const x = i < 6 ? 73 + i * 62 : 757 + (i - 6) * 45;
      text(label, x, 37, 18, color);
    }
  }
}
