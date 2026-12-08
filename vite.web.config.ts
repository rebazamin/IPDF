/**
 * Ren web-preview af renderer (GitHub Codespaces / almindelig browser).
 * window.electronAPI er undefined her – getPdfApi() falder tilbage til browser-API'et.
 */
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { pdfAssets } from './vite.pdf-assets';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Keep Codespaces port forwarding, including local previews in sandboxes
// where Vite cannot enumerate network interfaces for a wildcard listener.
function previewHost(): string {
  try {
    networkInterfaces();
    return '0.0.0.0';
  } catch {
    return '127.0.0.1';
  }
}

export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  plugins: [react(), tailwindcss(), pdfAssets()],
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
      '@renderer': resolve(__dirname, 'src/renderer'),
    },
  },
  server: {
    host: previewHost(),
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: resolve(__dirname, 'out/web'),
    emptyOutDir: true,
  },
});
