import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import interchangeReferences from './src/citybuilder/InterchangeReferenceCatalog.json';

// This 2D planner has no dependency on the game catalogs, Three.js or compiled maps.
export default defineConfig({
  publicDir: false,
  cacheDir: '.vite/citybuilder',
  plugins: [{
    name: 'citybuilder-ready',
    configureServer(server) {
      // Serve only the small reference library; keep the game's large public asset tree disabled.
      server.middlewares.use('/citybuilder/interchange-references/', async (request, response, next) => {
        const filename = (request.url ?? '').split('?')[0]?.replace(/^\//, '');
        const reference = interchangeReferences.references.find(r => r.asset === `/citybuilder/interchange-references/${filename}`);
        if (!reference) { response.statusCode = 404; response.end(); return; }
        try {
          const bytes = await readFile(new URL(`./public${reference.asset}`, import.meta.url));
          response.setHeader('Content-Type', 'image/png');
          response.setHeader('Cache-Control', 'public, max-age=3600');
          response.end(bytes);
        } catch (error) { next(error); }
      });
      server.middlewares.use('/__citybuilder/health', (_request, response) => {
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify({ tool: 'drivergame-citybuilder' }));
      });
    },
    async generateBundle() {
      for (const reference of interchangeReferences.references) this.emitFile({
        type: 'asset', fileName: reference.asset.slice(1),
        source: await readFile(new URL(`./public${reference.asset}`, import.meta.url)),
      });
    },
  }],
  optimizeDeps: { noDiscovery: true },
  server: {
    warmup: { clientFiles: ['./src/citybuilder/main.ts'] },
    watch: { ignored: ['**/.desktop/**', '**/release/**', '**/artifacts/**', '**/.tmp-*/**', '**/.checkpoint-builds/**', '**/src/vehicle/**', '**/src/world/**'] },
  },
  build: { rollupOptions: { input: fileURLToPath(new URL('./citybuilder.html', import.meta.url)) } },
});
