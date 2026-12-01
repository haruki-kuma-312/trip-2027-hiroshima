// 開発用：GAS をデプロイする前に画面を試すためのモックサーバー。公開には使わない。
// 使い方：  node dev/mock-server.mjs   →  http://localhost:8787
// 静的ファイルを配信し、/config.js を「自分自身の /api」に差し替え、GAS と同じ形の JSON を返す。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 8787);
const DELAY = Number(process.env.DELAY || 250); // GAS の遅さをまねる（ms）

const PEOPLE = ['ゆーじ', 'ばやし', 'いわき', 'てつ'];
const PROPOSERS = [...PEOPLE, '全員'];
const CATS = ['飲食', '観光', '神社・寺', 'アート', '絶景・橋', '泊まる', '未分類'];
const BUDGETS = ['安い', '普通', '高い'];

const GEO = {
  '厳島神社': [34.2959, 132.3199], '下瀬美術館': [34.2252, 132.2345], '尾道駅': [34.4046, 133.195],
  '直島': [34.4577, 133.9945], '地中美術館': [34.4476, 133.9971], '淡路島': [34.35, 134.85],
  'しまなみ海道': [34.26, 133.12], '大鳴門橋': [34.2395, 134.6544], '多々羅大橋': [34.2573, 133.0977],
  '原爆ドーム': [34.39553, 132.45355], '広島平和記念資料館': [34.39145, 132.45233],
  '平和記念公園': [34.39284, 132.4524], '倉敷美観地区': [34.5961, 133.7726], '柳井 白壁の町並み': [33.9631, 132.1019]
};
const SEED = [
  ['厳島神社', '神社・寺'], ['下瀬美術館', 'アート'], ['尾道駅', '観光'], ['直島', 'アート'], ['地中美術館', 'アート'],
  ['淡路島', '観光'], ['しまなみ海道', '絶景・橋'], ['大鳴門橋', '絶景・橋'], ['多々羅大橋', '絶景・橋'],
  ['原爆ドーム', '観光'], ['広島平和記念資料館', '観光'], ['平和記念公園', '観光'], ['倉敷美観地区', '観光'],
  ['柳井 白壁の町並み', '観光'], ['生牡蠣の店', '飲食'], ['広島お好み焼きの店', '飲食'], ['酒がうまい店', '飲食'], ['飯がうまい店', '飲食']
];

const base = Date.now();
let places = SEED.map(([name, category], i) => {
  const g = GEO[name];
  const t = new Date(base - i * 1000).toISOString();
  return { id: i + 1, name, category, proposer: '全員', mapUrl: '', lat: g ? g[0] : null, lng: g ? g[1] : null,
    pinSource: g ? 'geocode' : 'none', budget: '', note: '', createdAt: t, updatedAt: t, deleted: false };
});
let ratings = [];

const num = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const clean = (v, n) => String(v ?? '').trim().slice(0, n);

function extractCoords(u) {
  let s = String(u);
  try { s = decodeURIComponent(s); } catch {}
  for (const re of [/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/, /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/, /[?&]q=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/, /[?&]ll=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/]) {
    const m = re.exec(s);
    if (m) return { lat: +m[1], lng: +m[2] };
  }
  return null;
}

const ok = (o = {}) => ({ ok: true, ...o });
const fail = (error, message) => ({ ok: false, error, message });

