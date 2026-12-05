import type { InstrumentTelemetry } from './InstrumentCluster';
import { XT5_TEXT_FONT } from './CadillacXT52027Typography';

const white = '#eeeef2', subdued = '#a4a6b1', violet = '#b8a8f2';
const numerals = XT5_TEXT_FONT;
const labels = XT5_TEXT_FONT;
const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));
type Symbol = 'fuel' | 'temperature' | 'parking' | 'hold' | 'beam' | 'highBeam' | 'cruise' | 'lane' |
  'engine' | 'battery' | 'tyre' | 'stability' | 'arrow';

export interface XT5InstrumentMotion { speedKmh: number; fuelLevel?: number; coolantTemperatureC?: number }

// Upright, narrow, round-shouldered numerals drawn as continuous outlines, independent of OS font substitution.
const digitOutlines = [
  'M12 2 C4 2 2 6 2 12 L2 28 C2 35 4 38 12 38 C20 38 22 35 22 28 L22 12 C22 5 20 2 12 2 Z',
  'M6 8 L13 2 L13 38',
  'M2 10 C2 -1 22 -1 22 10 C22 16 17 20 11 25 L2 34 L2 38 L22 38',
  'M3 4 C12 -1 22 2 22 11 C22 16 19 19 12 19 M12 19 C20 19 23 24 22 30 C21 39 9 41 2 35',
  'M17 38 L17 2 L2 27 L23 27',
  'M22 2 L3 2 L2 19 C10 15 22 17 22 27 C23 39 9 42 2 35',
  'M21 4 C10 -2 2 7 2 22 L2 28 C2 41 22 42 22 28 C22 16 2 16 2 28',
  'M2 2 L22 2 L7 38',
  'M12 19 C-1 18 -1 2 12 2 C25 2 25 18 12 19 C-2 20 -2 38 12 38 C26 38 26 20 12 19 Z',
  'M3 36 C14 42 22 33 22 18 L22 12 C22 -1 2 -2 2 12 C2 24 22 24 22 12',
] as const;
const digitPaths = typeof Path2D === 'undefined' ? undefined : digitOutlines.map(outline => new Path2D(outline));

function speedDigits(c: CanvasRenderingContext2D, value: number): void {
  const digits = String(Math.round(Math.abs(value))), scale = 1.94;
  const width = (digits.length * 29 - 5) * scale;
  if (!digitPaths) { c.font = `300 78px ${numerals}`; c.textAlign = 'right'; c.fillStyle = white; c.fillText(digits, 269, 267); return; }
  c.save(); c.translate(269 - width, 190); c.scale(scale, scale); c.lineWidth = 1.72;
  c.lineJoin = c.lineCap = 'round'; c.strokeStyle = white;
  for (const digit of digits) { c.stroke(digitPaths[Number(digit)]!); c.translate(29, 0); }
  c.restore();
}

