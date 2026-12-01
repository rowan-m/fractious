/// <reference types="vitest" />
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { transformSync } from 'esbuild';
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

function serviceWorkerPlugin() {
  let rootDir;
  let outDir;
  return {
    name: 'fractious-service-worker',
    apply: 'build',
    configResolved(config) {
      rootDir = config.root;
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

      const { code } = transformSync(
        fs.readFileSync(path.join(rootDir, 'src/sw.js'), 'utf8'),
        {
          define: {
            __CACHE_NAME__: JSON.stringify(cacheName),
            __ASSETS__: JSON.stringify(assets),
          },
          minify: true,
          target: 'es2022',
        },
      );
      fs.writeFileSync(path.join(outDir, 'sw.js'), code);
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
