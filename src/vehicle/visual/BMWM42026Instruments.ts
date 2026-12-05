import * as T from 'three';
import { drawCompactNavigationGuidance } from '../../ui/NavigationDisplay';
import { drawBMWM4Glyphs } from './BMWM42026InstrumentGlyphs';
import { WHEEL_IDS } from '../physics/WheelContact';
import { pressureText, tpmsDisplayKey, tyrePressureReading, tyrePressureWarning } from './LuxuryVehicleStatusPage';
import type { InstrumentClusterConfig, InstrumentTelemetry } from './InstrumentCluster';

export const BMW_M4_INSTRUMENT_SIZE = { width: .295, height: .120 } as const;
const width = 1280;
const height = 488;
const font = 'Bahnschrift, "Segoe UI", "Microsoft YaHei", sans-serif';
const white = '#edf2fa';
const muted = '#8996ac';
const blue = '#7ba5ed';
const red = '#ff565e';
const rpmLabels = [0, 1, 2, 3, 4, 5, 6, 7, 8];
const speedLabels = [0, 30, 60, 90, 120, 150, 210, 270, 330];

type Pixel = readonly [number, number];
type DialText = (value: string, x: number, y: number, size: number, color?: string,
  weight?: number, align?: CanvasTextAlign) => void;
function gaugeVertex(t: number, right: boolean, sport: boolean): Pixel {
  const k = .57;
  const x = t < k ? T.MathUtils.lerp(262, 143, t / k) : T.MathUtils.lerp(143, 224, (t - k) / (1 - k));
  const lateral = sport ? T.MathUtils.lerp(width / 2, x, .53) : x;
  return [right ? width - lateral : lateral, 378 - t * 270];
}

function trace(c: CanvasRenderingContext2D, points: readonly Pixel[], color: string | CanvasGradient, lineWidth: number): void {
  const [first, ...rest] = points;
  c.beginPath();
  c.moveTo(...first!);
  for (const p of rest) c.lineTo(...p);
  c.lineWidth = lineWidth;
  c.strokeStyle = color;
  c.stroke();
}

function fillShape(c: CanvasRenderingContext2D, points: readonly Pixel[], color: string | CanvasGradient): void {
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(...points[0]!);
  for (const point of points.slice(1)) c.lineTo(...point);
  c.closePath();
  c.fill();
}

