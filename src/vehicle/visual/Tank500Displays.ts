import * as T from 'three';
import type { InstrumentTelemetry } from './InstrumentCluster';
import { WHEEL_IDS } from '../physics/WheelContact';
import {
  drawSurroundAngleDock,
  drawSurroundCameraViewportFrame,
  hitSurroundAngleDock,
  surroundNearestColor,
  surroundNearestLabel,
  surroundSideClearanceText,
  surroundTriggerLabel,
  type SurroundDisplayPalette,
} from './SurroundViewDisplayHelper';
import type { SurroundViewCameraAngle } from '../control/SurroundViewController';

const GOLD = '#d9bc88', GREEN = '#72d9bb', WHITE = '#ebf0ee', MUTED = '#8eaaa9';
type Page = 'ENERGY' | 'OFFROAD' | 'STATUS' | 'PANORAMA';
const TANK_PALETTE: SurroundDisplayPalette = {
  bg: '#081218',
  card: '#0f1d23',
  border: '#2c4246',
  text: WHITE,
  muted: MUTED,
  accent: GOLD,
  carBody: '#2b3e42',
  carGlass: '#142329',
};
/** Render-only animation; statuses and flow directions come from physical telemetry. */
export class Tank500Display extends T.Group {
  public readonly canvas = document.createElement('canvas');
  public readonly texture: T.CanvasTexture;
  public readonly screen: T.Mesh<T.PlaneGeometry, T.MeshStandardMaterial>;
  public page: Page = 'ENERGY';
  public effectivePage: Page = 'ENERGY';
  private elapsed = 1;
  private lastStatus = '';
  private speed = 0;
  private rpm = 0;
  private power = 0;
  private age = 0;
  private bootAge = 10;
  private wasOn = false;
  private isReverse = false;
  public constructor(private readonly center = false) {
    super(); this.name = center ? 'Tank Hi4-T centre energy / off-road display' : 'Tank Hi4-T digital instruments';
    this.canvas.width = 1200; this.canvas.height = center ? 650 : 420;
    this.texture = new T.CanvasTexture(this.canvas); this.texture.colorSpace = T.SRGBColorSpace; this.texture.anisotropy = 4;
    const width = center ? .325 : .300, height = center ? .183 : .112;
    const housing = new T.Mesh(new T.BoxGeometry(width + .022, height + .021, .024), new T.MeshStandardMaterial({ color: 0x101719, roughness: .30 }));
    housing.position.z = -.014; this.add(housing);
    this.screen = new T.Mesh(new T.PlaneGeometry(width, height), new T.MeshStandardMaterial({ color: 0, emissive: 0xffffff,
      emissiveMap: this.texture, emissiveIntensity: 0, roughness: .20, metalness: 0, toneMapped: false }));
    this.screen.name = center ? 'Tank centre screen' : 'Tank instrument screen'; this.add(this.screen);
  }
  public get isParkingView(): boolean { return this.center && this.effectivePage === 'PANORAMA'; }
  public cyclePage(): void {
    if (this.isReverse) return;
    const pages: Page[] = ['ENERGY', 'OFFROAD', 'STATUS', 'PANORAMA'];
    this.page = pages[(pages.indexOf(this.page) + 1) % pages.length]!;
    this.elapsed = 1;
  }
  public click(ray: T.Raycaster): { consumed: boolean; toggleAngle?: boolean; setAngle?: SurroundViewCameraAngle } | boolean {
    const hit = ray.intersectObject(this.screen, false)[0]; if (!hit?.uv || !this.center) return false;
    const px = hit.uv.x * 1200, py = (1 - hit.uv.y) * 650;
    if (this.effectivePage === 'PANORAMA') {
      const chosen = hitSurroundAngleDock(px, py, 160, 594, 880, 46);
      if (chosen) { this.elapsed = 1; return { consumed: true, setAngle: chosen }; }
      if (py <= 70 && px >= 980 && px <= 1180) {
        if (!this.isReverse) {
          this.page = 'ENERGY';
          this.effectivePage = 'ENERGY';
          this.elapsed = 1;
        }
        return { consumed: true };
      }
      if (py >= 78 && py <= 584) {
        this.elapsed = 1;
        return { consumed: true, toggleAngle: true };
      }
      return { consumed: true };
    }
    if (py <= 70 && px >= 790 && px <= 940) {
      if (!this.isReverse) this.page = this.page === 'PANORAMA' ? 'ENERGY' : 'PANORAMA';
      this.elapsed = 1;
      return { consumed: true };
    }
    if (hit.uv.y < .14) {
      if (!this.isReverse) this.page = (['ENERGY', 'OFFROAD', 'STATUS'] as Page[])[Math.min(2, Math.floor(hit.uv.x * 3))]!;
      this.elapsed = 1;
      return true;
    }
    this.cyclePage(); return true;
  }
  private drawLampIcon(
    c: CanvasRenderingContext2D,
    kind: 'position' | 'lowBeam' | 'highBeam' | 'frontFog' | 'rearFog',
    cx: number,
    cy: number,
  ): void {
    c.save(); c.translate(cx, cy); c.lineCap = 'round'; c.lineJoin = 'round'; c.lineWidth = 2.4;
    if (kind === 'position') {
      c.strokeStyle = GREEN;
      c.beginPath(); c.arc(-4, 0, 7, Math.PI * .5, Math.PI * 1.5); c.closePath(); c.stroke();
      c.beginPath(); c.arc(4, 0, 7, -Math.PI * .5, Math.PI * .5); c.closePath(); c.stroke();
      for (const dy of [-5, 0, 5]) {
        c.beginPath(); c.moveTo(-14, dy * 1.15); c.lineTo(-19, dy * 1.35); c.stroke();
        c.beginPath(); c.moveTo(14, dy * 1.15); c.lineTo(19, dy * 1.35); c.stroke();
      }
    } else if (kind === 'lowBeam') {
      c.strokeStyle = GREEN;
      c.beginPath(); c.moveTo(2, -9); c.quadraticCurveTo(14, -8, 14, 0); c.quadraticCurveTo(14, 8, 2, 9); c.closePath(); c.stroke();
      for (const dy of [-6.5, -2.2, 2.2, 6.5]) { c.beginPath(); c.moveTo(-2, dy); c.lineTo(-14, dy + 3.8); c.stroke(); }
    } else if (kind === 'highBeam') {
      c.strokeStyle = '#4aa0ff';
      c.beginPath(); c.moveTo(2, -9); c.quadraticCurveTo(14, -8, 14, 0); c.quadraticCurveTo(14, 8, 2, 9); c.closePath(); c.stroke();
      for (const dy of [-6.4, -2.1, 2.1, 6.4]) { c.beginPath(); c.moveTo(-2, dy); c.lineTo(-15, dy); c.stroke(); }
    } else if (kind === 'frontFog') {
      c.strokeStyle = GREEN;
      c.beginPath(); c.moveTo(3, -9); c.quadraticCurveTo(14, -8, 14, 0); c.quadraticCurveTo(14, 8, 3, 9); c.closePath(); c.stroke();
      for (const dy of [-5.5, 0, 5.5]) { c.beginPath(); c.moveTo(-1, dy); c.lineTo(-14, dy + 3.5); c.stroke(); }
      c.beginPath(); c.moveTo(-7.5, -9); c.quadraticCurveTo(-4.5, -4.5, -7.5, 0); c.quadraticCurveTo(-10.5, 4.5, -7.5, 9); c.stroke();
    } else {
      c.strokeStyle = '#f5a828';
      c.beginPath(); c.moveTo(-3, -9); c.quadraticCurveTo(-14, -8, -14, 0); c.quadraticCurveTo(-14, 8, -3, 9); c.closePath(); c.stroke();
      for (const dy of [-5.5, 0, 5.5]) { c.beginPath(); c.moveTo(1, dy); c.lineTo(14, dy); c.stroke(); }
      c.beginPath(); c.moveTo(7.5, -9); c.quadraticCurveTo(10.5, -4.5, 7.5, 0); c.quadraticCurveTo(4.5, 4.5, 7.5, 9); c.stroke();
    }
    c.restore();
  }
  private text(c: CanvasRenderingContext2D, s: string, x: number, y: number, size = 28, color = WHITE): void {
    c.font = `500 ${size}px Segoe UI, Microsoft YaHei, sans-serif`; c.fillStyle = color; c.textAlign = 'center'; c.fillText(s, x, y);
  }
  private car(c: CanvasRenderingContext2D, x: number, y: number, scale = 1): void {
    c.save(); c.translate(x, y); c.scale(scale, scale); c.fillStyle = '#050b0f';
    for (const side of [-1, 1]) { c.fillRect(side < 0 ? -63 : 47, -80, 17, 39); c.fillRect(side < 0 ? -63 : 47, 49, 17, 39); }
    const paint = c.createLinearGradient(-50, 0, 50, 0); paint.addColorStop(0, '#7e8581'); paint.addColorStop(.4, '#d3cbb9'); paint.addColorStop(1, '#868d87');
    c.fillStyle = paint; c.fillRect(-48, -115, 96, 225); c.fillStyle = '#162e38'; c.fillRect(-38, -44, 76, 102);
    c.strokeStyle = '#9bacad'; c.lineWidth = 3; c.strokeRect(-38, -44, 76, 102); c.fillStyle = '#859d9f'; c.fillRect(-37, 67, 74, 25);
    c.fillStyle = '#3c4a4c'; c.beginPath(); c.arc(0, 111, 28, 0, Math.PI * 2); c.fill(); c.restore();
  }
  private arc(c: CanvasRenderingContext2D, x: number, y: number, value: number, maximum: number, color: string): void {
    c.lineWidth = 9; c.strokeStyle = '#23353b'; c.beginPath(); c.arc(x, y, 139, .77 * Math.PI, 2.23 * Math.PI); c.stroke();
    c.strokeStyle = color; c.beginPath(); c.arc(x, y, 139, .77 * Math.PI, (.77 + T.MathUtils.clamp(value / maximum, 0, 1) * 1.46) * Math.PI); c.stroke();
    for (let n = 0; n <= 6; n++) { const a = (.77 + n / 6 * 1.46) * Math.PI; c.strokeStyle = '#71898d'; c.lineWidth = 2;
      c.beginPath(); c.moveTo(x + Math.cos(a) * 151, y + Math.sin(a) * 151); c.lineTo(x + Math.cos(a) * 160, y + Math.sin(a) * 160); c.stroke(); }
  }
  private flow(c: CanvasRenderingContext2D, t: InstrumentTelemetry, y: number): void {
    const h = t.hybrid!, engine = h.clutchEngagement > .02 && h.enginePowerW > 500, motor = Math.abs(h.motorPowerW) > 500;
    const line = (from: number, to: number, active: boolean, color: string, reverse = false) => {
      c.strokeStyle = active ? color : '#263c42'; c.lineWidth = 3; c.beginPath(); c.moveTo(from, y); c.lineTo(to, y); c.stroke();
      if (active) for (let n = 0; n < 3; n++) { const p = (this.age * .65 + n / 3) % 1;
        c.fillStyle = color; c.beginPath(); c.arc(T.MathUtils.lerp(from, to, reverse ? 1 - p : p), y, 4, 0, Math.PI * 2); c.fill(); }
    };
    this.text(c, '发动机', 405, y - 24, 24, engine ? GOLD : MUTED); this.text(c, `${Math.round(h.enginePowerW / 1000)} kW`, 405, y + 38, 29, GOLD);
    this.text(c, 'P2 / 电池', 805, y - 24, 24, GREEN); this.text(c, `${Math.round(h.motorPowerW / 1000)} kW`, 805, y + 38, 29, GREEN);
    line(452, 551, engine, GOLD); line(749, 649, motor, GREEN, h.motorPowerW < 0);
  }
  public update(t: InstrumentTelemetry, dt: number): void {
    const powered = t.ignitionOn ?? true, charging = t.hybrid?.battery.connector != null;
    if (powered && !this.wasOn) this.bootAge = 0;
    this.wasOn = powered; this.bootAge += dt; this.age += dt;
    this.speed = T.MathUtils.damp(this.speed, Math.abs(t.speedKmh), 14, dt); this.rpm = T.MathUtils.damp(this.rpm, t.rpm, 12, dt);
    this.power = T.MathUtils.damp(this.power, ((t.hybrid?.enginePowerW ?? 0) + (t.hybrid?.motorPowerW ?? 0)) / 1000, 9, dt);
    const day = T.MathUtils.clamp(t.ambientDaylight ?? 1, 0, 1);
    this.screen.material.emissiveIntensity = T.MathUtils.damp(this.screen.material.emissiveIntensity, powered || charging ? .47 + .45 * day : 0, 8, dt);
    const selector = String(t.gear).charAt(0).toUpperCase();
    this.isReverse = selector === 'R';
    const sv = t.sharedVehicle?.surroundView;
    const autoSurround = this.center && powered && (sv?.supported ? sv.active : this.isReverse);
    this.effectivePage = autoSurround ? 'PANORAMA' : this.page;
    const status = `${powered}|${charging}|${t.driveAvailable}|${t.driveMode}|${t.hybrid?.mode}|${t.hybrid?.state}|${t.hybrid?.terrainMode}|${t.hybrid?.evFallbackReason}|${t.tpmsState?.warning}|${(t.fuelLevel ?? 1) <= .1}|${this.effectivePage}|${sv?.reason}|${sv?.cameraAngle}|${t.sharedVehicle?.parking?.nearestDistanceM?.toFixed(2)}|${JSON.stringify(t.indicators)}`;
    this.elapsed += dt; if (this.elapsed < .05 && status === this.lastStatus) return; this.elapsed = 0; this.lastStatus = status;
    const c = this.canvas.getContext('2d')!, hybrid = t.hybrid; c.globalAlpha = 1;
    c.fillStyle = powered ? '#081218' : '#000000'; c.fillRect(0, 0, 1200, this.canvas.height); this.texture.needsUpdate = true;
    const text = (s: string, x: number, y: number, size = 28, color = WHITE) => this.text(c, s, x, y, size, color);
    if (!hybrid) return; const battery = hybrid.battery;
    if (!powered) {
      if (this.center && charging) { text('外接充电 · 车辆电源关闭', 600, 150, 38, GOLD); text(`SOC ${Math.round(battery.soc * 100)}%`, 600, 280, 70, GREEN);
        text(`${battery.connector} · ${battery.state} · ${(battery.gridPowerW / 1000).toFixed(1)} kW`, 600, 390, 32); }
      return;
    }
    const energyLabel = hybrid.mode === 'HYBRID' ? 'HEV' : hybrid.mode === 'INTELLIGENT' ? '智能' : hybrid.mode === 'CHARGE_HOLD' ? '保电' : hybrid.mode === 'CHARGE' ? '充电' : hybrid.mode;
    const driveLabel = t.driveMode ?? 'STANDARD';
    const terrainSuffix = hybrid.terrainMode && hybrid.terrainMode !== 'OFF' ? ` · ${hybrid.terrainMode}` : '';
    const actualStateLabel: Record<string, string> = { EV: '纯电驱动', STARTING: '发动机起动', ENGINE: '发动机驱动', BOOST: '油电并联协同', CHARGE: '行车发电', REGEN: '能量回收', OFF: '待机' };
    const fallbackLabel: Record<string, string> = { LOW_SOC: '电量低·发动机介入', THERMAL_LIMIT: '温度限功·发动机介入', BATTERY_LIMIT: '电池限功·发动机介入', POWER_DEMAND: '高负荷·发动机介入', SPEED_LIMIT: '超纯电速·发动机介入' };
    const header = c.createLinearGradient(0, 0, 0, 70); header.addColorStop(0, '#233135'); header.addColorStop(1, '#081218'); c.fillStyle = header; c.fillRect(0, 0, 1200, 70);
    text('TANK 500 · Hi4-T', 205, 43, 27, GOLD); text(`${energyLabel} · ${driveLabel}${terrainSuffix}`, 600, 43, 25);
    text(t.driveAvailable ? 'READY' : '驱动暂不可用', 1030, 43, 25, t.driveAvailable ? GREEN : '#edbc69');
    if (!this.center) {
      this.arc(c, 220, 212, this.rpm, 6400, GOLD); this.arc(c, 980, 212, Math.abs(this.power), this.power < 0 ? 65 : 300, this.power < 0 ? GREEN : GOLD);
      text(String(Math.round(this.speed)), 220, 245, 100); text(`km/h  ·  ${t.gear}`, 220, 293, 27);
      text(`${Math.round(this.power)}`, 980, 242, 78, this.power < 0 ? GREEN : WHITE); text(this.power < 0 ? 'kW · 回收' : 'kW · 动力', 980, 289, 27);
      this.car(c, 600, 210, .60); this.flow(c, t, 195);
      if (hybrid.evFallbackActive) {
        text(`纯电退出 · ${fallbackLabel[hybrid.evFallbackReason ?? ''] ?? '发动机介入'}`, 600, 106, 23, '#edbc69');
      } else {
        text(`实际 ${actualStateLabel[hybrid.state] ?? hybrid.state} · ${t.engineRunning ? '发动机运行' : '发动机停止'}`, 600, 106, 23, t.engineRunning ? GOLD : GREEN);
      }
      const axle = hybrid.transfer.axleOutputTorques;
      text(`${hybrid.transfer.mode}  前/后 ${Math.round(axle.front)}/${Math.round(axle.rear)} Nm`, 600, 319, 25, GOLD);
      text(`SOC ${Math.round(battery.soc * 100)}%`, 1000, 361, 28, GREEN);
    } else if (this.effectivePage === 'PANORAMA') {
      c.fillStyle = header; c.fillRect(0, 0, 1200, 70);
      c.font = '600 24px Segoe UI, Microsoft YaHei, sans-serif';
      c.fillStyle = GOLD; c.textAlign = 'left';
      c.fillText(surroundTriggerLabel(sv?.reason, sv?.cameraAngle), 24, 43);
      const nearM = sv?.nearestDistanceM ?? t.sharedVehicle?.parking?.nearestDistanceM;
      c.font = '500 20px Segoe UI, Microsoft YaHei, sans-serif';
      c.fillStyle = MUTED; c.textAlign = 'right';
      c.fillText(`${surroundSideClearanceText(sv)} · ${hybrid.transfer.mode}`, 755, 43);
      c.fillStyle = surroundNearestColor(nearM, GREEN);
      c.fillText(surroundNearestLabel(nearM, t.sharedVehicle?.parking?.active ?? false), 958, 43);
      c.fillStyle = this.isReverse ? '#14232a' : '#1b2f35'; c.fillRect(980, 14, 200, 42);
      c.strokeStyle = this.isReverse ? '#2c4246' : GOLD; c.lineWidth = 1.5; c.strokeRect(980, 14, 200, 42);
      text(this.isReverse ? 'R 挡锁定全景' : '关闭 360° (U)', 1080, 43, 20, this.isReverse ? MUTED : GOLD);
      drawSurroundCameraViewportFrame(c, 20, 78, 1160, 506, true, sv?.cameraAngle, TANK_PALETTE);
      drawSurroundAngleDock(c, 160, 594, 880, 46, sv?.cameraAngle, TANK_PALETTE);
    } else {
      c.fillStyle = '#14232a'; c.fillRect(796, 14, 140, 42);
      c.strokeStyle = '#334a4d'; c.lineWidth = 1; c.strokeRect(796, 14, 140, 42);
      text('360° 全景', 866, 43, 21, MUTED);
      text({ ENERGY: '能量流', OFFROAD: '越野信息', STATUS: '车辆状态', PANORAMA: '360° 全景' }[this.page], 600, 105, 32, GOLD);
      if (this.page === 'ENERGY') {
        this.car(c, 600, 270, .9); this.flow(c, t, 245);
        text(`实际 ${actualStateLabel[hybrid.state] ?? hybrid.state} · ${t.engineRunning ? '发动机运行' : '发动机停止'} · ${Math.round(t.rpm)} rpm`, 600, 421, 26);
        const targetPct = Math.round((hybrid.targetSOC && hybrid.targetSOC > 0 ? hybrid.targetSOC : hybrid.holdSOC) * 100);
        text(`SOC ${Math.round(battery.soc * 100)}%   目标SOC ${targetPct}%`, 600, 466, 30, GREEN);
        text(hybrid.evFallbackActive
          ? `纯电优先退出 · ${fallbackLabel[hybrid.evFallbackReason ?? ''] ?? '发动机已介入'}`
          : '实际能量流向 · ' + (hybrid.motorPowerW < -500 ? 'P2 → 电池' : hybrid.motorPowerW > 500 ? '电池 → P2' : '待机'),
          600, 515, 25, hybrid.evFallbackActive ? '#edbc69' : MUTED);
      } else if (this.page === 'OFFROAD') {
        this.car(c, 345, 285, 1.15); text(`${hybrid.transfer.mode}   ${hybrid.transfer.ratio.toFixed(2)} : 1`, 820, 198, 43, GOLD);
        text(`前轴 ${Math.round(hybrid.transfer.axleOutputTorques.front)} / 后轴 ${Math.round(hybrid.transfer.axleOutputTorques.rear)} Nm`, 820, 267, 29);
        text(`K0 ${Math.round(hybrid.clutchEngagement * 100)}%   ${Math.round(hybrid.clutchSlipRPM)} rpm滑差`, 820, 326, 27);
        text(`TCS ${t.indicators?.tcsOff ? '关闭' : t.indicators?.tcsActive ? '介入' : '待命'}`, 820, 384, 29, GREEN);
        text(`传动轴反力 ${Math.round(Math.abs(hybrid.transfer.centerLock?.reactionTorqueNm ?? 0))} Nm`, 345, 447, 22, MUTED);
        text(`中央${hybrid.transfer.centerLock?.engaged ? '锁止' : '开放'} · 后锁${hybrid.transfer.rearLock?.engaged ? '锁止' : '开放'} · 前锁${hybrid.transfer.frontLock ? hybrid.transfer.frontLock.engaged ? '锁止' : '开放' : '未装备'}`, 600, 466, 27, MUTED);
      } else {
        text(`电池 ${battery.temperatureC.toFixed(1)} °C   ${Math.round(battery.voltage)} V   ${Math.round(battery.current)} A`, 600, 205, 30);
        text(`可放电 ${(battery.dischargePowerW / 1000).toFixed(0)} kW   可充电 ${(battery.chargePowerW / 1000).toFixed(0)} kW`, 600, 270, 28);
        text(`车门 ${Math.round((t.driverAccess?.doorOpen ?? 0) * 100)}%   车窗 ${Math.round((t.driverAccess?.windowOpen ?? 0) * 100)}%`, 600, 335, 30);
        text(`外接充电 ${battery.state}  ${(battery.gridPowerW / 1000).toFixed(1)} kW`, 600, 400, 27, GREEN);
      }
      WHEEL_IDS.forEach((id, i) => { const tyre = t.tpmsState?.[id]; text(`${['左前', '右前', '左后', '右后'][i]} ${tyre?.valid && tyre.pressureKPa !== null ? tyre.pressureKPa + ' kPa' : '—'}`,
        160 + i * 290, 555, 25, tyre?.valid && tyre.pressureState !== 'NORMAL' ? '#edbc69' : MUTED); });
      ['ENERGY', 'OFFROAD', 'STATUS'].forEach((p, i) => { c.fillStyle = this.page === p ? '#324643' : '#14232a'; c.fillRect(i * 400 + 4, 593, 392, 53);
        text(['能量', '越野', '车况'][i]!, 200 + i * 400, 628, 26, this.page === p ? GOLD : MUTED); });
    }
    if (this.effectivePage !== 'PANORAMA') {
      text(t.fuelLevel === undefined ? '燃油 —' : `燃油 ${Math.round(t.fuelLevel * 100)}%${t.fuelLevel <= .1 ? ' · 低油量' : ''}`, 205, this.center ? 152 : 361, 25, (t.fuelLevel ?? 1) <= .1 ? '#edbc69' : WHITE);
      text(t.tpmsState?.available ? t.tpmsState.warning ? '胎压告警' : '胎压正常' : '胎压不可用', 1010, this.center ? 152 : 396, 24, t.tpmsState?.warning ? '#edbc69' : MUTED);
    }
    if (!this.center) {
      const i = t.indicators; text(`${i?.parkingBrake ? 'EPB' : ''}  ABS ${i?.absWarning ? '故障' : '就绪'}  ${i?.tcsActive ? 'TCS介入' : ''}`, 485, 396, 23, i?.absWarning ? '#edbc69' : MUTED);
      const activeLamps: Array<'position' | 'lowBeam' | 'highBeam' | 'frontFog' | 'rearFog'> = [];
      if (i?.positionLights) activeLamps.push('position');
      if (i?.headlights) activeLamps.push('lowBeam');
      if (i?.highBeam) activeLamps.push('highBeam');
      if (i?.frontFogLights || (i?.fogLights && !i?.rearFogLights)) activeLamps.push('frontFog');
      if (i?.rearFogLights) activeLamps.push('rearFog');
      activeLamps.forEach((lamp, idx) => this.drawLampIcon(c, lamp, 685 + idx * 46, 388));
      if (i?.leftTurn) text('◀', 65, 82, 34, GREEN); if (i?.rightTurn) text('▶', 1135, 82, 34, GREEN);
    }
    if (this.bootAge < .65 && Math.abs(t.speedKmh) < .1 && !t.indicators?.absWarning && !t.tpmsState?.warning) {
      c.globalAlpha = .70 * (1 - this.bootAge / .65); c.fillStyle = '#091319'; c.fillRect(0, 72, 1200, this.center ? 475 : 250);
      text('T A N K', 600, this.center ? 290 : 225, 65, GOLD); c.globalAlpha = 1;
    }
  }
}
