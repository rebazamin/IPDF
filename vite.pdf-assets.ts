/** Build-time Vite plugin shared by the web and Electron renderer. */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { normalizePath, type Plugin } from 'vite';

export function pdfAssets(): Plugin {
  const root = normalizePath(resolve('node_modules/pdfjs-dist'));
  return {
    name: 'ipdf-pdfjs-assets',
    config() {
      // Both backends must be optimized before the user opens a tab. A late
      // dependency discovery in Vite otherwise reloads the page mid-open.
      return {
        optimizeDeps: { include: ['pdfjs-dist', 'pdfjs-dist/legacy/build/pdf.mjs', 'react-dom/server'] },
      };
    },
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        const match = request.url?.match(/^.*\/pdfjs-assets\/(cmaps|standard_fonts|wasm)\/([\w.-]+)$/);
        if (match && match[2] !== '..') request.url = '/@fs/' + root + '/' + match[1] + '/' + match[2];
        next();
      });
    },
    generateBundle() {
      for (const folder of ['cmaps', 'standard_fonts', 'wasm']) {
        for (const name of readdirSync(resolve(root, folder))) {
          this.emitFile({
            type: 'asset',
            fileName: 'pdfjs-assets/' + folder + '/' + name,
            source: readFileSync(resolve(root, folder, name)),
          });
        }
      }
    },
  };
}
