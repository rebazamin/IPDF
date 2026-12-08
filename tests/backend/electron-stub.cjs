// Testdobbelt for 'electron': registrerer IPC-handlers og styrer dialogsvar.
const fs = require('node:fs');
const { fileURLToPath } = require('node:url');
const handlers = new Map();
const dialogQueue = [];
const dialogCalls = [];
function nextDialog(kind, options) {
  dialogCalls.push({ kind, options });
  const next = dialogQueue.shift();
  if (!next) throw new Error('Ingen dialog-svar i kø for ' + kind);
  return next;
}
const api = {
  app: {
    isPackaged: true, quit() {}, requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(),
    on() {}, getPath: () => require('node:os').tmpdir(), addRecentDocument() {}, setAppUserModelId() {},
  },
  BrowserWindow: class {
    constructor() { this.webContents = { setWindowOpenHandler() {}, on() {} }; }
    once() {} on() {} loadURL() { return Promise.resolve(); }
    static fromWebContents() { return null; } static getAllWindows() { return []; }
  },
  dialog: {
    showOpenDialog: async (a, b) => nextDialog('open', b ?? a),
    showSaveDialog: async (a, b) => nextDialog('save', b ?? a),
  },
  ipcMain: { handle(channel, fn) { handlers.set(channel, fn); } },
  protocol: { registerSchemesAsPrivileged() {}, handle(_s, h) { api.__protocolHandler = h; } },
  net: { fetch: async (url) => {
    try { return new Response(fs.readFileSync(fileURLToPath(url))); } catch { return new Response('nf', { status: 404 }); }
  } },
  session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
  shell: { openExternal() {} },
  __handlers: handlers, __dialogQueue: dialogQueue, __dialogCalls: dialogCalls,
};
module.exports = api;
