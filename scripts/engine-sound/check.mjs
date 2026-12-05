import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';

const args = process.argv.slice(2);
if (args.some(arg => !['--legacy-probe', '--integration-only'].includes(arg))) throw new Error('Usage: node scripts/engine-sound/check.mjs [--legacy-probe] [--integration-only]');
const integrationOnly = args.includes('--integration-only');
const legacyProbe = args.includes('--legacy-probe');
const output = resolve(integrationOnly ? 'artifacts/engine-sound-integration' : 'artifacts/engine-sound-v1.1-continuity');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(join(output, '.browser-'));
const server = await createServer({
  configFile: false, publicDir: 'public',
  cacheDir: '.vite/engine-sound-check',
  optimizeDeps: { noDiscovery: true, entries: ['scripts/engine-sound/compare.html'] },
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
});
let browser;
let socket;
const delay = ms => new Promise(done => setTimeout(done, ms));
async function waitFor(read) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try { const value = await read(); if (value) return value; } catch { /* startup */ }
    if (browser?.exitCode != null) throw new Error(`Chromium exited ${browser.exitCode}`);
    await delay(100);
  }
  throw new Error('Chromium audio check did not start');
}
try {
  await server.listen();
  const address = server.httpServer.address();
  const url = `http://127.0.0.1:${address.port}/scripts/engine-sound/compare.html`;
  const executable = process.env.ENGINE_SOUND_CHROMIUM || [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].find(existsSync);
  if (!executable) throw new Error('Set ENGINE_SOUND_CHROMIUM to a local Chromium executable.');
  browser = spawn(executable, ['--headless=new', '--no-first-run', '--disable-background-timer-throttling',
    '--autoplay-policy=no-user-gesture-required', '--remote-debugging-port=0', `--user-data-dir=${profile}`, url],
  { windowsHide: true, stdio: 'ignore' });
  let browserError;
  browser.on('error', error => { browserError = error; });
  const port = await waitFor(async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\s+/)[0]);
  if (browserError) throw browserError;
  const tab = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json())
    .find(target => target.type === 'page' && target.url === url));
  socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((done, reject) => { socket.onopen = done; socket.onerror = reject; });
  let id = 0;
  const evaluate = expression => new Promise((done, reject) => {
    const requestId = ++id;
    const timeout = setTimeout(() => { socket.removeEventListener('message', listen); reject(new Error('Browser evaluation timed out')); }, 30_000);
    function listen(message) {
      const response = JSON.parse(message.data);
      if (response.id !== requestId) return;
      clearTimeout(timeout);
      socket.removeEventListener('message', listen);
      const error = response.error?.message || response.result?.exceptionDetails?.exception?.description;
      if (error) reject(new Error(error));
      else done(response.result?.result?.value);
    }
    socket.addEventListener('message', listen);
    socket.send(JSON.stringify({ id: requestId, method: 'Runtime.evaluate',
      params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } }));
  });
  await waitFor(() => evaluate('typeof window.checkEngineSoundBanks === "function"'));
  const metrics = await evaluate('window.checkEngineSoundBanks()');
  const integration = await evaluate('window.checkGameAudioIntegration()');
  await writeFile(join(output, 'integration.json'), JSON.stringify({ metrics, integration }, null, 2) + '\n');
  console.log('integration', JSON.stringify({ metrics, integration }));
  const recordings = {};
  for (const vehicle of integrationOnly ? [] : ['mazda-mx5-club-softtop-2026', 'ferrari-458-italia', 'executive-lwb-2t']) {
    recordings[vehicle] = {};
    for (const rate of [48000, 44100]) {
      const modes = rate === 48000 ? ['sampled', 'fixed', 'v2'] : ['sampled', 'fixed'];
      for (const mode of modes) {
        const params = [vehicle, mode !== 'v2', rate, mode === 'fixed'];
        const { wav, ...result } = await evaluate(`window.captureEngineSound(...${JSON.stringify(params)})`);
        const key = `${mode}-${rate}`;
        await writeFile(join(output, `${vehicle}-${key}.wav`), Buffer.from(wav, 'base64'));
        recordings[vehicle][key] = result;
        console.log(vehicle, key, JSON.stringify(result));
      }
    }
  }
  const legacy = {};
  if (legacyProbe) {
    // Run the deprecated observer separately so it cannot interfere with the
    // main continuity cases. Fixed RPM is sufficient to reproduce the holes.
    for (const rate of [48000, 44100]) {
      const { legacyGaps } = await evaluate(`window.captureEngineSound('executive-lwb-2t',true,${rate},true,true)`);
      legacy[rate] = legacyGaps;
      console.log('legacy probe', rate, JSON.stringify({ gaps: legacyGaps.length,
        matched: legacyGaps.filter(gap => gap.contiguousAt !== null).length }));
    }
  }
  await writeFile(join(output, 'comparison.json'), JSON.stringify({ metrics, recordings, legacy }, null, 2) + '\n');
  console.log(JSON.stringify(metrics));
} finally {
  socket?.close();
  if (browser?.exitCode === null) {
    const closed = new Promise(done => browser.once('exit', done));
    browser.kill();
    await Promise.race([closed, delay(3000)]);
  }
  await server.close();
  if (dirname(profile) !== output) throw new Error('Unexpected browser profile directory');
  await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
}
