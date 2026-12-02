// gas/Code.gs を、メモリ上の偽のスプレッドシートの上でそのまま動かす（テストとモックサーバーが使う）。
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

class Sheet {
  constructor(name) { this.name = name; this.grid = []; this.maxRows = 1000; this.maxCols = 26; }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return this.maxCols; }
  insertColumnsAfter(_after, n) { this.maxCols += n; }
  setFrozenRows() {}
  getLastRow() { let n = 0; this.grid.forEach((r, i) => { if (r && r.some((v) => v !== '' && v !== undefined)) n = i + 1; }); return n; }
  deleteRow(r) { this.grid.splice(r - 1, 1); }
  getRange(r, c, nr = 1, nc = 1) {
    const sh = this;
    return {
      getValues() { return Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => ((sh.grid[r - 1 + i] || [])[c - 1 + j] ?? ''))); },
      setValues(vals) { vals.forEach((row, i) => { const g = (sh.grid[r - 1 + i] = sh.grid[r - 1 + i] || []); row.forEach((v, j) => { g[c - 1 + j] = v; }); }); },
      setValue(v) { this.setValues([[v]]); },
      getValue() { return this.getValues()[0][0]; },
      setNumberFormat() {}, setNumberFormats() {}
    };
  }
}

// opts.geocode: (query) => {lat,lng} | null   opts.passcode: 合言葉
// opts.fetch: (url, options) => { code, headers, body }  外のページの代わり（なければ、すべて404）
export function createGas({ passcode, geocode, fetch } = {}) {
  const sheets = new Map();
  const props = new Map();
  if (passcode) props.set('PASSCODE', passcode);
  const ctx = {
    Logger: { log() {} }, console,
    SpreadsheetApp: { getActiveSpreadsheet: () => ({
      getSheetByName: (n) => sheets.get(n) || null,
      insertSheet: (n) => { const s = new Sheet(n); sheets.set(n, s); return s; }
    }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props.get(k) ?? null }) },
    ContentService: { createTextOutput: (t) => ({ t, setMimeType() { return this; }, getContent() { return t; } }), MimeType: { JSON: 'json' } },
    Utilities: { sleep() {}, formatDate: () => '2027-01-08 10:00' },
    Maps: { newGeocoder: () => ({ setLanguage() { return this; }, setRegion() { return this; }, geocode: () => ({ status: 'ZERO_RESULTS' }) }) },
    UrlFetchApp: { fetch: (url, o) => {
      const r = (fetch && fetch(url, o)) || { code: 404, headers: {}, body: '' };
      return { getResponseCode: () => r.code, getHeaders: () => r.headers || {}, getContentText: () => r.body || '' };
    } }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'gas/Code.gs'), 'utf8'), ctx);
  if (geocode) ctx.geocode_ = geocode; // 本物は Maps サービス。ここでは差し替える

  return {
    ctx, sheets, props,
    run: (src) => vm.runInContext(src, ctx),
    // doPost に本文を渡して、返ってきた JSON を返す
    post: (body) => JSON.parse(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).getContent()),
    get: () => JSON.parse(ctx.doGet().getContent())
  };
}
