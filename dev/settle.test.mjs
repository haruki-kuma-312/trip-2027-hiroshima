// 精算の計算のテスト。  node dev/settle.test.mjs
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const S = require(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'settle.js'));

const P = ['ゆーじ', 'ばやし', 'いわき', 'てつ'];
let fails = 0;
const t = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : '\n   got  ' + JSON.stringify(got) + '\n   want ' + JSON.stringify(want));
};
const e = (amount, payer, forWhom = P) => ({ amount, payer, forWhom });

// 割り勘
t('4人で割り切れる', S.splitExpense(e(4000, 'ゆーじ'), P), { ゆーじ: 1000, ばやし: 1000, いわき: 1000, てつ: 1000 });
t('端数は払った人が持つ', S.splitExpense(e(4001, 'ばやし'), P), { ゆーじ: 1000, ばやし: 1001, いわき: 1000, てつ: 1000 });
t('端数3円', S.splitExpense(e(4003, 'てつ'), P), { ゆーじ: 1000, ばやし: 1000, いわき: 1000, てつ: 1003 });
t('払った人が対象外なら、端数だけ払った人', S.splitExpense(e(1000, 'ゆーじ', ['ばやし', 'いわき', 'てつ']), P), { ばやし: 333, いわき: 333, てつ: 333, ゆーじ: 1 });
t('1人だけの分', S.splitExpense(e(500, 'ゆーじ', ['てつ']), P), { てつ: 500 });
t('対象が空なら何もしない', S.splitExpense(e(500, 'ゆーじ', []), P), {});
t('負担の合計は金額と同じ', Object.values(S.splitExpense(e(10007, 'いわき', ['ゆーじ', 'いわき', 'てつ']), P)).reduce((a, b) => a + b, 0), 10007);

// 集計
let s = S.summarize([e(4001, 'ゆーじ'), e(2000, 'てつ', ['ゆーじ', 'てつ'])], P);
t('合計', s.total, 6001);
t('払った合計', s.rows.map((r) => r.paid), [4001, 0, 0, 2000]);
t('負担する合計', s.rows.map((r) => r.burden), [1001 + 1000, 1000, 1000, 1000 + 1000]);
t('差額の合計は0', s.rows.reduce((a, r) => a + r.diff, 0), 0);

// 送金
const netOf = (x) => Object.fromEntries(P.map((p, i) => [p, x[i]]));
t('送金なし', S.plan(netOf([0, 0, 0, 0]), P), []);
t('1人が3人から受け取る', S.plan(netOf([3000, -1000, -1000, -1000]), P).length, 3);
t('2組に分けられるなら2回', S.plan(netOf([100, -100, 50, -50]), P).length, 2);
t('2組の中身', S.plan(netOf([100, -100, 50, -50]), P), [{ from: 'ばやし', to: 'ゆーじ', amount: 100 }, { from: 'てつ', to: 'いわき', amount: 50 }]);
t('3人で1回ずつ', S.plan(netOf([300, -100, -200, 0]), P), [{ from: 'ばやし', to: 'ゆーじ', amount: 100 }, { from: 'いわき', to: 'ゆーじ', amount: 200 }]);
t('合計が0でない入力は何も返さない', S.plan(netOf([100, 0, 0, 0]), P), []);

// 乱数で確かめる：送金を全部やると全員0になる／回数は「人数 − 0になるグループの最大数」
function minTransfersBrute(vals) {
  const n = vals.length;
  let bestGroups = 0;
  (function go(rest, groups) {
    if (!rest.length) { bestGroups = Math.max(bestGroups, groups); return; }
    const first = rest[0], others = rest.slice(1);
    for (let m = 0; m < 1 << others.length; m++) {
      const g = [first], r = [];
      others.forEach((v, i) => (m & (1 << i) ? g.push(v) : r.push(v)));
      if (g.reduce((a, b) => a + b, 0) === 0) go(r, groups + 1);
    }
  })(vals, 0);
  return n - bestGroups;
}
let bad = 0;
for (let k = 0; k < 3000; k++) {
  const exps = [];
  const cnt = 1 + Math.floor(Math.random() * 6);
  for (let i = 0; i < cnt; i++) {
    const forWhom = P.filter(() => Math.random() < 0.7);
    exps.push(e(1 + Math.floor(Math.random() * 20000), P[Math.floor(Math.random() * 4)], forWhom.length ? forWhom : [P[0]]));
  }
  const r = S.settle(exps, [], P);
  const net = { ...r.remaining };
  r.pending.forEach((x) => { net[x.from] += x.amount; net[x.to] -= x.amount; });
  const nonzero = P.map((p) => r.remaining[p]).filter(Boolean);
  const ok = Object.values(net).every((v) => v === 0) && r.pending.length === minTransfersBrute(nonzero) &&
    r.pending.every((x) => x.amount > 0 && x.from !== x.to) && r.rows.reduce((a, q) => a + q.diff, 0) === 0;
  if (!ok) { bad++; if (bad < 3) console.log('NG', JSON.stringify(exps), JSON.stringify(r.pending)); }
}
t('乱数3000件：全員0になり、回数も最小', bad, 0);

// 「払った」のチェックを反映
const exps = [e(4000, 'ゆーじ'), e(1000, 'ばやし')]; // ゆーじ +2250(払4000-負1250), ばやし... 
let r = S.settle(exps, [], P);
t('チェック前の送金', r.pending, S.plan(r.remaining, P));
const first = r.pending[0];
let r2 = S.settle(exps, [first], P);
t('1件チェックすると、その分が残りから消える', r2.pending.length, r.pending.length - 1);
t('全部チェックすると残りなし', S.settle(exps, r.pending, P).pending, []);
const over = S.settle(exps, [{ from: first.from, to: first.to, amount: first.amount + 100 }], P);
t('払いすぎた人は、残りで100円もらう側になる', over.remaining[first.from], r.remaining[first.from] + first.amount + 100);
const inflow = over.pending.reduce((a, x) => a + (x.to === first.from ? x.amount : 0) - (x.from === first.from ? x.amount : 0), 0);
t('払いすぎた分は、誰かから戻ってくる', inflow, over.remaining[first.from] > 0 ? over.remaining[first.from] : 0);

console.log(fails ? `\n${fails} 件失敗` : '\nすべて成功');
process.exit(fails ? 1 : 0);
