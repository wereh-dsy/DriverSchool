import { defineConfig } from 'vite';
import { VEHICLE_CATALOG } from './src/vehicle/VehicleCatalog';
import { DRIVING_GROUND_CATALOG } from './src/world/DrivingGroundCatalog';
import { vehicleViewModel } from './src/game/GameUIViewModels';
import { readFileSync, statSync, existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { compileCityRuntimeData } from './src/world/city/CityRuntimeData';
import { vehicleAudioAssets } from './scripts/vehicle-audio/assets';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));
const citySourcePath = 'src/world/regional/regional-main.json';
const citySourceText = readFileSync(new URL(`./${citySourcePath}`, import.meta.url), 'utf8');
const citySource = JSON.parse(citySourceText) as { id: string; name: string; version: number; schemaVersion?: number };
const citySourceHash = createHash('sha256').update(citySourceText).digest('hex');
const citySourceMeta = {
  key: 'regional-main', path: citySourcePath, name: citySource.name, version: citySource.version,
  schemaVersion: citySource.schemaVersion ?? 1, sha256: citySourceHash, sizeBytes: Buffer.byteLength(citySourceText),
};

// Deterministic validation/normalization/topology run once at build/server start,
// not on the player's main thread. Content hashing covers compiler output too.
const cityRuntime = JSON.stringify(compileCityRuntimeData(citySource));
const cityRuntimeName = `assets/city-main.runtime-${createHash('sha256').update(cityRuntime).digest('hex').slice(0, 12)}.json`;
const packageVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
const physicsHash = createHash('sha256');
for (const source of ['VehicleDynamics', 'ChassisDynamics', 'SuspensionSystem', 'VehicleContactSystem', 'CollisionSystem'])
  physicsHash.update(readFileSync(new URL(`./src/vehicle/physics/${source}.ts`, import.meta.url)));
const buildVersion = `${packageVersion}+physics.${physicsHash.digest('hex').slice(0, 12)}`;
const soundBankAssets = vehicleAudioAssets(projectRoot);

/** Read-only CityMap sources the 2D studio may open, plus the export folder for
 * Agent planning packages. Authored map files are never written by this API. */
const CITYMAP_MAP_FILES = [
  { key: 'city-alpha', path: 'src/world/city/maps/city-alpha.json' },
  { key: 'city-main', path: 'src/world/city/maps/city-main.json' },
  { key: 'preset-showcase', path: 'src/world/city/maps/preset-showcase.json' },
  { key: 'editor-test', path: 'src/editor/maps/editor-test.json' },
  { key: 'regional-main', path: 'src/world/regional/regional-main.json' },
] as const;
const cityMapCache = new Map<string, { stamp: string; meta: Record<string, unknown>; text: string }>();
const EXPORT_ROOT = resolve(projectRoot, 'artifacts/citymap-exports');
const EXPORT_FILES = new Set(['preview.svg', 'planned-map.json', 'changes.json', 'instructions.md', 'manifest.json', 'task.json', 'context.json', 'constraints.json', 'operations.json', 'references.json', 'studio-instructions.legacy.md', 'studio-preview.legacy.svg']);

function cityMapEntry(key: string) {
  const entry = CITYMAP_MAP_FILES.find(item => item.key === key);
  if (!entry) return undefined;
  const absolute = resolve(projectRoot, entry.path);
  const stats = statSync(absolute);
  const stamp = `${stats.size}:${stats.mtimeMs}`;
  const cached = cityMapCache.get(key);
  if (cached && cached.stamp === stamp) return cached;
  const text = readFileSync(absolute, 'utf8');
  const parsed = JSON.parse(text) as { name?: string; version?: number; schemaVersion?: number };
  const meta = {
    key, path: entry.path, name: parsed.name ?? key, version: parsed.version ?? 1,
    schemaVersion: parsed.schemaVersion ?? 1,
    sha256: createHash('sha256').update(text).digest('hex'),
    sizeBytes: Buffer.byteLength(text), kind: 'raw' as const,
  };
  const record = { stamp, meta, text };
  cityMapCache.set(key, record);
  return record;
}

function sendJson(response: ServerResponse, statusCode: number, payload: unknown): void {
  response.statusCode = statusCode;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(payload));
}

async function readJsonBody(request: IncomingMessage, limitBytes: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limitBytes) throw new Error('payload-too-large');
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

