import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createServer } from 'node:net';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const noOpen = args.some(arg => /^--?no-?open$/i.test(arg));
const portIndex = args.findIndex(arg => /^--?port$/i.test(arg));
const firstPort = portIndex >= 0 ? Number(args[portIndex + 1]) : 5173;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function free(port) {
  return await new Promise(resolvePort => {
    const server = createServer();
    server.on('error', () => resolvePort(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolvePort(true)));
  });
}

async function runningBuilder(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/__citybuilder/health`, { signal: AbortSignal.timeout(500) });
    return response.ok && (await response.json()).tool === 'drivergame-citybuilder';
  } catch { return false; }
}

function open(port) {
  const url = `http://127.0.0.1:${port}/citybuilder.html`;
  console.log(`City Builder ready: ${url}`);
  if (noOpen) return;
  const child = process.platform === 'win32'
    ? spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true, stdio: 'ignore' })
    : spawn('xdg-open', [url], { stdio: 'ignore' });
  child.on('error', () => console.log('Open the URL above in your browser.'));
  child.unref();
}

try {
  if (!Number.isInteger(firstPort) || firstPort < 1 || firstPort > 65515) throw new Error('Port must be 1–65515.');
  let available;
  let reuse = false;
  for (let port = firstPort; port < firstPort + 20; port++) {
    if (await free(port)) { available = port; break; }
    if (await runningBuilder(port)) { available = port; reuse = true; break; }
  }
  if (available === undefined) throw new Error('All 20 candidate ports are busy. Use --port <number>.');
  if (reuse) {
    open(available);
  } else {
    const vite = resolve(root, 'node_modules/vite/bin/vite.js');
    if (!existsSync(vite)) throw new Error('Dependencies are missing. Install with pnpm install, then launch again.');
    const server = spawn(process.execPath, [vite, '--config', 'vite.citybuilder.config.ts', '--host', '127.0.0.1', '--port', String(available), '--strictPort'], { cwd: root, windowsHide: true, stdio: 'inherit' });
    let exited = false;
    server.on('exit', code => { exited = true; process.exitCode = code ?? 1; });
    process.on('SIGINT', () => server.kill());
    process.on('SIGTERM', () => server.kill());
    let ready = false;
    for (let attempt = 0; attempt < 240 && !exited; attempt++) {
      try {
        const response = await fetch(`http://127.0.0.1:${available}/citybuilder.html`, { signal: AbortSignal.timeout(3000) });
        if (response.ok && (await response.text()).includes('citybuilder-root')) { ready = true; break; }
      } catch { /* not ready */ }
      await sleep(250);
    }
    if (!ready) { server.kill(); throw new Error('City Builder did not become ready within 60 seconds.'); }
    open(available);
  }
} catch (error) {
  console.error(String(error));
  process.exitCode = 1;
}
