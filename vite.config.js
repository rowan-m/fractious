/// <reference types="vitest" />
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import wasm from 'vite-plugin-wasm';

function collectFiles(dir, baseDir = dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(fullPath, baseDir));
    } else if (entry.isFile() && !entry.name.endsWith('.map')) {
      files.push(path.relative(baseDir, fullPath).split(path.sep).join('/'));
    }
  }
  return files.sort();
}

function renderServiceWorker(cacheName, assets) {
  return `const CACHE_NAME = ${JSON.stringify(cacheName)};
const APP_SHELL = new URL('./index.html', self.location).href;
const ASSETS = ${JSON.stringify(assets)};
const ASSET_URLS = new Set(ASSETS.map((p) => new URL(p, self.location).href));

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all([
          cache.add(new Request(APP_SHELL, { cache: 'reload' })),
          cache.addAll(ASSETS),
        ]),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) =>
          response.ok
            ? response
            : caches
                .open(CACHE_NAME)
                .then((c) => c.match(APP_SHELL).then((cached) => cached || response)),
        )
        .catch(() => caches.open(CACHE_NAME).then((c) => c.match(APP_SHELL))),
    );
    return;
  }

  if (ASSET_URLS.has(url.href)) {
    event.respondWith(
      caches
        .open(CACHE_NAME)
        .then((c) => c.match(request))
        .then((cached) => cached || fetch(request)),
    );
  }
});
`;
}

function serviceWorkerPlugin() {
  let outDir;
  return {
    name: 'fractious-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const indexPath = path.join(outDir, 'index.html');
      if (!fs.existsSync(indexPath)) return;

      const relAssets = collectFiles(path.join(outDir, 'assets'), outDir);
      const hash = crypto.createHash('sha256');
      for (const relPath of ['index.html', ...relAssets]) {
        hash.update(relPath);
        hash.update(fs.readFileSync(path.join(outDir, relPath)));
      }
      const cacheName = `fractious-${hash.digest('hex').slice(0, 12)}`;
      const assets = relAssets.map((relPath) => `./${relPath}`);

      fs.writeFileSync(
        path.join(outDir, 'sw.js'),
        renderServiceWorker(cacheName, assets),
      );
    },
  };
}

export default defineConfig({
  plugins: [wasm(), serviceWorkerPlugin()],
  build: {
    target: 'es2022',
  },
  server: {
    headers: {
      'Cross-Origin-Embedder-Policy': 'credentialless',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Embedder-Policy': 'credentialless',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    },
  },
  test: {
    environment: 'happy-dom',
    globals: true,
  },
});