function drawPerformanceView(c: CanvasRenderingContext2D, text: DialText, config: InstrumentClusterConfig,
  t: InstrumentTelemetry, speed: number, rpm: number, gear: string, gearMode: string, shiftOn: number): void {
  const fraction = (value: number) => T.MathUtils.clamp(value / config.maximumRPM, 0, 1);
  const tach = (value: number, inside = false): Pixel => {
    const n = fraction(value);
    return [820 + 227 * n - (inside ? 78 - 34 * n : 0), 370 - 254 * n];
  };
  const field = c.createLinearGradient(0, 118, 0, 367);
  field.addColorStop(0, '#102038');
  field.addColorStop(.5, '#0b1524');
  field.addColorStop(1, '#142b45');
  fillShape(c, [[532, 135], [790, 135], [866, 226], [766, 351], [524, 351], [461, 259]], field);
  fillShape(c, [[507, 190], [836, 190], [861, 225], [824, 271], [470, 271]], '#070b12');
  trace(c, [[528, 135], [496, 189], [472, 228]], '#264e76', 2.5);
  trace(c, [[524, 356], [541, 373], [617, 373]], '#347fb6', 3.5);

  const band = (start: number, end: number, color: string | CanvasGradient) =>
    fillShape(c, [tach(start, true), tach(start), tach(end), tach(end, true)], color);
  const redline = config.redlineRPM;
  const rpmTint = c.createLinearGradient(800, 369, 1040, 115);
  rpmTint.addColorStop(0, '#322133');
  rpmTint.addColorStop(.6, '#8b3347');
  rpmTint.addColorStop(1, '#ff485b');
  band(0, config.maximumRPM, '#1e121b');
  band(0, rpm, rpmTint);
  band(redline, config.maximumRPM, rpm >= redline ? '#d6344a' : '#64202c');
  trace(c, [tach(0), tach(config.maximumRPM)], '#b03846', 3.5);
  trace(c, [tach(redline), tach(config.maximumRPM)], '#ff5665', 5);
  trace(c, [[664, 371], tach(0, true), tach(0)], '#8b303d', 3.5);
  trace(c, [tach(rpm, true), tach(rpm)], white, 4);
  trace(c, [[943, 116], tach(config.maximumRPM)], '#984455', 2);
  text('×1000 rpm', 1029, 91, 18, '#ac7582', 550, 'right');
  for (const label of rpmLabels) {
    const [x, y] = tach(label * 1000);
    trace(c, [[x - 17, y], [x - 5, y]], '#d76472', 2);
    drawBMWM4Glyphs(c, String(label), x + 14, y, 18, Math.abs(rpm - label * 1000) < 485 ? white : '#a36875', 'left');
  }
  for (let i = 0; i < 8; i++) {
    const x = 522 + i * 32;
    fillShape(c, [[x, 71], [x + 26, 71], [x + 22, 79], [x - 4, 79]],
      i >= shiftOn ? '#1b2330' : i < 4 ? '#75b4e9' : i < 6 ? '#ffca78' : '#ff4e61');
  }
  text('M2   SPORT PLUS', 658, 161, 23, '#acc8e6', 650);
  drawBMWM4Glyphs(c, gear, 658, 229, 70, white);
  if (gearMode) text(gearMode, 712, 247, 21, '#a8b9cc', 620);
  drawBMWM4Glyphs(c, String(speed), 657, 305, 43, white);
  text('km/h', 657, 337, 18, '#819cbb');

  const status = { vehicleName: 'M4', tpmsState: t.tpmsState ?? t.sharedVehicle?.tpmsState, tyres: t.tyres };
  const carX = 337;
  text('轮胎压力', carX, 150, 20, '#90a7c1');
  fillShape(c, [[carX - 14, 182], [carX + 14, 182], [carX + 22, 197], [carX + 22, 289],
    [carX + 14, 306], [carX - 14, 306], [carX - 22, 289], [carX - 22, 197]], '#203958');
  fillShape(c, [[carX - 13, 209], [carX + 13, 209], [carX + 13, 270], [carX - 13, 270]], '#101a2c');
  trace(c, [[carX - 13, 226], [carX + 13, 226]], '#2d4e70', 2);
  for (const [i, name] of WHEEL_IDS.entries()) {
    const side = i % 2 ? 1 : -1;
    const y = i < 2 ? 199 : 291;
    const x = carX + side * 70;
    const warning = tyrePressureWarning(status, i);
    c.fillStyle = warning ? '#db9b62' : '#37618a';
    c.fillRect(carX + (side < 0 ? -28 : 21), y - 9, 7, 18);
    drawBMWM4Glyphs(c, pressureText(tyrePressureReading(status, i)), x, y - 3, 19, warning ? '#ffc483' : white);
    const sensor = status.tpmsState?.[name];
    const temperature = sensor?.valid ? sensor.temperatureC : undefined;
    text(temperature == null ? 'kPa' : `kPa  ·  ${temperature}°`, x, y + 18, 15, '#798ea8');
  }
}

/** M-specific game artwork over shared instrument telemetry. */
export class BMWM42026Instruments extends T.Group {
  public readonly canvas = document.createElement('canvas');
  public readonly texture: T.CanvasTexture;
  private readonly material: T.MeshBasicMaterial;
  private lastKey = '';
  private elapsed = Infinity;
  private indicatedRPM = 0;
  private lit = false;