interface MiddlewareServer { middlewares: { use: (handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void } }

function cityMapStudioPlugin() {
  return {
    name: 'citymap-studio-dev-api',
    configureServer(server: MiddlewareServer) {
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? '/', 'http://127.0.0.1');
        if (!url.pathname.startsWith('/__citymap/')) { next(); return; }
        void (async () => {
          try {
            if (url.pathname === '/__citymap/maps' && request.method === 'GET') {
              const maps = CITYMAP_MAP_FILES.map(item => cityMapEntry(item.key)).filter(Boolean).map(entry => entry!.meta);
              sendJson(response, 200, { maps });
              return;
            }
            if (url.pathname === '/__citymap/map' && request.method === 'GET') {
              const entry = cityMapEntry(url.searchParams.get('key') ?? '');
              if (!entry) { sendJson(response, 404, { error: 'unknown-map' }); return; }
              response.statusCode = 200;
              response.setHeader('Content-Type', 'application/json; charset=utf-8');
              response.setHeader('Cache-Control', 'no-store');
              response.end(`{"meta":${JSON.stringify(entry.meta)},"map":${entry.text}}`);
              return;
            }
            if (url.pathname === '/__citymap/export' && request.method === 'GET') {
              sendJson(response, 200, { available: true, root: 'artifacts/citymap-exports' });
              return;
            }
            if (url.pathname === '/__citymap/export' && request.method === 'POST') {
              let body: { directory?: string; files?: Record<string, string> };
              try {
                body = await readJsonBody(request, 180 * 1024 * 1024) as { directory?: string; files?: Record<string, string> };
              } catch (error) {
                sendJson(response, (error as Error).message === 'payload-too-large' ? 413 : 400, { error: (error as Error).message });
                return;
              }
              const files = body.files ?? {};
              const names = Object.keys(files);
              if (!names.length || names.some(name => !EXPORT_FILES.has(name) || typeof files[name] !== 'string')) {
                sendJson(response, 400, { error: 'invalid-files', allowed: [...EXPORT_FILES] });
                return;
              }
              const safeDirectory = (body.directory ?? '')
                .normalize('NFKC').replace(/[^\p{Script=Han}\p{Letter}\p{Number}_-]+/gu, '-')
                .replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || `export-${Date.now()}`;
              await mkdir(EXPORT_ROOT, { recursive: true });
              let directory = safeDirectory;
              for (let suffix = 2; existsSync(resolve(EXPORT_ROOT, directory)); suffix++) directory = `${safeDirectory}-${suffix}`;
              const absolute = resolve(EXPORT_ROOT, directory);
              if (!absolute.startsWith(EXPORT_ROOT)) { sendJson(response, 400, { error: 'invalid-directory' }); return; }
              await mkdir(absolute, { recursive: true });
              const written: string[] = [];
              for (const name of names) {
                await writeFile(resolve(absolute, name), files[name]!, 'utf8');
                written.push(name);
              }
              sendJson(response, 200, { directory: `artifacts/citymap-exports/${directory}`, files: written });
              return;
            }
            sendJson(response, 404, { error: 'not-found' });
          } catch (error) {
            console.error('[citymap]', error);
            sendJson(response, 500, { error: String(error) });
          }
        })();
      });
    },
  };
}

// Only the editor Reload endpoint is public. Map recipes/selftests are source,
// and small built-in maps travel in the runtime bundle. City Main is fetched on selection.
export default defineConfig({
  publicDir: false, cacheDir: '.vite/browser', worker: { format: 'es' },
  server: { watch: { ignored: ['**/.desktop/**', '**/release/**', '**/.tmp-*/**', '**/.checkpoint-builds/**', '**/.*.tmpdir/**', '**/*.tmp'] } },
  optimizeDeps: { noDiscovery: true, include: ['three', 'three/addons/utils/BufferGeometryUtils.js', 'three/addons/controls/OrbitControls.js'], holdUntilCrawlEnd: false },
  build: {
    manifest: true,
    // Menu, car catalog, editors and map data are already separate lazy entries.
    // The remaining gameplay code is one eagerly loaded bundle whose domains
    // import each other both ways (vehicle <-> world <-> game), so splitting it
    // by directory would only create circular chunks. Largest chunks today are
    // the renderer runtime (~2.9 MB) and gameplay (~2.0 MB); keep the threshold
    // just above that measured baseline so the warning still reports growth.
    chunkSizeWarningLimit: 3072,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        citymap: fileURLToPath(new URL('./citymap.html', import.meta.url)),
        citybuilder: fileURLToPath(new URL('./citybuilder.html', import.meta.url)),
      },
    },
  },
  define: {
    __CITY_MAIN_RUNTIME_URL__: JSON.stringify(`./${cityRuntimeName}`),
    __CITYMAP_MAIN_META__: JSON.stringify(citySourceMeta),
    __DRIVERGAME_BUILD_VERSION__: JSON.stringify(buildVersion),
  },
  plugins: [{
    name: 'citymap-config',
    resolveId(id) { if (id === 'virtual:citymap-config') return '\0virtual:citymap-config'; },
    load(id) {
      if (id !== '\0virtual:citymap-config') return;
      return `export const CITYMAP_MAIN_META = ${JSON.stringify(citySourceMeta)};\nexport const CITY_MAIN_RUNTIME_URL = ${JSON.stringify(`./${cityRuntimeName}`)};`;
    },
  }, {
    name: 'editor-reload-map',
    resolveId(id) { if (id === 'virtual:game-catalog') return '\0virtual:game-catalog'; },
    load(id) { if (id === '\0virtual:game-catalog') return `export const vehicles = ${JSON.stringify(VEHICLE_CATALOG.map(vehicleViewModel))}; export const maps = ${JSON.stringify(DRIVING_GROUND_CATALOG.map(g => ({id:g.id,name:g.displayName,description:g.description})))};`; },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== `/${cityRuntimeName}`) return next();
        res.setHeader('Content-Type', 'application/json'); res.end(cityRuntime);
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: cityRuntimeName, source: cityRuntime });
      this.emitFile({ type: 'asset', fileName: 'city-alpha.json',
        source: readFileSync(new URL('./src/world/city/maps/city-alpha.json', import.meta.url), 'utf8') });
    },
  }, {
    name: 'vehicle-sound-bank-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = req.url?.split('?')[0]?.slice(1);
        const asset = file ? soundBankAssets.get(file) : undefined;
        if (!asset) return next();
        res.setHeader('Content-Type', file!.endsWith('.wav') ? 'audio/wav' : 'application/json');
        res.end(asset.source);
      });
    },
    generateBundle() {
      for (const [fileName, asset] of soundBankAssets) {
        this.emitFile({ type: 'asset', fileName, source: asset.source });
      }
    },
  }, cityMapStudioPlugin()],
});