function handle(b) {
  switch (b.action) {
    case 'list': {
      const alive = places.filter((p) => !p.deleted);
      const ids = new Set(alive.map((p) => p.id));
      return ok({ places: alive, ratings: ratings.filter((r) => ids.has(r.placeId)) });
    }
    case 'create': {
      const p = b.place || {};
      const name = clean(p.name, 80);
      if (!name) return fail('invalid', '場所名を入れてください');
      if (!PROPOSERS.includes(p.proposer)) return fail('invalid', '提案者が正しくありません');
      const now = new Date().toISOString();
      const np = { id: Math.max(0, ...places.map((x) => x.id)) + 1, name, category: CATS.includes(p.category) ? p.category : '未分類',
        proposer: p.proposer, mapUrl: '', lat: null, lng: null, pinSource: 'none', budget: '', note: clean(p.note, 400),
        createdAt: now, updatedAt: now, deleted: false };
      places.push(np);
      return ok({ place: np });
    }
    case 'update':
    case 'delete': {
      const p = places.find((x) => x.id === Number(b.id));
      if (!p) return fail('not_found', '見つかりません。他の人が削除したかもしれません');
      const c = b.action === 'delete' ? { deleted: true } : b.changes || {};
      if ('name' in c) { const n = clean(c.name, 80); if (!n) return fail('invalid', '場所名を入れてください'); p.name = n; }
      if ('category' in c) p.category = CATS.includes(c.category) ? c.category : '未分類';
      if ('proposer' in c) { if (!PROPOSERS.includes(c.proposer)) return fail('invalid', '提案者が正しくありません'); p.proposer = c.proposer; }
      if ('mapUrl' in c) p.mapUrl = clean(c.mapUrl, 1000);
      if ('note' in c) p.note = clean(c.note, 400);
      if ('budget' in c) p.budget = BUDGETS.includes(c.budget) ? c.budget : '';
      if ('lat' in c || 'lng' in c) { p.lat = num(c.lat); p.lng = num(c.lng); }
      if ('pinSource' in c) p.pinSource = c.pinSource;
      if (p.lat === null) p.pinSource = 'none';
      if ('deleted' in c) p.deleted = c.deleted === true;
      p.updatedAt = new Date().toISOString();
      return ok({ place: p });
    }
    case 'rate': {
      const pid = Number(b.placeId);
      if (!PEOPLE.includes(b.person)) return fail('invalid', '名前が正しくありません');
      const s = Math.round(Number(b.stars));
      if (!(s >= 0 && s <= 5)) return fail('invalid', '1〜5で指定してください');
      if (!places.some((x) => x.id === pid && !x.deleted)) return fail('not_found', '見つかりません');
      ratings = ratings.filter((r) => !(r.placeId === pid && r.person === b.person));
      if (s > 0) ratings.push({ placeId: pid, person: b.person, stars: s });
      return ok({ placeId: pid, person: b.person, stars: s });
    }
    case 'resolveLink': {
      const c = extractCoords(b.url);
      if (c) return ok({ ...c, pinSource: 'link' });
      const m = /\/maps\/place\/([^/?#]+)/.exec(String(b.url));
      if (m) {
        const name = decodeURIComponent(m[1].replace(/\+/g, ' '));
        const g = GEO[name];
        if (g) return ok({ lat: g[0], lng: g[1], pinSource: 'geocode', name });
      }
      return fail('no_coords', 'リンクから場所を読み取れませんでした');
    }
    case 'geocode': {
      const q = clean(b.query, 120);
      const key = Object.keys(GEO).find((k) => q.includes(k));
      if (!key) return fail('no_coords', '場所が見つかりませんでした');
      return ok({ lat: GEO[key][0], lng: GEO[key][1], pinSource: 'geocode' });
    }
    default:
      return fail('unknown_action', '知らない操作です');
  }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };

  if (url.pathname === '/api') {
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      let out;
      try { out = handle(req.method === 'POST' ? JSON.parse(raw || '{}') : { action: 'list' }); } catch { out = fail('bad_request', '読み取れない要求です'); }
      setTimeout(() => { res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(out)); }, DELAY);
    });
    return;
  }
  if (url.pathname === '/config.js') {
    res.writeHead(200, { 'Content-Type': MIME['.js'] });
    return res.end(`window.APP_CONFIG = { GAS_URL: location.origin + '/api' };`);
  }
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.join(root, rel);
  if (!file.startsWith(root) || rel.startsWith('/dev/') || rel.startsWith('/gas/')) { res.writeHead(404); return res.end('not found'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(buf);
  });
}).listen(PORT, () => console.log(`mock: http://localhost:${PORT}`));
