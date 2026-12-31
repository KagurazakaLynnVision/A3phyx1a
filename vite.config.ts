import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

// The tab badge must not load the entire ALGS history on first render.
const directory = JSON.parse(readFileSync(new URL('./presets/algs_directory.json', import.meta.url), 'utf8'));
const officialCount = directory.players.filter((row: unknown[]) => row[0]).length;
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => ({
  define: { __ALGS_COUNT__: JSON.stringify(officialCount) },
  plugins: [react(), tailwindcss(), (mode === 'product-host' || mode === 'windows-host-backdrop') && {
    name: 'embedded-host-canvas',
    transformIndexHtml: (html: string) => html.replace('<html ', `<html data-${mode} `)
      .replace('</head>', `<style>html[data-${mode}]:not(.tauri-frameless){background:var(--bg-canvas,#1d1f20)}</style></head>`),
  }],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    host: true,
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  build: {
    outDir: mode === 'product-host' || mode === 'windows-host-backdrop' ? `dist-${mode}` : 'dist',
    target: 'es2022',
    minify: 'esbuild',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/tslib')) return 'vendor-tslib';
          if (id.includes('node_modules/echarts')) return 'vendor-echarts';
          if (id.includes('node_modules/framer-motion') || id.includes('node_modules/motion-dom')) return 'vendor-motion';
          if (id.includes('presets/liquipedia_players.json')) return 'data-liquipedia';
        },
      },
    },
  },
}));
