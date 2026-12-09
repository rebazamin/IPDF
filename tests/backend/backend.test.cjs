/**
 * Backendtest: rigtig main-proces-kode (bundlet af run.mjs) + rigtige filer + de
 * native værktøjer, der er installeret på maskinen. Electron selv er en testdobbelt
 * (electron-stub.cjs): IPC-kald og dialogsvar styres af testen.
 */
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { spawnSync } = require('node:child_process'); const crypto = require('node:crypto');
const Module = require('node:module');
const stubPath = path.join(__dirname, 'electron-stub.cjs');
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) { return request === 'electron' ? stubPath : originalResolve.call(this, request, ...rest); };
const electron = require(stubPath);
let SCEN = 'tools';
const HAS_SCAN = process.env.IPDF_HAS_SCAN === '1';
const logs = []; for (const k of ['log','error','warn']) { const o = console[k]; console[k] = (...a) => { logs.push(a.map(String).join(' ')); if (k !== 'log') o(...a); }; }
require(process.env.IPDF_MAIN_BUNDLE);
const results = []; const ok = (name, pass, detail = '') => { results.push({ name, pass: !!pass, detail }); console.info((pass ? 'PASS ' : 'FAIL ') + name + (detail ? ' – ' + detail : '')); };
const skip = (name, why) => { results.push({ name, pass: true, skipped: true, detail: why }); console.info('SKIP ' + name + ' – ' + why); };
const F = process.env.IPDF_FIXTURES + '/'; const OUT = path.join(os.tmpdir(), 'ipdf-backend-out') + '/'; fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const events = [];
const ev = (url = 'app://renderer/index.html') => ({ senderFrame: { url, parent: null }, sender: { send: (_c, e) => events.push(e), isDestroyed: () => false } });
const call = async (ch, payload, e = ev()) => { await new Promise(r => setImmediate(r)); return electron.__handlers.get(ch)(e, payload); };
const queue = (r) => electron.__dialogQueue.push(r);
const read = (p) => new Uint8Array(fs.readFileSync(p));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 12);
let pdfjs; async function text(data, password) {
  pdfjs ??= await import(require('node:url').pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), password, verbosity: 0 }).promise; const out = [];
  for (let i = 1; i <= doc.numPages; i++) { const t = await (await doc.getPage(i)).getTextContent(); out.push(t.items.map(x => x.str).join(' ')); }
  await (doc.destroy?.() ?? doc.cleanup?.()); return out;
}
const tmpCount = () => fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('pdf-editor-')).length;
const qpdf = (args) => spawnSync('qpdf', args, { encoding: 'utf8' });

