import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const publicShellFiles = ['manifest.webmanifest', 'app-icon.svg', 'app-icon-192.png', 'app-icon-512.png', 'THREE-LICENSE.txt'];
const digest = (bytes, encoding) => createHash('sha256').update(bytes).digest(encoding);
let publicDir;

export default defineConfig({
  // Keep the independent simulator's HTML and dependency copies out of this app's optimizer.
  optimizeDeps: { entries: ['index.html'] },
  resolve: { dedupe: ['three'] },
  server:{watch:{ignored:['**/.security-stage-*', '**/.security-stage-*/**', '**/output/**','**/release/**','**/dist/**','**/transmission-lab/**','**/.codex/**']}},
  plugins: [{
    name: 'offline-release-shell',
    apply: 'build',
    configResolved(config) { publicDir = config.publicDir; },
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const files = Object.keys(bundle).filter(name => name.startsWith('assets/')).sort();
        const shell = [
          ['/', bundle['index.html'].source],
          ...publicShellFiles.map(name => ['/' + name, readFileSync(path.join(publicDir, name))]),
          ...files.map(name => ['/' + name, bundle[name].code ?? bundle[name].source]),
        ];
        const manifest = JSON.stringify(shell.map(([url, bytes]) => [url, `sha256-${digest(bytes, 'base64')}`]));
        const worker = readFileSync(new URL('./src/service-worker.js', import.meta.url), 'utf8');
        const cache = `suspension-lab-${digest(manifest + '\n' + worker, 'hex')}`;
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: `const CACHE = ${JSON.stringify(cache)};\nconst SHELL = ${manifest};\n${worker}` });
        this.emitFile({ type: 'asset', fileName: 'asset-manifest.json', source: JSON.stringify(files.map(name => '/' + name)) });
      },
    },
  }],
  build: { emptyOutDir: false },
});
