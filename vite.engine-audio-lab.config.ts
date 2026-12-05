import { defineConfig } from 'vite';

// Separate serve-only tool: never imports the game Vite config or compiles maps.
export default defineConfig(({ command }) => {
  if (command !== 'serve') throw new Error('Engine Audio Lab is a development-only entry.');
  return {
    publicDir: false,
    cacheDir: '.vite/engine-audio-lab',
    optimizeDeps: { noDiscovery: true, entries: ['dev/engine-audio-lab/index.html'] },
    server: {
      host: '127.0.0.1', port: 5196, strictPort: true,
      watch: { ignored: ['**/artifacts/**', '**/release/**', '**/.desktop/**', '**/.checkpoint-builds/**', '**/.tmp-*/**'] },
    },
  };
});
