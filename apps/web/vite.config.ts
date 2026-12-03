import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

/**
 * Emits dist/precache-manifest.json at build time so public/sw.js can precache
 * the exact hashed app shell & docs assets without hardcoding filenames or
 * eagerly downloading multi-megabyte shape atlases.
 */
function precacheManifestPlugin(): Plugin {
  return {
    name: 'linkage-studio-precache-manifest',
    apply: 'build',
    generateBundle(_options, bundle) {
      const urls = new Set<string>(['./', './index.html', './docs.html', './favicon.svg', './manifest.webmanifest']);
      const hash = createHash('sha256');

      for (const [fileName, chunk] of Object.entries(bundle)) {
        if (fileName.endsWith('.map')) continue;
        if (fileName.startsWith('atlas/')) continue;
        urls.add(`./${fileName}`);
        hash.update(fileName);
        if (chunk.type === 'chunk') {
          hash.update(chunk.code.slice(0, 512));
        } else if (typeof chunk.source === 'string') {
          hash.update(chunk.source.slice(0, 512));
        } else {
          hash.update(chunk.source.subarray(0, 512));
        }
      }

      const manifest = {
        version: hash.digest('hex').slice(0, 12),
        urls: Array.from(urls).sort(),
      };

      this.emitFile({
        type: 'asset',
        fileName: 'precache-manifest.json',
        source: JSON.stringify(manifest, null, 2) + '\n',
      });
    },
  };
}

const SYNTH_WORKER_ENTRY = resolve(__dirname, '../../packages/synth/src/worker.ts');

function synthWorkerUrlPlugin(): Plugin {
  const virtualId = 'virtual:synth-worker-url';
  const resolvedId = '\0' + virtualId;
  const buildStamp = Date.now().toString(36);
  let isBuild = false;
  return {
    name: 'linkage-studio-synth-worker-url',
    configResolved(config) {
      isBuild = config.command === 'build';
    },
    resolveId(id) {
      if (id === virtualId) return resolvedId;
      return null;
    },
    load(id) {
      if (id !== resolvedId) return null;
      if (isBuild) {
        return `export const synthWorkerUrl = new URL('./assets/synth-worker.js?v=${buildStamp}', document.baseURI).href;`;
      }
      return `export const synthWorkerUrl = ${JSON.stringify(`/@fs${SYNTH_WORKER_ENTRY}`)};`;
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH ?? '/',
  plugins: [svelte(), synthWorkerUrlPlugin(), precacheManifestPlugin()],
  build: {
    target: 'es2022',
    sourcemap: true,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        docs: resolve(__dirname, 'docs.html'),
        synthWorker: SYNTH_WORKER_ENTRY,
      },
      output: {
        entryFileNames(chunkInfo) {
          if (chunkInfo.name === 'synthWorker') return 'assets/synth-worker.js';
          return 'assets/[name]-[hash].js';
        },
      },
    },
  },
});