/** Thin, optically sized telltales; no text substitutes or permanently illuminated warning decoration. */
function symbol(c: CanvasRenderingContext2D, kind: Symbol, x: number, y: number, size: number, colour: string): void {
  c.save(); c.translate(x, y); c.scale(size / 24, size / 24);
  c.strokeStyle = c.fillStyle = colour; c.lineWidth = 1.55; c.lineJoin = c.lineCap = 'round';
  const path = (points: readonly (readonly [number, number])[], close = false) => {
    c.beginPath(); points.forEach(([px, py], i) => i ? c.lineTo(px, py) : c.moveTo(px, py));
    if (close) c.closePath(); c.stroke();
  };
  if (kind === 'parking' || kind === 'hold') {
    c.beginPath(); c.arc(0, 0, 7.5, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.arc(0, 0, 11, 2.45, 3.83); c.stroke();
    c.beginPath(); c.arc(0, 0, 11, -.69, .69); c.stroke();
    c.font = `500 11px ${numerals}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(kind === 'parking' ? 'P' : 'A', 0, .5);
  } else if (kind === 'fuel') {
    path([[-8, 9], [-8, -9], [3, -9], [3, 9]], true); c.strokeRect(-6, -7, 7, 6); path([[-10, 9], [5, 9]]);
    path([[3, -3], [7, -1], [7, 7], [10, 7], [10, -5], [6, -9]]); path([[-13, -2], [-16, 1], [-13, 4]]);
  } else if (kind === 'temperature') {
    path([[-2, 3], [-2, -9], [2, -9], [2, 3]]); c.beginPath(); c.arc(0, 6, 4, -.95, 4.1); c.stroke();
    for (const yy of [-6, -2]) path([[2, yy], [6, yy]]);
    for (const yy of [9, 12]) path([[-10, yy], [-6, yy - 1], [-2, yy], [2, yy - 1], [6, yy], [10, yy - 1]]);
  } else if (kind === 'beam' || kind === 'highBeam') {
    c.beginPath(); c.moveTo(2, -7); c.bezierCurveTo(15, -6, 15, 6, 2, 7); c.closePath(); c.stroke();
    for (const yy of [-6, -2, 2, 6]) path([[-11, yy + (kind === 'beam' ? 4 : 0)], [-2, yy]]);
  } else if (kind === 'cruise') {
    c.beginPath(); c.arc(0, 2, 9, Math.PI, Math.PI * 2); c.stroke();
    path([[-7, 9], [7, 9]]); path([[0, 2], [5, -5]]);
    for (const xx of [-6, 0, 6]) path([[xx, -5], [xx, -3]]);
  } else if (kind === 'lane') {
    path([[-11, 9], [-7, -10]]); path([[11, 9], [7, -10]]);
    path([[-4, 6], [-4, -3], [-2, -6], [2, -6], [4, -3], [4, 6]], true);
  } else if (kind === 'engine') {
    path([[-10, -4], [-6, -4], [-6, -8], [3, -8], [6, -4], [10, -4], [10, 7], [-7, 7], [-10, 3]], true);
    path([[-4, -11], [3, -11]]); path([[0, -11], [0, -8]]); path([[-13, -3], [-13, 4]]);
  } else if (kind === 'battery') {
    c.strokeRect(-10, -7, 20, 15); path([[-7, -9], [-4, -9]]); path([[4, -9], [7, -9]]);
    path([[-7, -1], [-3, -1]]); path([[3, -1], [7, -1]]); path([[5, -3], [5, 1]]);
  } else if (kind === 'tyre') {
    c.beginPath(); c.moveTo(-7, -9); c.bezierCurveTo(-13, 3, -9, 9, -7, 9); c.lineTo(7, 9);
    c.bezierCurveTo(10, 9, 13, 3, 7, -9); c.stroke(); path([[0, -5], [0, 2]]); c.fillRect(-1, 5, 2, 2);
  } else if (kind === 'stability') {
    path([[-6, 1], [-6, -5], [-3, -9], [3, -9], [6, -5], [6, 1]], true);
    path([[-7, 4], [-3, 6], [-7, 9], [-3, 11]]); path([[4, 4], [8, 6], [4, 9], [8, 11]]);
  } else {
    path([[-10, -3], [1, -3], [1, -8], [10, 0], [1, 8], [1, 3], [-10, 3]], true); c.fill();
  }
  c.restore();
}

/** Reference: Chinese second-generation XT5 vehicle view, not the old North American twin-dial cluster. */
export function drawXT5Instruments(c: CanvasRenderingContext2D, t: InstrumentTelemetry,
  rpm: number, vehicle: HTMLImageElement | undefined, motion: XT5InstrumentMotion): void {
  c.save(); c.beginPath(); c.rect(0, 0, 782, 456); c.clip();
  const text = (value: string, x: number, y: number, size: number, colour = white,
    align: CanvasTextAlign = 'left', numeric = false, weight = 300) => {
    c.font = `${weight} ${size}px ${numeric ? numerals : labels}`;
    c.fillStyle = colour; c.textAlign = align; c.textBaseline = 'middle'; c.fillText(value, x, y);
  };
  const line = (x1: number, y1: number, x2: number, y2: number, colour: string, width = 1) => {
    c.strokeStyle = colour; c.lineWidth = width; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
  };
  c.fillStyle = '#050509'; c.fillRect(0, 0, 782, 456);
  const bloom = c.createRadialGradient(105, 12, 10, 105, 12, 575);
  bloom.addColorStop(0, '#272442'); bloom.addColorStop(.40, '#131321'); bloom.addColorStop(1, '#050509');
  c.fillStyle = bloom; c.fillRect(0, 0, 782, 456);
  const horizon = c.createLinearGradient(143, 0, 779, 0);
  horizon.addColorStop(0, '#10101a'); horizon.addColorStop(.44, '#555269'); horizon.addColorStop(1, '#10101a');
  c.strokeStyle = horizon; c.lineWidth = 1.1; c.beginPath(); c.moveTo(150, 260);
  c.bezierCurveTo(327, 282, 564, 284, 780, 235); c.stroke();
  // The low, tapered shoulders frame the thin status rail rather than boxing in the content.
  const shoulder = c.createLinearGradient(0, 296, 0, 429);
  shoulder.addColorStop(0, '#25232d'); shoulder.addColorStop(.22, '#111016'); shoulder.addColorStop(1, '#06060a');
  c.fillStyle = shoulder; c.beginPath(); c.moveTo(100, 321); c.bezierCurveTo(220, 332, 254, 352, 305, 370);
  c.lineTo(100, 406); c.closePath(); c.fill();
  c.beginPath(); c.moveTo(480, 370); c.bezierCurveTo(588, 364, 665, 354, 780, 339);
  c.lineTo(780, 406); c.closePath(); c.fill();
  c.strokeStyle = '#727079'; c.lineWidth = .75;
  c.beginPath(); c.moveTo(100, 321); c.bezierCurveTo(220, 332, 254, 352, 305, 370); c.stroke();
  c.beginPath(); c.moveTo(480, 370); c.bezierCurveTo(588, 364, 665, 354, 780, 339); c.stroke();

  symbol(c, 'cruise', 61, 153, 15, '#c8c6d2'); text('仪表', 78, 153, 15, '#dedce5');
  line(47, 172, 112, 172, '#b08d67', 1.4);

  speedDigits(c, motion.speedKmh);
  text('km/h', 278, 256, 17, '#dad9e1', 'left', true);
  const limit = t.sharedVehicle?.navigation.speedLimit;
  if (limit != null && Number.isFinite(limit) && limit > 0) {
    c.fillStyle = '#e9e8e5'; c.beginPath(); c.arc(294, 215, 15, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#d44d55'; c.lineWidth = 2; c.stroke();
    text(String(Math.round(limit)), 294, 216, 17, '#25242a', 'center', true);
  }
  const lateral = t.sharedVehicle?.lateralAssist;
  if (lateral?.laneValid && t.laneAssist?.mode && t.laneAssist.mode !== 'OFF') {
    const active = lateral.lkaActive || lateral.lccActive;
    symbol(c, 'lane', 400, 348, 23, active ? '#83cbb2' : '#8f929f');
  }
  if (vehicle?.complete && vehicle.naturalWidth > 0) {
    // OEM transparent studio artwork, retained at source resolution, with no live 3D render target.
    c.drawImage(vehicle, 250, 40, 1130, 575, 325, 149, 270, 137);
  }

  const trip = t.trip?.tripA;
  text('小计里程 A', 610, 159, 19);
  const row = (label: string, value: string, y: number, size = 18) => {
    text(label, 610, y, 15, '#c1beca'); text(value, 758, y, size, white, 'right', true);
  };
  row('距离', trip ? `${trip.distanceKm.toFixed(1)} km` : '— km', 191);
  row('时间', trip ? `${Math.floor(trip.operatingTimeSeconds / 60)} min` : '— min', 220);
  row('平均油耗', trip?.averageFuelConsumptionLPer100km == null ? '— L/100km' : `${trip.averageFuelConsumptionLPer100km.toFixed(1)} L/100km`, 249, 13.5);
  text('里程', 610, 292, 17, '#c1beca');
  row('总里程', t.trip ? `${Math.round(t.trip.totalDistanceKm)} km` : '— km', 323);

  // A narrow baseline carries the engine, selector and fuel information in the original order.
  const baseline = 393;
  text('C', 103, baseline, 15, white, 'left', true); text('H', 186, baseline, 15, white, 'right', true);
  symbol(c, 'temperature', 145, baseline - 3, 15, '#d8d7e0');
  line(103, baseline + 12, 187, baseline + 12, '#39353f', 2);
  if (motion.coolantTemperatureC != null) line(103, baseline + 12, 103 + 84 * clamp((motion.coolantTemperatureC - 40) / 90), baseline + 12,
    (t.coolantTemperatureC ?? 0) >= 115 ? '#ed6268' : '#b8abe0', 2.4);
  line(180, baseline + 12, 187, baseline + 12, '#9e404b', 2.4);
  text(t.startStopState?.state === 'AUTO_STOPPED' ? 'AUTO STOP' : `${(rpm / 1000).toFixed(1)} RPM×1000`,
    221, baseline - 1, 18, '#e0dfea', 'left', true);
  line(217, baseline + 12, 352, baseline + 12, '#3a3444', 2);
  line(217, baseline + 12, 217 + 135 * clamp(rpm / 7000), baseline + 12, '#b6a5ef', 2.5);
  const gear = String(t.gear), selector = gear[0];
  for (const [i, position] of ['P', 'R', 'N', 'D', 'M'].entries()) text(position, 494 + i * 24, baseline - 2,
    selector === position ? 27 : 19, selector === position ? violet : white, 'center', true, selector === position ? 400 : 300);
  if (gear.length > 1) text(gear.slice(1), 610, baseline - 17, 14, subdued, 'left', true);
  const lowFuel = t.fuelLevel != null && t.fuelLevel < .14;
  symbol(c, 'fuel', 641, baseline - 1, 16, lowFuel ? '#eda55a' : '#d5d1e0');
  text('E', 660, baseline, 13, white, 'left', true); text('F', 748, baseline, 13, white, 'right', true);
  text(t.fuelRangeKm == null ? '— km' : `${Math.round(t.fuelRangeKm)} km`, 705, baseline - 2, 17, white, 'center', true);
  line(660, baseline + 12, 749, baseline + 12, '#3a3541', 2);
  if (motion.fuelLevel != null) line(660, baseline + 12, 660 + 89 * clamp(motion.fuelLevel), baseline + 12, lowFuel ? '#eda55a' : '#c0b4e5', 2.4);
  text(t.outsideTemperatureC == null ? '—°C' : `${Math.round(t.outsideTemperatureC)}°C`, 760, 430, 16, subdued, 'right', true);

  const mode = t.driveMode === 'AWD' ? 'AWD' : t.driveMode === 'SPORT' ? 'SPORT' : t.driveMode === 'OFF_ROAD' ? 'OFF ROAD' : '';
  if (mode) text(mode, 420, baseline, 14, '#a8a3b9', 'center', true);
  const lamps = t.indicators;
  if (lamps?.leftTurn) { c.save(); c.translate(213, 105); c.scale(-1, 1); symbol(c, 'arrow', 0, 0, 24, '#7ad59a'); c.restore(); }
  if (lamps?.rightTurn) symbol(c, 'arrow', 560, 105, 24, '#7ad59a');
  const alerts: readonly [Symbol, boolean | undefined, string][] = [
    ['parking', lamps?.parkingBrake, '#ef575f'], ['hold', lamps?.autoHold, '#86cfad'],
    ['highBeam', lamps?.highBeam, '#75a8ef'], ['beam', !lamps?.highBeam && lamps?.headlights, '#8ac89c'],
    ['engine', lamps?.engineWarning, '#efb568'], ['battery', lamps?.batteryWarning, '#ef6269'],
    ['tyre', t.tpmsState?.warning ?? t.sharedVehicle?.tpmsState.warning, '#efb568'],
    ['stability', lamps?.escActive || lamps?.tcsActive || lamps?.tcsOff || lamps?.escOff, '#efb568'],
  ];
  let warningX = 267;
  for (const [kind, active, colour] of alerts) if (active) { symbol(c, kind, warningX, 110, 22, colour); warningX += 34; }
  if (lamps?.absWarning) text('ABS', warningX, 110, 19, '#efb568', 'center', true);
  if (lamps?.cruise) {
    symbol(c, 'cruise', 382, 305, 18, '#8bcbb3');
    text(String(Math.round(t.cruiseTargetSpeedKmh ?? 0)), 403, 306, 18, '#a1d7c0', 'left', true);
  }
  c.restore();
}
