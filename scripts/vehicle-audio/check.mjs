import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { assets } from './report.mjs';
const output = resolve('artifacts/vehicle-audio-integration'), profile = await mkdtemp(join(output, '.browser-'));
const server = await createServer({ configFile: false, publicDir: false, cacheDir: '.vite/vehicle-audio-check',
  optimizeDeps: { noDiscovery: true, entries: ['scripts/vehicle-audio/check.html'] },
  plugins: [{ name: 'verified-audio-test-assets', configureServer(server) { server.middlewares.use((req, res, next) => {
    const path = req.url?.split('?')[0]?.slice(1), asset = path ? assets.get(path) : undefined;
    if (!asset) return next(); res.setHeader('Content-Type', path.endsWith('.wav') ? 'audio/wav' : 'application/json'); res.end(asset.source);
  }); } }], server: { host: '127.0.0.1', port: 0, hmr: false, watch: null } });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let browser, socket;
async function waitFor(read) {
  const end = Date.now() + 30000;
  while (Date.now() < end) { try { const value = await read(); if (value) return value; } catch {} await delay(100); }
  throw new Error('Audio browser did not become ready');
}
try {
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/scripts/vehicle-audio/check.html`;
  const executable = process.env.ENGINE_SOUND_CHROMIUM || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync);
  if (!executable) throw new Error('Local Chromium required');
  browser = spawn(executable, ['--headless=new', '--no-first-run', '--disable-background-timer-throttling',
    '--autoplay-policy=no-user-gesture-required', '--remote-debugging-port=0', `--user-data-dir=${profile}`, url], { windowsHide: true, stdio: 'ignore' });
  const port = await waitFor(async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\s+/)[0]);
  const tab = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(tab => tab.type === 'page' && tab.url === url));
  socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((done, reject) => { socket.onopen = done; socket.onerror = reject; });
  let id = 0;
  const evaluate = expression => new Promise((done, reject) => {
    const requestId = ++id;
    const timeout = setTimeout(() => { socket.removeEventListener('message', listen); reject(new Error('Evaluation timeout: ' + expression)); }, 90000);
    function listen(message) {
      const response = JSON.parse(message.data); if (response.id !== requestId) return;
      clearTimeout(timeout); socket.removeEventListener('message', listen);
      const error = response.error?.message || response.result?.exceptionDetails?.exception?.description;
      if (error) reject(new Error(error)); else done(response.result?.result?.value);
    }
    socket.addEventListener('message', listen);
    socket.send(JSON.stringify({ id: requestId, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } }));
  });
  await waitFor(() => evaluate('typeof window.setupVehicleAudio === "function"'));
  const result = { status: 'RUNNING', legacy: await evaluate('window.checkGameAudioIntegration()'), rates: {} };
  console.log('ICE/startup regression', JSON.stringify(result.legacy));
  for (const rate of [48000, 44100]) {
    await evaluate(`window.setupVehicleAudio(${rate})`);
    const ids = await evaluate('window.vehicleAudioIds'), vehicles = [];
    for (const id of ids) {
      const vehicle = await evaluate(`window.checkVehicleAudio(${JSON.stringify(id)})`); vehicles.push(vehicle);
      console.log(rate, id, vehicle.status);
    }
    const physical = await evaluate('window.checkPhysicalAudioTelemetry()');
    const traffic = await evaluate('window.checkVehicleAudioTraffic()');
    const faults = await evaluate('window.checkVehicleAudioFaults()');
    const stress = await evaluate('window.checkVehicleAudioStress()');
    const performance = await evaluate('window.finishVehicleAudio()');
    const recordings = [];
    for (const id of ['tesla-model-3-rwd', 'xiaomi-su7-max-2026', 'porsche-taycan-4s']) {
      for (const fixed of [false, true]) {
        const { wav, ...metrics } = await evaluate(`window.captureVehicleAudio(${JSON.stringify(id)},${rate},${fixed})`);
        const file = `${id}-${fixed ? 'fixed' : 'sweep-regen'}-${rate}.wav`;
        await writeFile(join(output, file), Buffer.from(wav, 'base64')); recordings.push({ file, ...metrics });
      }
    }
    const { wav: aiWav, ...aiMetrics } = await evaluate(`window.captureVehicleAudio('tesla-model-3-rwd',${rate},false,true)`);
    const aiFile = `tesla-model-3-rwd-ai-${rate}.wav`;
    await writeFile(join(output, aiFile), Buffer.from(aiWav, 'base64')); recordings.push({ file: aiFile, ...aiMetrics });
    result.rates[rate] = { vehicles, physical, traffic, faults, stress, performance, recordings };
    await writeFile(join(output, 'runtime.json'), JSON.stringify(result, null, 2) + '\n');
    console.log('runtime', rate, JSON.stringify({ traffic, performance }));
  }
  result.status = 'PASS'; await writeFile(join(output, 'runtime.json'), JSON.stringify(result, null, 2) + '\n');
} finally {
  socket?.close(); browser?.kill(); await server.close(); await delay(500);
  if (dirname(profile) !== output) throw new Error('Unexpected profile path');
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
