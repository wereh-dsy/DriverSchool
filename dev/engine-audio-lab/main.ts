import './style.css';
import { V2LabBackend, labVehicle, labConfiguration } from './V2Backend';
import { LabTransport } from './Transport';
import { createPreset, presetNames, type PresetName } from './Presets';
import { ignitionPhases, parseTimeline, sampleTimeline, type LabState, type LabTimeline } from './Timeline';

if (!import.meta.env.DEV) throw new Error('Engine Audio Lab is available in development only.');
const root = document.querySelector<HTMLDivElement>('#lab')!;
root.innerHTML = `
<header><div><span class="eyebrow">DRIVERSCHOOL / ENGINEERING TOOLS</span><h1>Engine Audio Lab <small>01 / V2 BASELINE</small></h1></div><span id="audio-status" class="badge">AUDIO INACTIVE</span></header>
<section class="transport"><div class="vehicle"><strong>MX-5 Miata Club · 2026</strong><span>2.0 NA I4 · 6MT · 独立 V2 后端</span></div>
<button id="play" class="primary">Play</button><button id="pause">Pause</button><button id="resume">Resume</button><button id="reset">Reset</button>
<label><input id="loop" type="checkbox"> Loop</label><label>Speed <select id="playback-speed"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select></label><button id="dispose">关闭音频</button></section>
<main><section class="panel controls"><h2>ENGINE INPUTS <small>输入独立控制</small></h2><div id="parameters"></div>
<label class="row">Gear<select id="gear"><option value="-1">R</option><option value="0" selected>N</option>${[1,2,3,4,5,6].map(n => `<option>${n}</option>`).join('')}</select></label>
<label class="row">Engine Running<input id="running" type="checkbox" checked></label>
<label class="row">Ignition Phase<select id="phase">${ignitionPhases.map(p => `<option ${p === 'RUNNING' ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
<label class="row">Cockpit<input id="cockpit" type="checkbox" checked></label>
<p class="note">编辑参数进入 Manual 工况；RPM、油门与负载互不推导。V2 内部仍保留现有负载整形与 25 Hz 平滑。</p><p class="note">MX-5 为自然吸气车型：Boost 输入可记录，但不会生成涡轮声。</p></section>
<section class="analysis"><div class="panel"><h2>OUTPUT WAVEFORM <small>POST MASTER / COMPRESSOR</small></h2><canvas id="waveform" width="900" height="220"></canvas><div class="axis"><span>−1</span><span id="wave-scale">TIME DOMAIN · 2048 SAMPLES</span><span>+1</span></div></div>
<div class="panel"><h2>FREQUENCY SPECTRUM <small>LOG FREQUENCY / dBFS</small></h2><canvas id="spectrum" width="900" height="260"></canvas><div class="axis"><span>20 Hz</span><span>100</span><span>1k</span><span>10k</span><span>24k</span></div></div>
<div class="panel timeline"><h2 id="preset-title">Idle</h2><progress id="progress" value="0" max="8"></progress><div class="axis"><span id="time">0.000 / 8.000 s</span><span>120 Hz CONTROL GRID + KEYFRAME EVENTS</span></div><div id="presets" class="presets">${presetNames.map(name => `<button data-preset="${name}">${name}</button>`).join('')}</div>
<div class="files"><button id="export">Export JSON</button><button id="import">Import JSON</button><input id="file" type="file" accept="application/json,.json" hidden></div></div></section>
<aside class="panel"><h2>LIVE TELEMETRY</h2><div id="readouts"></div><h2>SOURCE RESPONSE</h2><div id="response"></div><h2>EVENT MONITOR</h2><pre id="events">等待播放</pre></aside></main>
<footer><span id="message" role="status">点击 Play 激活音频。Pause 会冻结时间并暂停输出；Reset 返回工况起点。</span><span>DEV ONLY · NO DRIVING SCENE</span></footer>`;

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const backend = new V2LabBackend();
const initial = createPreset('Idle', labConfiguration, labVehicle.acousticProfile.engine!.idleRPM, labVehicle.acousticProfile.engine!.redlineRPM);
const transport = new LabTransport(initial, [backend]);
const editable = { ...initial.keyframes[0]!.state };
type Parameter = 'rpm' | 'throttle' | 'engineLoad' | 'boostPressureBar' | 'vehicleSpeed' | 'acceleration';
const parameters: Array<{ key: Parameter; label: string; unit: string; min: number; max: number; step: number; scale: number }> = [
  { key: 'rpm', label: 'Engine RPM', unit: 'rpm', min: 0, max: labVehicle.acousticProfile.engine!.maxRPM, step: 1, scale: 1 },
  { key: 'throttle', label: 'Throttle', unit: '%', min: 0, max: 100, step: 0.1, scale: 100 },
  { key: 'engineLoad', label: 'Engine Load', unit: '%', min: 0, max: 100, step: 0.1, scale: 100 },
  { key: 'boostPressureBar', label: 'Boost', unit: 'bar', min: 0, max: 5, step: 0.01, scale: 1 },
  { key: 'vehicleSpeed', label: 'Speed', unit: 'm/s', min: 0, max: 150, step: 0.1, scale: 1 },
  { key: 'acceleration', label: 'Acceleration', unit: 'm/s²', min: -30, max: 30, step: 0.1, scale: 1 },
];
element('parameters').innerHTML = parameters.map(p => `<div class="parameter"><label for="${p.key}-number">${p.label}<span>${p.unit}</span></label><div><input id="${p.key}" aria-label="${p.label} slider" type="range" min="${p.min}" max="${p.max}" step="${p.step}"><input id="${p.key}-number" type="number" min="${p.min}" max="${p.max}" step="${p.step}"></div></div>`).join('');
let controlTimer: ReturnType<typeof setInterval> | undefined;
let animation = 0, lastDraw = 0, disposed = false, busy = false;
const wave = new Float32Array(2048), frequencies = new Float32Array(1024);
const waveform = element<HTMLCanvasElement>('waveform'), spectrum = element<HTMLCanvasElement>('spectrum');
const waveContext = waveform.getContext('2d')!, spectrumContext = spectrum.getContext('2d')!;

function syncControls(state: LabState): void {
  Object.assign(editable, state);
  for (const p of parameters) {
    for (const id of [p.key, `${p.key}-number`]) {
      const input = element<HTMLInputElement>(id);
      if (document.activeElement !== input) input.value = (state[p.key] * p.scale).toFixed(p.step < 1 ? 1 : 0);
    }
  }
  element<HTMLSelectElement>('gear').value = String(state.gearNumber);
  element<HTMLInputElement>('running').checked = state.engineRunning;
  element<HTMLSelectElement>('phase').value = state.ignitionPhase;
  element<HTMLInputElement>('cockpit').checked = state.cockpit;
}
function manual(patch: Partial<LabState>): void {
  Object.assign(editable, patch);
  const state = { ...editable };
  const timeline: LabTimeline = { ...initial, name: 'Manual', duration: 30, keyframes: [{ time: 0, state }, { time: 30, state: { ...state } }] };
  transport.load(timeline, false);
  syncControls(state);
  element('message').textContent = 'Manual：输入彼此独立。导出将保存当前恒定工况；Play 可从起点复现。';
}
for (const p of parameters) {
  for (const id of [p.key, `${p.key}-number`]) element<HTMLInputElement>(id).addEventListener('input', event => {
    const value = (event.target as HTMLInputElement).valueAsNumber;
    if (Number.isFinite(value) && value >= p.min && value <= p.max) manual({ [p.key]: value / p.scale });
  });
}
element<HTMLSelectElement>('gear').onchange = () => { const gearNumber = Number(element<HTMLSelectElement>('gear').value); manual({ gearNumber, targetGearNumber: gearNumber }); };
element<HTMLInputElement>('running').onchange = () => manual({ engineRunning: element<HTMLInputElement>('running').checked });
element<HTMLSelectElement>('phase').onchange = () => manual({ ignitionPhase: element<HTMLSelectElement>('phase').value as LabState['ignitionPhase'] });
element<HTMLInputElement>('cockpit').onchange = () => manual({ cockpit: element<HTMLInputElement>('cockpit').checked });
function ensurePump(): void {
  if (controlTimer !== undefined || !transport.playing) return;
  controlTimer = setInterval(() => {
    try { transport.tick(); } catch (error) { element('message').textContent = String(error); void transport.pause(); }
    if (!transport.playing) { clearInterval(controlTimer); controlTimer = undefined; }
  }, 8);
}
async function action(work: () => Promise<void>): Promise<void> {
  if (busy || disposed) return;
  busy = true;
  const buttons = root.querySelectorAll<HTMLButtonElement>('.transport button:not(#dispose), #presets button, .files button');
  for (const button of buttons) button.disabled = true;
  try { await work(); if (document.hidden) await transport.pause(); ensurePump(); }
  catch (error) { element('message').textContent = String(error); }
  finally { busy = false; if (!disposed) for (const button of buttons) button.disabled = false; }
}
element('play').onclick = () => void action(() => transport.play(true));
element('pause').onclick = () => void action(() => transport.pause());
element('resume').onclick = () => void action(() => transport.play());
element('reset').onclick = () => void action(async () => { await transport.pause(); transport.reset(); syncControls(transport.timeline.keyframes[0]!.state); });
element<HTMLInputElement>('loop').onchange = () => { transport.loop = element<HTMLInputElement>('loop').checked; };
element<HTMLSelectElement>('playback-speed').onchange = () => transport.setSpeed(Number(element<HTMLSelectElement>('playback-speed').value));
element('presets').onclick = event => {
  const name = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-preset]')?.dataset.preset as PresetName | undefined;
  if (name) void action(async () => {
    await transport.pause();
    transport.load(createPreset(name, labConfiguration, labVehicle.acousticProfile.engine!.idleRPM, labVehicle.acousticProfile.engine!.redlineRPM));
    syncControls(transport.timeline.keyframes[0]!.state);
  });
};
element('export').onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(transport.timeline, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = `mx5-${transport.timeline.name.toLowerCase().replaceAll(' ', '-')}.json`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
element('import').onclick = () => element<HTMLInputElement>('file').click();
element<HTMLInputElement>('file').onchange = () => void action(async () => {
  const file = element<HTMLInputElement>('file').files?.[0];
  if (!file) return;
  if (file.size > 1_000_000) throw new Error('时间线文件超过 1 MB。');
  const timeline = parseTimeline(await file.text(), labConfiguration);
  await transport.pause(); transport.load(timeline); syncControls(timeline.keyframes[0]!.state);
  element<HTMLInputElement>('file').value = '';
  element('message').textContent = '时间线已恢复；点击 Play 重复播放。';
});
async function dispose(): Promise<void> {
  if (disposed) return;
  disposed = true;
  clearInterval(controlTimer); controlTimer = undefined; cancelAnimationFrame(animation);
  await transport.dispose();
  element('audio-status').textContent = 'AUDIO DISPOSED';
  for (const input of root.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('button,input,select')) input.disabled = true;
  element('message').textContent = '音频 Context 与分析节点已释放。重新打开或刷新页面可开始新实验。';
}
element('dispose').onclick = () => void dispose();
window.addEventListener('pagehide', () => { void dispose(); });
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && !disposed) void transport.pause(); });
if (import.meta.hot) import.meta.hot.dispose(() => { void dispose(); });

function grid(context: CanvasRenderingContext2D, canvas: HTMLCanvasElement): void {
  context.fillStyle = '#11191f'; context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = '#26343d'; context.lineWidth = 1; context.beginPath();
  for (let n = 1; n < 8; n++) { const x = n * canvas.width / 8; context.moveTo(x, 0); context.lineTo(x, canvas.height); }
  for (let n = 1; n < 4; n++) { const y = n * canvas.height / 4; context.moveTo(0, y); context.lineTo(canvas.width, y); }
  context.stroke();
}
function draw(now: number): void {
  if (disposed) return;
  animation = requestAnimationFrame(draw);
  if (now - lastDraw < 33) return;
  lastDraw = now;
  const analyser = backend.analyser;
  wave.fill(0); frequencies.fill(-100);
  if (analyser && backend.state === 'running') { analyser.getFloatTimeDomainData(wave); analyser.getFloatFrequencyData(frequencies); }
  grid(waveContext, waveform); waveContext.strokeStyle = '#63d6b3'; waveContext.lineWidth = 1.5; waveContext.beginPath();
  let square = 0, peak = 0;
  for (const value of wave) { square += value ** 2; peak = Math.max(peak, Math.abs(value)); }
  const displayGain = peak > 0 ? Math.max(1, Math.min(128, 0.85 / peak)) : 1;
  element('wave-scale').textContent = `2048 SAMPLES · DISPLAY ×${displayGain.toFixed(1)} · SCALE ±${(1 / displayGain).toFixed(3)} FS`;
  for (let i = 0; i < wave.length; i++) { const x = i * waveform.width / (wave.length - 1), y = waveform.height * (0.5 - wave[i]! * displayGain * 0.48); if (!i) waveContext.moveTo(x, y); else waveContext.lineTo(x, y); }
  waveContext.stroke(); grid(spectrumContext, spectrum); spectrumContext.strokeStyle = '#80b7ec'; spectrumContext.beginPath();
  const nyquist = analyser ? (analyser.context.sampleRate / 2) : 24000;
  for (let x = 0; x < spectrum.width; x++) {
    const hz = 20 * (nyquist / 20) ** (x / spectrum.width), bin = Math.min(frequencies.length - 1, Math.round(hz / nyquist * frequencies.length));
    const db = Math.max(-100, Math.min(0, frequencies[bin]!)); const y = -db / 100 * spectrum.height;
    if (!x) spectrumContext.moveTo(x, y); else spectrumContext.lineTo(x, y);
  }
  spectrumContext.stroke();
  const state = { ...editable }; sampleTimeline(transport.timeline, transport.time, state); syncControls(state);
  element('audio-status').textContent = `${backend.state.toUpperCase()} · ${transport.playing ? 'PLAYING' : 'PAUSED'}`;
  element('preset-title').textContent = transport.timeline.name;
  element<HTMLProgressElement>('progress').max = transport.timeline.duration; element<HTMLProgressElement>('progress').value = transport.time;
  element('time').textContent = `${transport.time.toFixed(3)} / ${transport.timeline.duration.toFixed(3)} s`;
  const rms = Math.sqrt(square / wave.length), db = rms > 0 ? (20 * Math.log10(rms)).toFixed(1) : '−∞';
  element('readouts').innerHTML = `<dl><dt>RPM</dt><dd>${state.rpm.toFixed(0)}</dd><dt>LOAD</dt><dd>${(state.engineLoad * 100).toFixed(1)} %</dd><dt>THROTTLE</dt><dd>${(state.throttle * 100).toFixed(1)} %</dd><dt>OUTPUT RMS</dt><dd>${db} dBFS</dd><dt>IGNITION</dt><dd>${state.ignitionPhase}</dd><dt>GEAR</dt><dd>${state.gearNumber}</dd></dl>`;
  const d = backend.engine.getDiagnostics();
  element('response').innerHTML = `<dl><dt>Firing</dt><dd>${d.mixState.firingHz.toFixed(1)} Hz</dd><dt>V2 load</dt><dd>${(d.mixState.smoothedLoad * 100).toFixed(1)} %</dd><dt>Nodes</dt><dd>${d.persistentNodeCount}</dd><dt>Transients</dt><dd>${d.transientStats.activeVoices}</dd><dt>Wave cache</dt><dd>${d.periodicWaveCacheSize}</dd></dl>`;
  element('events').textContent = backend.events.slice(-10).map(event => `${event.time.toFixed(3)}  ${event.type}`).join('\n') || '等待状态事件';
  if (transport.warning) element('message').textContent = transport.warning;
}
syncControls(editable); animation = requestAnimationFrame(draw);
// Development inspection surface used by the focused browser smoke test.
Object.assign(window, { engineAudioLab: { backend, transport, dispose, exportTimeline: () => JSON.stringify(transport.timeline), importTimeline: (text: string) => {
  if (transport.playing) throw new Error('Pause before importing.');
  transport.load(parseTimeline(text, labConfiguration));
} } });