  public constructor(private readonly config: InstrumentClusterConfig) {
    super();
    this.name = 'M4 digital M instrument cluster';
    this.canvas.width = width;
    this.canvas.height = height;
    this.texture = new T.CanvasTexture(this.canvas);
    this.texture.colorSpace = T.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.material = new T.MeshBasicMaterial({ map: this.texture, color: 0xffffff, toneMapped: false });
    const panel = new T.Mesh(new T.PlaneGeometry(BMW_M4_INSTRUMENT_SIZE.width, BMW_M4_INSTRUMENT_SIZE.height), this.material);
    panel.name = 'M4 live instrument face';
    panel.position.z = .003;
    this.add(panel);
    this.update({ speedKmh: 0, rpm: 0, gear: 'P', ignitionOn: false });
  }

  public update(t: InstrumentTelemetry, dt = 1 / 60): void {
    const operational = t.ignitionOn ?? t.engineRunning ?? true;
    this.indicatedRPM = operational ? T.MathUtils.damp(this.indicatedRPM, Math.max(0, t.rpm), this.config.needleResponse, dt) : 0;
    this.elapsed += dt;
    if (this.lastKey && operational === this.lit && (this.elapsed < 1 / 18 || !operational)) return;
    this.elapsed = 0;
    this.lit = operational;
    const c = this.canvas.getContext('2d');
    if (!c) return;
    const daylight = T.MathUtils.clamp(t.ambientDaylight ?? 1, 0, 1);
    this.material.color.setScalar(.72 + daylight * .28);
    const gear = String(t.gear);
    const speed = Math.round(Math.abs(t.speedKmh));
    const rpm = Math.round(this.indicatedRPM / 35) * 35;
    const sport = t.driveMode === 'SPORT';
    const nav = t.sharedVehicle?.navigation?.guidance;
    const lamps = t.indicators;
    const signals = Number(!!lamps?.leftTurn) | Number(!!lamps?.rightTurn) << 1 | Number(!!lamps?.parkingBrake) << 2 |
      Number(!!lamps?.headlights) << 3 | Number(!!lamps?.highBeam) << 4 | Number(!!lamps?.tcsActive) << 5 |
      Number(!!lamps?.cruise) << 6 | Number(!!lamps?.engineWarning) << 7 | Number(!!lamps?.absWarning) << 8;
    const performance = t.driveMode === 'SPORT_PLUS';
    const tpms = t.tpmsState ?? t.sharedVehicle?.tpmsState;
    const tyreKey = performance ? `${tpmsDisplayKey(tpms, t.tyres)}|${WHEEL_IDS.map(id => tpms?.[id].temperatureC).join(',')}` : '';
    const key = `${operational}|${gear}|${speed}|${rpm}|${t.driveMode}|${signals}|${t.fuelLevel?.toFixed(2)}|${t.fuelRangeKm?.toFixed(0)}|${t.coolantTemperatureC?.toFixed(0)}|${t.outsideTemperatureC?.toFixed(0)}|${nav?.version}|${tyreKey}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    c.fillStyle = '#05070b';
    c.fillRect(0, 0, width, height);
    this.texture.needsUpdate = true;
    if (!operational) return;
    const text: DialText = (value, x, y, size, color = white, weight = 550, align = 'center') => {
      c.textAlign = align;
      c.textBaseline = 'middle';
      c.font = `${weight} ${size}px ${font}`;
      c.fillStyle = color;
      c.fillText(value, x, y);
    };
    const gearNumber = gear.replace(/^([DM])(?=\d)/, '');
    const gearMode = /^[DM]\d/.test(gear) ? gear.charAt(0) : '';
    const shiftOn = Math.max(0, Math.ceil((rpm - (this.config.redlineRPM - 1210)) / 170));
    if (performance) {
      drawPerformanceView(c, text, this.config, t, speed, rpm, gearNumber, gearMode, shiftOn);
    } else {
      const panelTint = c.createLinearGradient(0, 105, 0, 380);
      panelTint.addColorStop(0, sport ? '#192e4c' : '#0e1c2d');
      panelTint.addColorStop(.45, '#080e16');
      panelTint.addColorStop(1, sport ? '#122741' : '#0d1827');
      if (sport) {
        fillShape(c, [[518, 129], [762, 129], [833, 224], [746, 353], [534, 353], [447, 224]], panelTint);
        fillShape(c, [[480, 189], [801, 189], [823, 225], [800, 259], [481, 259], [457, 225]], '#080d15');
      } else {
        fillShape(c, [[255, 131], [414, 131], [467, 190], [516, 131], [766, 131], [814, 190],
          [863, 131], [1024, 131], [1088, 213], [983, 352], [296, 352], [191, 213]], panelTint);
        fillShape(c, [[244, 187], [1039, 187], [1057, 236], [1023, 271], [257, 271], [223, 232]], '#090e16');
        trace(c, [[461, 201], [407, 288], [446, 349]], '#111d2d', 2);
        trace(c, [[819, 201], [873, 288], [834, 349]], '#111d2d', 2);
      }

      const drawGauge = (right: boolean, value: number): void => {
        const arc = (start: number, end: number): Pixel[] => Array.from({ length: 23 }, (_, i) =>
          gaugeVertex(T.MathUtils.lerp(start, end, i / 22), right, sport));
        const inactive = right ? '#852131' : '#1b619f';
        const active = right ? '#ff4054' : '#54c3ff';
        const [bottomX, bottomY] = gaugeVertex(0, right, sport);
        const [topX, topY] = gaugeVertex(1, right, sport);
        const inward = right ? -1 : 1;
        const thicker = arc(0, 1).map(([x, y]): Pixel => [x + inward * 27, y]);
        const tint = c.createLinearGradient(0, 105, 0, 377);
        tint.addColorStop(0, right ? '#301017' : '#0c2544');
        tint.addColorStop(1, right ? '#51121d' : '#0d345b');
        fillShape(c, [...arc(0, 1), ...thicker.reverse()], tint);
        trace(c, arc(0, 1), inactive, 6);
        trace(c, [[topX, topY], [topX + inward * (sport ? 91 : 226), topY]], inactive, 2);
        trace(c, [[bottomX, bottomY], [bottomX + inward * (sport ? 177 : 321), bottomY]], inactive, 4);
        if (right) trace(c, arc(this.config.redlineRPM / this.config.maximumRPM, 1), '#ff3e4c', 8);
        if (value > .009) trace(c, arc(0, value), active, 11);
        const [needleX, needleY] = gaugeVertex(value, right, sport);
        trace(c, [[needleX - inward * 7, needleY], [needleX + inward * 39, needleY]], '#f1f6ff', 4);
        for (const [i, label] of (right ? rpmLabels : speedLabels).entries()) {
          const [x, y] = gaugeVertex(i / 8, right, sport);
          const mark = right ? i * 1000 : label;
          const selected = Math.abs(mark - (right ? rpm : speed)) <= (right ? 410 : 13);
          trace(c, [[x - inward * 3, y], [x + inward * 12, y]], right ? '#f1797a' : '#6aa9d3', 1.5);
          drawBMWM4Glyphs(c, String(label), x - inward * 17, y, 16, selected ? white : right ? '#a06973' : '#5b819f',
            right ? 'left' : 'right');
        }
        text(right ? '×1000 rpm' : 'km/h', topX + inward * 99, topY - 21, 18, right ? '#ab5b64' : '#628eae');
      };
      const speedIndex = speedLabels.findIndex(label => speed < label);
      const speedFraction = speedIndex < 1 ? 1 : (speedIndex - 1 + (speed - speedLabels[speedIndex - 1]!) /
        (speedLabels[speedIndex]! - speedLabels[speedIndex - 1]!)) / 8;
      drawGauge(false, speedFraction);
      drawGauge(true, T.MathUtils.clamp(rpm / this.config.maximumRPM, 0, 1));
      const shiftY = sport ? 53 : 79;
      for (let i = 0; i < 8; i++) {
        const x = 500 + i * 35;
        fillShape(c, [[x, shiftY], [x + 29, shiftY], [x + 25, shiftY + 8], [x - 4, shiftY + 8]], i >= shiftOn
          ? '#151c28' : i < 4 ? '#71b8ff' : i < 6 ? '#ffd16a' : '#ff4550');
      }
      const speedX = sport ? 640 : 345;
      const gearX = sport ? 640 : 935;
      drawBMWM4Glyphs(c, String(speed), speedX, sport ? 283 : 231, sport ? 34 : 52, white);
      text('km/h', speedX, sport ? 316 : 271, 19, '#7493aa');
      drawBMWM4Glyphs(c, gearNumber, gearX, sport ? 209 : 231, sport ? 71 : 51, white);
      if (gearMode) text(gearMode, gearX + (sport ? 57 : 49), sport ? 234 : 247, 21, '#a8b9cc', 620);
      if (sport) {
        text('M1  SPORT', 640, 350, 17, '#c77b87', 620);
      } else {
        text('ROAD', 641, 205, 18, blue, 620);
        drawCompactNavigationGuidance(c, nav, { x: 476, y: 259, width: 344, height: 54 }, true);
      }
    }
    if (lamps?.leftTurn) text('◀', 102, 75, 31, '#68dfa2');
    if (lamps?.rightTurn) text('▶', 1178, 75, 31, '#68dfa2');
    const telltales: [string, string][] = [];
    if (lamps?.parkingBrake) telltales.push(['Ⓟ', red]);
    if (lamps?.highBeam || lamps?.headlights) telltales.push([lamps.highBeam ? 'HIGH' : 'LOW', lamps.highBeam ? blue : '#6bcea0']);
    if (lamps?.cruise) telltales.push(['CRUISE', '#6bcea0']);
    if (lamps?.absWarning) telltales.push(['ABS', '#ffbd68']);
    if (lamps?.tcsActive) telltales.push(['DSC', '#ffbd68']);
    if (lamps?.engineWarning && !t.engineRunning) telltales.push(['ENGINE', '#ffbd68']);
    telltales.forEach(([value, color], i) => text(value, 473 + i * 66, 403, 17, color, 700));
    const slantBar = (right: boolean, value: number, color: string): void => {
      const edge = sport ? 31 : 0;
      const bottom: Pixel = [right ? 983 - edge : 297 + edge, 366];
      const top: Pixel = [right ? 1039 - edge : 241 + edge, 292];
      const end: Pixel = [T.MathUtils.lerp(bottom[0], top[0], value), T.MathUtils.lerp(bottom[1], top[1], value)];
      trace(c, [bottom, top], '#354354', 6);
      if (value > 0) trace(c, [bottom, end], color, 6);
      text(right ? '°C' : 'FUEL', right ? 1011 - edge : 269 + edge, 283, 16, muted);
    };
    const coolant = t.coolantTemperatureC;
    const fuelFraction = T.MathUtils.clamp(t.fuelLevel ?? 0, 0, 1);
    const coolantFraction = T.MathUtils.clamp(((coolant ?? 50) - 50) / 100, 0, 1);
    const fuelColor = t.fuelLevel !== undefined && t.fuelLevel < .12 ? '#ffbd68' : white;
    const coolantColor = coolant !== undefined && coolant > 109 ? red : white;
    if (performance) {
      for (const [x, fraction, color] of [[189, fuelFraction, fuelColor], [938, coolantFraction, coolantColor]] as const) {
        c.fillStyle = '#2b394a'; c.fillRect(x, 409, 154, 4);
        c.fillStyle = color; c.fillRect(x, 409, 154 * fraction, 4);
      }
    } else {
      slantBar(false, fuelFraction, fuelColor);
      slantBar(true, coolantFraction, coolantColor);
    }
    text(t.fuelRangeKm === undefined ? '— km' : `${Math.round(t.fuelRangeKm)} km`, 266, 440, 25, '#b7c5d7');
    text('4WD', 640, 442, 26, white, 650);
    text(coolant === undefined ? '— °C' : `${Math.round(coolant)} °C`, 1016, 438, 22, '#b7c5d7');
    if (t.outsideTemperatureC !== undefined) text(`${Math.round(t.outsideTemperatureC)} °C`, 1193, 441, 22, muted);
  }
}