(async () => {
  await new Promise(r => setTimeout(r, 50));
  const tmpBefore = tmpCount();
  const caps = await call('app:get-capabilities');
  SCEN = caps.canEncrypt ? 'tools' : 'none';
  const qpdfOnPath = spawnSync('qpdf', ['--version']).status === 0;
  ok('getCapabilities: QPDF svarer til PATH', caps.qpdf === qpdfOnPath && caps.canMerge && caps.canCompress, JSON.stringify(caps));

  // --- Sikkerhed ---
  let rejected = false; try { await call('pdf:open-file-dialog', undefined, ev('https://evil.example/')); } catch { rejected = true; }
  ok('Ikke-betroet afsender afvises', rejected);
  rejected = false; try { await call('pdf:open-file-dialog', undefined, { senderFrame: { url: 'app://renderer/index.html', parent: {} }, sender: ev().sender }); } catch { rejected = true; }
  ok('Underramme (iframe) afvises', rejected);

  // --- Åbn ---
  queue({ canceled: true, filePaths: [] });
  ok('Åbn: annullering', (await call('pdf:open-file-dialog')).status === 'canceled');
  queue({ canceled: false, filePaths: [F + 'notpdf.pdf'] });
  let r = await call('pdf:open-file-dialog'); ok('Åbn: ikke-PDF afvises', r.status === 'error' && r.errorCode === 'NOT_A_PDF', r.message);
  queue({ canceled: false, filePaths: [F + 'huge.pdf'] });
  r = await call('pdf:open-file-dialog'); ok('Åbn: fil > 1 GB afvises uden at læse den', r.status === 'error' && r.errorCode === 'FILE_TOO_LARGE', r.message);
  queue({ canceled: false, filePaths: [F + 'mangler.pdf'] });
  r = await call('pdf:open-file-dialog'); ok('Åbn: læsefejl (fil findes ikke)', r.status === 'error' && r.errorCode === 'READ_FAILED', r.message);
  fs.copyFileSync(F + 'A.pdf', OUT + 'A.pdf');
  queue({ canceled: false, filePaths: [OUT + 'A.pdf'] });
  r = await call('pdf:open-file-dialog');
  ok('Åbn: gyldig PDF returnerer sti, navn og præcise bytes', r.status === 'opened' && r.file.filePath === OUT + 'A.pdf' && sha(r.file.data) === sha(read(F + 'A.pdf')));
  queue({ canceled: false, filePaths: [F + 'B.pdf', F + 'notpdf.pdf', F + 'C.pdf'] });
  r = await call('pdf:open-multiple-files-dialog');
  ok('Åbn flere: gyldige åbnes, ugyldige rapporteres', r.status === 'opened' && r.files.length === 2 && r.rejected.length === 1 && r.rejected[0].fileName === 'notpdf.pdf');
  ok('Dialog starter i sidst brugte mappe', electron.__dialogCalls.at(-1).options.defaultPath === OUT.slice(0, -1), electron.__dialogCalls.at(-1).options.defaultPath);

  // --- Gem ---
  const edited = new Uint8Array([...read(F + 'B.pdf')]); // "frontend-bytes" (andre end originalen)
  r = await call('pdf:save-file', { filePath: OUT + 'ikke-godkendt.pdf', data: edited });
  ok('Gem: ikke-godkendt sti afvises', r.status === 'error' && r.errorCode === 'PATH_NOT_ALLOWED' && !fs.existsSync(OUT + 'ikke-godkendt.pdf'));
  r = await call('pdf:save-file', { filePath: OUT + 'A.pdf', data: edited });
  ok('Gem: skriver præcis de sendte bytes til godkendt sti', r.status === 'saved' && sha(read(OUT + 'A.pdf')) === sha(edited) && r.bytesWritten === edited.byteLength);
  r = await call('pdf:save-file', { filePath: OUT + 'A.pdf', data: new TextEncoder().encode('ikke en pdf') });
  ok('Gem: ikke-PDF-data afvises og filen er urørt', r.status === 'error' && sha(read(OUT + 'A.pdf')) === sha(edited));
  // Afbrudt skrivning: rename fejler → eksisterende fil bevares, ingen tempfil efterlades
  const fsp = require('node:fs/promises'); const realRename = fsp.rename; fsp.rename = async () => { throw new Error('simuleret diskfejl'); };
  r = await call('pdf:save-file', { filePath: OUT + 'A.pdf', data: read(F + 'C.pdf') });
  fsp.rename = realRename;
  ok('Gem: mislykket skrivning bevarer eksisterende fil', r.status === 'error' && r.errorCode === 'WRITE_FAILED' && sha(read(OUT + 'A.pdf')) === sha(edited), r.message);
  ok('Gem: ingen midlertidig fil efterladt', fs.readdirSync(OUT).filter(n => n.endsWith('.tmp')).length === 0);
  queue({ canceled: true, filePath: '' });
  ok('Gem som: annullering', (await call('pdf:save-file-dialog', { defaultFileName: 'x.pdf', data: edited })).status === 'canceled');
  queue({ canceled: false, filePath: OUT + 'nyt-navn' });
  r = await call('pdf:save-file-dialog', { defaultFileName: 'A.pdf', data: edited });
  ok('Gem som: returnerer faktisk sti og navn (.pdf tilføjet)', r.status === 'saved' && r.filePath === OUT + 'nyt-navn.pdf' && r.fileName === 'nyt-navn.pdf' && sha(read(OUT + 'nyt-navn.pdf')) === sha(edited));
  r = await call('pdf:save-file', { filePath: OUT + 'nyt-navn.pdf', data: read(F + 'C.pdf') });
  ok('Gem efter Gem som: ny sti er godkendt', r.status === 'saved' && sha(read(OUT + 'nyt-navn.pdf')) === sha(read(F + 'C.pdf')));
  fs.chmodSync(OUT + 'nyt-navn.pdf', 0o600); await call('pdf:save-file', { filePath: OUT + 'nyt-navn.pdf', data: edited });
  ok('Gem: filrettigheder bevares ved overskrivning', (fs.statSync(OUT + 'nyt-navn.pdf').mode & 0o777) === 0o600);

  // --- Flet ---
  events.length = 0;
  r = await call('pdf:merge', { taskId: 'merge-1', sources: [{ kind: 'path', filePath: F + 'C.pdf' }, { kind: 'path', filePath: F + 'B.pdf' }, { kind: 'buffer', fileName: 'A.pdf', data: read(F + 'A.pdf') }] });
  const mergedText = r.status === 'success' ? await text(r.data) : [];
  ok('Flet: rækkefølge C, B, A bevares (6 sider)', r.status === 'success' && mergedText.length === 6 && mergedText[0].startsWith('Charlie side 1') && mergedText[1].startsWith('Bravo side 1') && mergedText[3].startsWith('Alpha side 1'), mergedText.map(t => t.split(' ').slice(0, 3).join(' ')).join(' | '));
  ok('Flet: taskId bevares i resultat og progress', r.taskId === 'merge-1' && events.length > 0 && events.every(e => e.taskId === 'merge-1') && events.at(-1).stage === 'done');
  r = await call('pdf:merge', { sources: [{ kind: 'path', filePath: OUT + 'aldrig-valgt.pdf' }, { kind: 'path', filePath: F + 'B.pdf' }] });
  ok('Flet: sti uden for dialog-godkendelse afvises', r.status === 'error' && r.errorCode === 'PATH_NOT_ALLOWED');
  events.length = 0;
  r = await call('pdf:merge', { taskId: 'merge-bad', sources: [{ kind: 'path', filePath: F + 'B.pdf' }] });
  ok('Flet: valideringsfejl sender failed-progress med samme taskId', r.status === 'error' && r.taskId === 'merge-bad' && events.at(-1)?.stage === 'failed' && events.at(-1)?.taskId === 'merge-bad', r.message);

  // --- Komprimér ---
  const photo = read(F + 'photo.pdf'); const sizes = {};
  for (const level of ['low', 'medium', 'high']) {
    r = await call('pdf:compress', { taskId: 'c-' + level, level, source: { kind: 'buffer', fileName: 'photo.pdf', data: photo } });
    sizes[level] = r.status === 'success' ? r.outputBytes : r.message;
    if (r.status === 'success') fs.writeFileSync(OUT + 'photo-' + level + '.pdf', r.data);
    ok('Komprimér ' + level + ': gyldig PDF, størrelser i resultat', r.status === 'success' && r.inputBytes === photo.byteLength && r.outputBytes === r.data.byteLength && r.outputBytes <= photo.byteLength && (await text(r.data)).length === 2, r.status === 'success' ? r.engine + ': ' + r.inputBytes + ' → ' + r.outputBytes + ' B. ' + r.message : r.message);
  }
  ok('Komprimér: high ≤ medium ≤ low', typeof sizes.high === 'number' && sizes.high <= sizes.medium && sizes.medium <= sizes.low, JSON.stringify(sizes));

  // --- Kryptér ---
  const perms = { printing: true, copying: false, modifying: false, annotating: true, fillingForms: true };
  events.length = 0;
  r = await call('pdf:encrypt', { taskId: 'enc-1', source: { kind: 'buffer', fileName: 'A.pdf', data: read(F + 'A.pdf') }, userPassword: 'Åben 123', ownerPassword: 'ejer-kode!', permissions: perms });
  if (SCEN === 'tools') {
    fs.writeFileSync(OUT + 'krypteret.pdf', r.data);
    const noPw = qpdf(['--check', OUT + 'krypteret.pdf']); const wrong = qpdf(['--check', '--password=forkert', OUT + 'krypteret.pdf']);
    const right = qpdf(['--show-encryption', '--password=Åben 123', OUT + 'krypteret.pdf']); const owner = qpdf(['--show-encryption', '--password=ejer-kode!', OUT + 'krypteret.pdf']);
    ok('Kryptér: kræver kode (uden/forkert kode afvises)', r.status === 'success' && noPw.status !== 0 && wrong.status !== 0, (noPw.stderr + wrong.stderr).split('\n').find(l => l.includes('password')) ?? '');
    ok('Kryptér: åbner med brugerkode, AES-256 (R6)', right.status === 0 && /R = 6/.test(right.stdout) && /AESv3/.test(right.stdout));
    ok('Kryptér: ejerkode genkendes', owner.status === 0 && /Supplied password is owner password/.test(owner.stdout));
    ok('Kryptér: rettigheder svarer til PdfPermissions', /print high resolution: allowed/.test(right.stdout) && /extract for any purpose: not allowed/.test(right.stdout) && /modify other: not allowed/.test(right.stdout) && /modify annotations: allowed/.test(right.stdout) && /modify forms: allowed/.test(right.stdout) && /modify document assembly: not allowed/.test(right.stdout));
    let pjOk = false, pjWrong = false; try { await text(r.data, 'Åben 123'); pjOk = true; } catch {} try { await text(r.data, 'forkert'); } catch { pjWrong = true; }
    ok('Kryptér: pdf.js åbner kun med korrekt kode', pjOk && pjWrong);
    const r2 = await call('pdf:encrypt', { source: { kind: 'buffer', fileName: 'A.pdf', data: read(F + 'A.pdf') }, userPassword: '', ownerPassword: 'ejer-kode!', permissions: perms });
    if (r2.status === 'success') fs.writeFileSync(OUT + 'kun-ejer.pdf', r2.data);
    const ownerOnly = qpdf(['--show-encryption', OUT + 'kun-ejer.pdf']);
    ok('Kryptér: tom brugerkode → kan åbnes, rettigheder låst', r2.status === 'success' && ownerOnly.status === 0 && /extract for any purpose: not allowed/.test(ownerOnly.stdout));
  } else {
    ok('Kryptér uden QPDF: ENGINE_UNAVAILABLE + failed-progress med taskId', r.status === 'error' && r.errorCode === 'ENGINE_UNAVAILABLE' && r.taskId === 'enc-1' && events.at(-1)?.stage === 'failed' && events.at(-1)?.taskId === 'enc-1', r.message);
  }
  ok('Adgangskoder optræder ikke i logs', !logs.some(l => l.includes('Åben 123') || l.includes('ejer-kode!')));
  r = await call('pdf:encrypt', { source: { kind: 'buffer', fileName: 'A.pdf', data: read(F + 'A.pdf') }, userPassword: 'a\nb', ownerPassword: 'ejer-kode!', permissions: perms });
  ok('Kryptér: linjeskift i kode afvises (argumentfil-injektion)', r.status === 'error' && r.errorCode === 'INVALID_INPUT');

  // --- OCR ---
  events.length = 0;
  r = await call('pdf:ocr', { taskId: 'ocr-x', languages: ['xyz'], deskew: true, source: { kind: 'buffer', fileName: 'A.pdf', data: read(F + 'A.pdf') } });
  ok('OCR: manglende sprog/værktøj giver forståelig fejl + failed-progress', r.status === 'error' && r.errorCode === 'ENGINE_UNAVAILABLE' && r.taskId === 'ocr-x' && events.at(-1)?.stage === 'failed', r.message);
  if (caps.canRunOcr && HAS_SCAN) {
    const before = await text(read(F + 'scan.pdf'));
    // Dansk + engelsk med deskew (appens standard). Mangler dansk, prøves kun engelsk.
    r = await call('pdf:ocr', { taskId: 'ocr-dan', languages: ['dan', 'eng'], deskew: true, source: { kind: 'buffer', fileName: 'scan.pdf', data: read(F + 'scan.pdf') } });
    if (r.status === 'error' && /dansk/.test(r.message)) {
      skip('OCR med dansk sprogpakke', r.message);
      r = await call('pdf:ocr', { taskId: 'ocr-eng', languages: ['eng'], deskew: true, source: { kind: 'buffer', fileName: 'scan.pdf', data: read(F + 'scan.pdf') } });
    }
    if (r.status === 'error' && /Sprogpakken/.test(r.message)) skip('OCR: scannet side bliver søgbar', r.message);
    else {
      const after = r.status === 'success' ? (await text(r.data)).join(' ') : '';
      ok('OCR: scannet side bliver søgbar', before.join('').trim() === '' && /INVOICE/i.test(after) && /4711/.test(after), r.status === 'success' ? 'tekst: ' + after.slice(0, 80) : r.message);
    }
  } else {
    skip('OCR: scannet side bliver søgbar', caps.canRunOcr ? 'pdftoppm mangler til at lave testfilen' : 'OCRmyPDF/Tesseract ikke installeret');
  }

  // --- Office → PDF (LibreOffice) ---
  if (caps.canConvertOffice) {
    events.length = 0;
    queue({ canceled: false, filePaths: [F + 'tilbud.rtf', F + 'notpdf.pdf'] });
    r = await call('pdf:convert-office-dialog');
    const converted = r.status === 'opened' ? (await text(r.files[0].data)).join(' ') : '';
    ok('Office: RTF konverteres med LibreOffice (tekst og æøå bevaret)', r.status === 'opened' && r.files[0].fileName === 'tilbud.pdf' && /Tilbud 4711 fra Lafuco/.test(converted) && /branddøre/.test(converted), converted.slice(0, 80));
    ok('Office: ikke-understøttet fil rapporteres enkeltvis', r.status === 'opened' && r.rejected.length === 1 && r.rejected[0].fileName === 'notpdf.pdf', r.rejected?.[0]?.message);
    ok('Office: progress afsluttes med done', events.at(-1)?.operation === 'convert' && events.at(-1)?.stage === 'done');
    queue({ canceled: true, filePaths: [] });
    ok('Office: annullering', (await call('pdf:convert-office-dialog')).status === 'canceled');
  } else {
    r = await call('pdf:convert-office-dialog');
    ok('Office uden LibreOffice: ENGINE_UNAVAILABLE uden dialog', r.status === 'error' && r.errorCode === 'ENGINE_UNAVAILABLE', r.message);
  }

  // --- Fejlvej med eksternt værktøj + oprydning ---
  const broken = read(F + 'A.pdf').slice(0, 400); // trunkeret PDF
  r = await call('pdf:compress', { level: 'high', source: { kind: 'buffer', fileName: 'broken.pdf', data: broken } });
  ok('Komprimér: beskadiget PDF giver fejl eller fallback – ingen crash', r.status === 'error' || r.status === 'success', r.message);
  ok('Midlertidige mapper ryddet op efter succes og fejl', tmpCount() === tmpBefore, 'før ' + tmpBefore + ', efter ' + tmpCount());

  // --- Protokol ---
  const h = electron.__protocolHandler; const rendererDir = path.join(path.dirname(process.env.IPDF_MAIN_BUNDLE), '../renderer');
  fs.mkdirSync(rendererDir, { recursive: true }); fs.writeFileSync(path.join(rendererDir, 'index.html'), '<!doctype html>ok');
  ok('app://renderer/ serverer index.html', h !== undefined && (await (await h(new Request('app://renderer/index.html'))).text()) === '<!doctype html>ok');
  const trav = await h(new Request('app://renderer/%2e%2e/%2e%2e/etc/passwd')); const trav2 = await h(new Request('app://renderer/..%2f..%2fetc%2fpasswd')); const other = await h(new Request('app://andet/index.html'));
  ok('app://: sti-traversering og fremmed host afvises', trav.status >= 400 && trav2.status >= 400 && other.status === 404, trav.status + '/' + trav2.status + '/' + other.status);

  const failed = results.filter(x => !x.pass).length; const skipped = results.filter(x => x.skipped).length;
  console.info('\n' + (results.length - failed - skipped) + ' bestået, ' + failed + ' fejlet, ' + skipped + ' sprunget over (' + (SCEN === 'tools' ? 'med QPDF' : 'uden QPDF') + ')');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
