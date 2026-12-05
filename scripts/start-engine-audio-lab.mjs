import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const noOpen = args.includes('--no-open');
const portIndex = args.indexOf('--port');
const firstPort = portIndex >= 0 ? Number(args[portIndex + 1]) : 5196;
const route = '/dev/engine-audio-lab/';

async function ready(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { signal: AbortSignal.timeout(1000) });
    return response.ok && (await response.text()).includes('<title>DriverSchool · Engine Audio Lab</title>');
  } catch { return false; }
}

async function free(port) {
  return new Promise(resolvePort => {
    const probe = createServer();
    probe.once('error', () => resolvePort(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolvePort(true)));
  });
}

function open(port) {
  const url = `http://127.0.0.1:${port}${route}`;
  console.log(`Engine Audio Lab ready: ${url}`);
  console.log('Click Play in the page to enable audio. Close this server window to stop the lab.');
  if (noOpen) return;
  const browser = process.platform === 'win32'
    ? spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true, stdio: 'ignore' })
    : spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore' });
  browser.on('error', () => console.log('Open the URL above in your browser.'));
  browser.unref();
}

try {
  if (!Number.isInteger(firstPort) || firstPort < 1 || firstPort > 65515) throw new Error('Port must be 1–65515.');
  let port, reuse = false;
  for (let candidate = firstPort; candidate < firstPort + 20; candidate++) {
    if (await free(candidate)) { port = candidate; break; }
    if (await ready(candidate)) { port = candidate; reuse = true; break; }
  }
  if (port === undefined) throw new Error('All 20 candidate ports are busy. Use --port <number>.');
  if (reuse) {
    console.log('Reusing the running lab server. Close its original window to stop it.');
    open(port);
  } else {
    const vite = resolve(root, 'node_modules/vite/bin/vite.js');
    if (!existsSync(vite)) throw new Error('Dependencies are missing. Run pnpm install first.');
    const server = spawn(process.execPath, [vite, '--config', 'vite.engine-audio-lab.config.ts', '--port', String(port), '--strictPort'],
      { cwd: root, windowsHide: true, stdio: 'inherit' });
    let exited = false;
    server.on('error', error => { exited = true; console.error(error.message); process.exitCode = 1; });
    server.on('exit', code => { exited = true; process.exitCode = code ?? 1; });
    process.on('SIGINT', () => server.kill());
    process.on('SIGTERM', () => server.kill());
    let available = false;
    const deadline = Date.now() + 30_000;
    while (!exited && Date.now() < deadline) {
      if (await ready(port)) { available = true; break; }
      await new Promise(resolveDelay => setTimeout(resolveDelay, 250));
    }
    if (!available) { server.kill(); throw new Error('Engine Audio Lab did not become ready within 30 seconds.'); }
    open(port);
  }
} catch (error) {
  console.error(String(error));
  process.exitCode = 1;
}
