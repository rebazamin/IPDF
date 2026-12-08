/**
 * Global typning af window.electronAPI.
 *
 * Bevidst OPTIONAL: i browser-preview (Codespaces) findes broen ikke.
 * Brug derfor altid `getPdfApi()` fra './platform/pdf-api' i stedet for
 * at tilgå window.electronAPI direkte – så får I fuld auto-complete
 * og en browser-fallback, der ikke crasher.
 */
import type { ElectronPdfApi } from '../shared/types';

declare global {
  interface Window {
    readonly electronAPI?: ElectronPdfApi;
  }
}

export {};
