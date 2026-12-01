/* 立て替えの精算：割り勘と、送金の回数が一番少なくなる組み合わせ。画面とは切り離した計算だけ。 */
(function (root) {
  'use strict';

  // 1件の立て替えを、誰がいくら負担するかに分ける。
  // 割り切れない端数は「払った人」が持つ（払った人が対象に入っていなくても、端数だけは払った人）。
  function splitExpense(e, people) {
    const who = (e.forWhom || []).filter((p) => people.includes(p));
    const burden = {};
    if (!who.length) return burden;
    const base = Math.floor(e.amount / who.length);
    const rest = e.amount - base * who.length;
    who.forEach((p) => { burden[p] = base; });
    if (rest) burden[e.payer] = (burden[e.payer] || 0) + rest;
    return burden;
  }

  // 各自の「払った合計」「負担する合計」「差額（＋は受け取る側、−は払う側）」
  function summarize(expenses, people) {
    const rows = people.map((person) => ({ person, paid: 0, burden: 0, diff: 0 }));
    const by = {};
    rows.forEach((r) => { by[r.person] = r; });
    let total = 0;
    expenses.forEach((e) => {
      total += e.amount;
      if (by[e.payer]) by[e.payer].paid += e.amount;
      const b = splitExpense(e, people);
      Object.keys(b).forEach((p) => { if (by[p]) by[p].burden += b[p]; });
    });
    rows.forEach((r) => { r.diff = r.paid - r.burden; });
    return { rows, total };
  }

  // 差額から、送金の回数が一番少なくなる「誰が誰にいくら」を出す。
  // 合計がゼロになる組（グループ）にできるだけ細かく分けると、送金は「人数 − グループ数」回で済む。
  function plan(net, people) {
    const ps = people.filter((p) => net[p]);
    const n = ps.length;
    if (!n) return [];
    const val = ps.map((p) => net[p]);
    if (val.reduce((a, b) => a + b, 0) !== 0) return [];

    const full = (1 << n) - 1;
    const sum = new Array(full + 1).fill(0);
    for (let m = 1; m <= full; m++) {
      const low = m & -m;
      sum[m] = sum[m ^ low] + val[Math.log2(low)];
    }
    const best = new Array(full + 1).fill(-1);
    const pick = new Array(full + 1).fill(0);
    best[0] = 0;
    for (let m = 1; m <= full; m++) {
      if (sum[m] !== 0) continue;
      for (let s = m; s > 0; s = (s - 1) & m) {
        if (sum[s] !== 0 || best[m ^ s] < 0) continue;
        if (best[m ^ s] + 1 > best[m]) { best[m] = best[m ^ s] + 1; pick[m] = s; }
      }
    }

    const out = [];
    for (let m = full; m > 0; m ^= pick[m]) {
      const g = pick[m];
      const debtors = [], creditors = [];
      ps.forEach((p, i) => {
        if (!(g & (1 << i))) return;
        if (net[p] < 0) debtors.push({ p, a: -net[p] }); else creditors.push({ p, a: net[p] });
      });
      while (debtors.length && creditors.length) {
        debtors.sort((x, y) => y.a - x.a || people.indexOf(x.p) - people.indexOf(y.p));
        creditors.sort((x, y) => y.a - x.a || people.indexOf(x.p) - people.indexOf(y.p));
        const d = debtors[0], c = creditors[0];
        const a = Math.min(d.a, c.a);
        out.push({ from: d.p, to: c.p, amount: a });
        d.a -= a; c.a -= a;
        if (!d.a) debtors.shift();
        if (!c.a) creditors.shift();
      }
    }
    // 表示の並びが毎回同じになるよう、払う人・受け取る人の順に並べる
    const ix = (p) => people.indexOf(p);
    return out.sort((x, y) => ix(x.from) - ix(y.from) || ix(x.to) - ix(y.to));
  }

  // 精算のまとめ。payments は「払った」とチェック済みの送金（{from,to,amount}）。
  // チェック済みの分を差し引いた残りから、これから払う送金を出す。
  function settle(expenses, payments, people) {
    const { rows, total } = summarize(expenses, people);
    const net = {};
    rows.forEach((r) => { net[r.person] = r.diff; });
    payments.forEach((p) => {
      if (p.from in net) net[p.from] += p.amount;
      if (p.to in net) net[p.to] -= p.amount;
    });
    return { rows, total, pending: plan(net, people), remaining: net };
  }

  const api = { splitExpense, summarize, plan, settle };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TripSettle = api;
})(typeof window !== 'undefined' ? window : globalThis);
