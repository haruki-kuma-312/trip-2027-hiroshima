// 開発用：GAS をデプロイする前に画面を試すためのモックサーバー。公開には使わない。
// 使い方：  node dev/mock-server.mjs   →  http://localhost:8787
// 合言葉は、環境変数 MOCK_PASSCODE（なければ「mock-pass」）。
//
// gas/Code.gs を、メモリ上の偽のスプレッドシートの上でそのまま動かす。
// 静的ファイルを配信し、/config.js を「自分自身の /api」に差し替える。メモリの上だけで動くので、止めると内容は消える。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGas } from './fake-gas.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 8787);
const DELAY = Number(process.env.DELAY || 250); // GAS の遅さをまねる（ms）
const PASSCODE = process.env.MOCK_PASSCODE || 'mock-pass';
const EMPTY = process.env.MOCK_EMPTY === '1'; // 1 にすると、準備・お金のダミーデータを入れない

// 地名 → 座標（本物は Maps サービスのジオコーダ）
const GEO = {
  '厳島神社': [34.2959, 132.3199], '下瀬美術館': [34.2252, 132.2345], '尾道駅': [34.4046, 133.195],
  '直島': [34.4577, 133.9945], '地中美術館': [34.4476, 133.9971], '淡路島': [34.35, 134.85],
  'しまなみ海道': [34.26, 133.12], '大鳴門橋': [34.2395, 134.6544], '多々羅大橋': [34.2573, 133.0977],
  '原爆ドーム': [34.39553, 132.45355], '広島平和記念資料館': [34.39145, 132.45233],
  '広島平和記念公園': [34.39284, 132.4524], '平和記念公園': [34.39284, 132.4524],
  '倉敷美観地区': [34.5961, 133.7726], '柳井': [33.9631, 132.1019]
};
const geocode = (q) => {
  const key = Object.keys(GEO).find((k) => String(q).includes(k));
  return key ? { lat: GEO[key][0], lng: GEO[key][1] } : null;
};

const gas = createGas({ passcode: PASSCODE, geocode });
const call = (action, extra = {}) => {
  const r = gas.post({ action, passcode: PASSCODE, ...extra });
  if (!r.ok) throw new Error(action + ': ' + JSON.stringify(r));
  return r;
};

// ── 初期データ（本物と同じ seed に、ダミーを足す） ──
gas.run('seed()');
gas.run('seedPrep()');
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

[[1, 'ゆーじ', 5], [1, 'ばやし', 4], [1, 'てつ', 5], [2, 'いわき', 3], [2, 'てつ', 4], [3, 'ゆーじ', 2], [4, 'てつ', 5], [4, 'ばやし', 4], [4, 'いわき', 4], [4, 'ゆーじ', 3]]
  .forEach(([placeId, person, stars]) => call('rate', { placeId, person, stars }));

if (!EMPTY) {
  // 決めること：1つ目は2人が投票、3つ目は決定済み
  call('vote', { pollId: 1, person: 'ゆーじ', optionId: 2 });
  call('vote', { pollId: 1, person: 'てつ', optionId: 2 });
  call('vote', { pollId: 1, person: 'ばやし', optionId: 1 });
  const p3 = call('createPoll', { poll: { question: '行きの交通は？', options: ['サンライズ瀬戸（寝台）', '飛行機', '新幹線'], createdBy: 'てつ' } });
  const sunrise = p3.options[0].id;
  ['ゆーじ', 'ばやし', 'いわき', 'てつ'].forEach((person) => call('vote', { pollId: p3.poll.id, person, optionId: sunrise }));
  call('decide', { pollId: p3.poll.id, optionId: sunrise, person: 'いわき' });

  // やること：担当・済み・期限切れ・3日以内
  call('assignTask', { id: 1, person: 'てつ', on: true });
  call('assignTask', { id: 1, person: 'ゆーじ', on: true });
  call('assignTask', { id: 2, person: 'ばやし', on: true });
  call('assignTask', { id: 8, person: 'いわき', on: true });
  call('updateTask', { id: 7, person: 'いわき', changes: { status: '済み' } });
  call('updateTask', { id: 4, person: 'てつ', changes: { status: 'やってる', link: 'https://www.jal.co.jp/' } });
  call('createTask', { person: 'てつ', task: { title: '傘とレインコートを買う', due: day(2), buy: '事前のみ', note: '3月の瀬戸内は雨の日もある' } });
  call('createTask', { person: 'てつ', task: { title: '待ち合わせ場所をLINEで決める', due: day(-1), buy: 'どちらでも' } });

  // 立て替え：4件
  const all = ['ゆーじ', 'ばやし', 'いわき', 'てつ'];
  call('createExpense', { expense: { title: '宿の予約金（倉敷）', amount: 12000, payer: 'ばやし', forWhom: all, date: day(-9), note: '', taskId: 3 } });
  call('createExpense', { expense: { title: '地中美術館のチケット', amount: 8400, payer: 'ゆーじ', forWhom: all, date: day(-6), note: '4枚分', taskId: 1 } });
  call('createExpense', { expense: { title: 'サンライズ瀬戸の予約手数料', amount: 1001, payer: 'てつ', forWhom: all, date: day(-3) } });
  call('createExpense', { expense: { title: 'お好み焼き（下見で食べた分）', amount: 1900, payer: 'いわき', forWhom: ['ゆーじ', 'いわき', 'てつ'], date: day(-1), note: 'ばやしは欠席' } });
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
      const out = req.method === 'POST' ? gas.post(raw || '{}') : gas.get();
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
}).listen(PORT, () => console.log(`mock: http://localhost:${PORT}  合言葉: ${PASSCODE}`));
