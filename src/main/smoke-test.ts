/**
 * Røgtest af den byggede app i et rigtigt Electron-vindue (bruges i CI under xvfb):
 *
 *   IPDF_SMOKE_TEST=1 electron .
 *
 * Kontrollerer at renderer indlæses fra app://renderer/, at preload-broen virker,
 * at pdf.js' hjælpefiler kan hentes, og at en rigtig PDF bliver åbnet og tegnet
 * (canvas + tekstlag) via den rigtige brugerflade. Afslutter med kode 0 eller 1.
 */
import { app, type BrowserWindow } from 'electron';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const TIMEOUT_MS = 90_000;
const MARKER = 'IPDF røgtest 4711';

async function samplePdfBase64(): Promise<string> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 2; i += 1) {
    doc.addPage([595, 842]).drawText(`${MARKER} side ${i}`, { x: 60, y: 760, size: 24, font });
  }
  return Buffer.from(await doc.save()).toString('base64');
}

/** Kører i renderer. Returnerer en liste af fejl (tom = bestået). */
function rendererCheck(pdfBase64: string, marker: string): string {
  return `(async () => {
    const problems = [];
    const wait = async (test, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await test(); if (v) return v; await new Promise(r => setTimeout(r, 200)); } return null; };
    if (!location.href.startsWith('app://renderer/')) problems.push('Uventet oprindelse: ' + location.href);
    if (!(await wait(() => document.getElementById('root')?.childElementCount > 0, 15000))) problems.push('React blev ikke tegnet');
    if (typeof window.electronAPI?.getCapabilities !== 'function') problems.push('window.electronAPI mangler');
    const caps = window.electronAPI ? await window.electronAPI.getCapabilities() : null;
    if (caps?.runtime !== 'electron') problems.push('getCapabilities svarede ikke fra main');
    const font = await fetch('./pdfjs-assets/standard_fonts/FoxitDingbats.pfb').catch((e) => ({ ok: false, status: String(e) }));
    if (!font.ok) problems.push('pdf.js-fonte kunne ikke hentes: ' + font.status);

    const bytes = Uint8Array.from(atob(${JSON.stringify(pdfBase64)}), (c) => c.charCodeAt(0));
    const file = new File([bytes], 'roegtest.pdf', { type: 'application/pdf' });
    const target = document.querySelector('section[aria-label="Dokument"]');
    if (!target) problems.push('Lærredet blev ikke fundet');
    else {
      const dt = new DataTransfer(); dt.items.add(file);
      target.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
      target.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      const canvas = await wait(() => {
        const c = document.querySelector('[data-page="1"] canvas');
        return c && c.width > 0 ? c : null;
      }, 30000);
      if (!canvas) problems.push('Side 1 blev ikke tegnet (pdf.js-worker?)');
      const text = await wait(() => (document.querySelector('[data-page="1"]')?.textContent ?? '').includes(${JSON.stringify(marker)}), 15000);
      if (!text) problems.push('Tekstlaget indeholder ikke markøren');
      if (document.querySelectorAll('[data-page]').length !== 2) problems.push('Forventede 2 sider, fik ' + document.querySelectorAll('[data-page]').length);
    }
    return JSON.stringify({ problems, caps });
  })()`;
}

export function runSmokeTest(win: BrowserWindow): void {
  let finished = false;
  const finish = (code: number, message: string): void => {
    if (finished) return;
    finished = true;
    console.log(`[smoke] ${code === 0 ? 'BESTÅET' : 'FEJLET'}: ${message}`);
    app.exit(code);
  };
  const timer = setTimeout(() => finish(1, `timeout efter ${TIMEOUT_MS / 1000} s`), TIMEOUT_MS);

  win.webContents.on('render-process-gone', (_event, details) => finish(1, `renderer døde: ${details.reason}`));
  win.webContents.once('did-fail-load', (_event, code, description, url) =>
    finish(1, `kunne ikke indlæse ${url}: ${description} (${code})`),
  );
  win.webContents.once('did-finish-load', () => {
    void (async () => {
      try {
        const raw: unknown = await win.webContents.executeJavaScript(rendererCheck(await samplePdfBase64(), MARKER));
        clearTimeout(timer);
        const parsed = JSON.parse(String(raw)) as { problems: string[]; caps: unknown };
        console.log(`[smoke] capabilities: ${JSON.stringify(parsed.caps)}`);
        if (parsed.problems.length === 0) finish(0, 'app://, preload, IPC, pdf.js-worker, canvas og tekstlag virker');
        else finish(1, parsed.problems.join('; '));
      } catch (error: unknown) {
        finish(1, error instanceof Error ? error.message : String(error));
      }
    })();
  });
}
