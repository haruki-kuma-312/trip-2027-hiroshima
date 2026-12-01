/* お金タブ：立て替えの記録と、精算券（乗り越し精算券に見立てた切符）。
   予約や支払いそのものはここではしない。記録と割り勘だけ。 */
(function () {
  'use strict';
  const T = window.TRIP;
  const Calc = window.TripSettle;
  if (!T || !Calc) return;
  const { $, el, PEOPLE, S, api, toast, errorText, makeSheet, openWho, yen } = T;
  const root = $('#money-root');

  const M = { expenses: [], settlements: [], loaded: false, loading: false, loadedAt: 0, error: '' };
  const busy = new Set();
  const plain = (e, doing) => errorText(e, doing).replace('入力した内容は残っています。', '');
  const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + yen(Math.abs(n));

  // ───────────── 読み込み ─────────────
  async function load() {
    if (M.loading) return;
    M.loading = true;
    M.error = '';
    const btn = $('#refresh-btn');
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    if (!M.loaded) render();
    try {
      const r = await api('listMoney');
      M.expenses = r.expenses;
      M.settlements = r.settlements;
      M.loaded = true;
      M.loadedAt = Date.now();
      if (T.prep) T.prep.ensure(); // タスクの名前を出すため（待たない）
    } catch (e) {
      if (e.code !== 'bad_passcode') {
        M.error = (M.loaded ? '最新にできませんでした。' : '読み込めませんでした。') + (e.code === 'no_passcode' ? e.message : '通信を確認して「最新にする」を押してください。');
      }
    } finally {
      M.loading = false;
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      render();
    }
  }

  function show() {
    if (!M.loaded || Date.now() - M.loadedAt > 30000) load(); else render();
  }

  const taskTitle = (id) => {
    const t = T.prep && T.prep.tasks().find((x) => x.id === id);
    return t ? t.title : '';
  };

  // ───────────── 描画 ─────────────
  function render() {
    const active = document.activeElement;
    const key = active && root.contains(active) ? active.dataset.key : null;
    const kids = [];
    kids.push(el('section', { class: 'prep-sec', 'aria-labelledby': 'h-money' },
      el('div', { class: 'sec-head' },
        el('h2', { id: 'h-money' }, '精算'),
        el('button', { type: 'button', class: 'btn btn-sub', 'data-key': 'exp-new', onclick: () => openExpenseSheet(null) }, '立て替えを記録')),
      el('p', { class: 'hint' }, '予約や支払いは、各予約サイトで。ここでは、立て替えと割り勘だけを記録します。カード番号や口座番号は書かないでください。')));
    if (M.error) kids.push(el('p', { class: 'status is-error' }, M.error));
    if (!M.loaded && !M.error) kids.push(el('p', { class: 'status' }, '読み込んでいます'));
    if (M.loaded) {
      kids.push(M.expenses.length
        ? settleTicket()
        : el('p', { class: 'hint' }, 'まだ立て替えの記録がありません。記録すると、ここに精算券が出ます。'));
      kids.push(expenseList());
    }
    root.replaceChildren(...kids);
    if (key) {
      const b = root.querySelector('[data-key="' + key.replace(/"/g, '\\"') + '"]');
      if (b) b.focus({ preventScroll: true });
    }
  }

  // ───────────── 精算券 ─────────────
  function settleTicket() {
    const res = Calc.settle(M.expenses, M.settlements, PEOPLE);

    const table = el('table', { class: 'sk-table print' },
      el('caption', { class: 'sr-only' }, '各自の払った合計、負担する合計、差額'),
      el('thead', null, el('tr', null,
        el('th', { scope: 'col' }, '氏名'), el('th', { scope: 'col' }, '払った'), el('th', { scope: 'col' }, '負担'), el('th', { scope: 'col' }, '差額'))),
      el('tbody', null, res.rows.map((r) => el('tr', null,
        el('th', { scope: 'row' }, r.person),
        el('td', null, yen(r.paid)), el('td', null, yen(r.burden)),
        el('td', { class: 'sk-diff' }, signed(r.diff))))));

    const rows = [];
    res.pending.forEach((x) => rows.push(payRow(x, null)));
    M.settlements.forEach((rec) => rows.push(payRow(rec, rec)));

    const allDone = !res.pending.length;
    return el('section', { class: 'sk', 'aria-labelledby': 'sk-title' },
      el('div', { class: 'sk-main' },
        el('div', { class: 'sk-top print' }, el('span', { id: 'sk-title' }, '精算券'), el('span', null, '立て替え ' + M.expenses.length + '件')),
        el('p', { class: 'sk-total' }, el('span', { class: 'print' }, '合計'), el('span', { class: 'sk-sum' }, yen(res.total)))),
      el('span', { class: 'tk-perf', 'aria-hidden': 'true' }),
      el('div', { class: 'sk-body' }, table,
        M.settlements.length ? el('p', { class: 'hint' }, '差額は、「払った」のチェックを引く前の数字です。') : null),
      el('span', { class: 'tk-perf', 'aria-hidden': 'true' }),
      el('div', { class: 'sk-body' },
        el('p', { class: 'sk-head print' }, allDone ? (M.settlements.length ? '精算は、すべて済んでいます' : '払う人はいません') : '払う人 → 受け取る人'),
        rows.length ? el('ul', { class: 'pays' }, rows) : null,
        rows.length ? el('p', { class: 'hint' }, '払ったら、穴を押してチェックします。もう一度押すと外れます。端数は、払った人が持ちます。') : null));
  }

  function payRow(x, rec) {
    const label = x.from + 'から' + x.to + 'へ' + yen(x.amount);
    return el('li', { class: 'pay' + (rec ? ' is-paid' : '') },
      el('span', { class: 'pay-route print' }, x.from, el('span', { class: 'arrow', 'aria-hidden': 'true' }, ' → '), x.to),
      el('span', { class: 'pay-amt print' }, yen(x.amount)),
      el('button', {
        type: 'button', class: 'pay-btn', 'data-key': 'pay-' + x.from + '-' + x.to + '-' + x.amount,
        'aria-pressed': String(!!rec), 'aria-label': label + '、払った',
        onclick: () => togglePay(x, rec)
      }, el('span', { class: 'hole-big ' + (rec ? 'on' : 'off'), 'aria-hidden': 'true' }), el('span', { class: 'print' }, '払った')),
      rec ? el('span', { class: 'pay-log print' }, 'チェック　' + rec.checkedBy + '　' + T.fmtStamp(rec.checkedAt)) : null);
  }

  async function togglePay(x, rec) {
    if (!S.me) { openWho(); return; }
    const k = 'p' + x.from + x.to + x.amount;
    if (busy.has(k)) return;
    busy.add(k);
    const prev = M.settlements;
    if (rec) {
      M.settlements = prev.filter((s) => s.id !== rec.id);
    } else {
      M.settlements = prev.concat({ id: -Date.now(), from: x.from, to: x.to, amount: x.amount, checkedBy: S.me, checkedAt: new Date().toISOString() });
    }
    render();
    try {
      if (rec) {
        await api('unpaySettlement', { id: rec.id });
      } else {
        const r = await api('paySettlement', { from: x.from, to: x.to, amount: x.amount, person: S.me });
        M.settlements = M.settlements.map((s) => (s.id < 0 && s.from === x.from && s.to === x.to && s.amount === x.amount ? r.settlement : s));
        render();
      }
    } catch (e) {
      M.settlements = prev;
      render();
      if (e.code !== 'bad_passcode') toast(plain(e, rec ? 'チェックを外すこと' : 'チェック'));
    } finally {
      busy.delete(k);
    }
  }

  // ───────────── 立て替えの一覧 ─────────────
  function expenseList() {
    const list = M.expenses.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
    const total = list.reduce((n, e) => n + e.amount, 0);
    return el('section', { class: 'prep-sec', 'aria-labelledby': 'h-exp' },
      el('div', { class: 'sec-head' }, el('h2', { id: 'h-exp' }, '立て替えの記録')),
      el('p', { class: 'sum' }, '合計 ' + yen(total) + '・' + list.length + '件'),
      list.length ? el('ul', { class: 'exps' }, list.map(expenseRow)) : el('p', { class: 'hint' }, 'まだありません。'));
  }

  function expenseRow(e) {
    const d = T.parseDue(e.date);
    const who = e.forWhom.length === PEOPLE.length ? PEOPLE.length + '人全員' : e.forWhom.join('・');
    const tt = e.taskId ? taskTitle(e.taskId) : '';
    return el('li', { class: 'exp' },
      el('button', { type: 'button', class: 'exp-btn', 'data-key': 'exp-' + e.id, onclick: () => openExpenseSheet(e) },
        el('span', { class: 'exp-top' }, el('span', { class: 'exp-title' }, e.title), el('span', { class: 'exp-amt' }, yen(e.amount))),
        el('span', { class: 'exp-meta' }, (d ? T.fmtDay(d.date) : e.date) + '　払った：' + e.payer),
        el('span', { class: 'exp-meta' }, '対象：' + who),
        tt ? el('span', { class: 'exp-meta' }, 'やること：' + tt) : null,
        e.note ? el('span', { class: 'exp-note' }, e.note) : null));
  }

  // ───────────── 立て替えの追加・編集 ─────────────
  const sheet = makeSheet('exp-sheet');

  // 全角の数字やカンマ・円が混ざっていても読む
  function parseAmount(v) {
    const s = String(v).normalize('NFKC').replace(/[,\s¥円]/g, '');
    return /^\d{1,8}$/.test(s) && Number(s) >= 1 ? Number(s) : null;
  }

  function openExpenseSheet(exp) {
    if (!S.me) { openWho(); return; }
    const isNew = !exp;
    sheet.title.textContent = isNew ? '立て替えを記録する' : '立て替えを直す';
    sheet.showError('');

    const title = el('input', { type: 'text', id: 'es-title', maxlength: '80', autocomplete: 'off', placeholder: '例：夕食', value: exp ? exp.title : '' });
    const amount = el('input', { type: 'text', id: 'es-amount', inputmode: 'numeric', autocomplete: 'off', placeholder: '例：4000', value: exp ? String(exp.amount) : '' });
    const date = el('input', { type: 'date', id: 'es-date', value: exp ? exp.date : T.ymd(new Date()) });
    const note = el('textarea', { id: 'es-note', rows: '2', maxlength: '400' });
    note.value = exp ? exp.note : '';

    const payer = exp ? exp.payer : S.me;
    const forWhom = exp ? exp.forWhom : PEOPLE;
    const payerChips = el('div', { class: 'cat-pick' }, PEOPLE.map((p) => el('label', { class: 'chip' },
      el('input', { type: 'radio', name: 'es-payer', value: p, checked: p === payer }), el('span', { class: 'chip-face' }, p))));
    const forChips = el('div', { class: 'cat-pick' }, PEOPLE.map((p) => el('label', { class: 'chip' },
      el('input', { type: 'checkbox', name: 'es-for', value: p, checked: forWhom.includes(p) }), el('span', { class: 'chip-face' }, p))));

    const taskSel = el('select', { id: 'es-task' }, el('option', { value: '' }, '（なし）'));
    const tasks = (T.prep ? T.prep.tasks() : []).slice().sort((a, b) => a.id - b.id);
    tasks.forEach((t) => taskSel.append(el('option', { value: String(t.id) }, t.title)));
    if (exp && exp.taskId && !tasks.some((t) => t.id === exp.taskId)) taskSel.append(el('option', { value: String(exp.taskId) }, '（見つからないやること）'));
    taskSel.value = exp && exp.taskId ? String(exp.taskId) : '';

    const split = el('p', { class: 'hint', role: 'status' });
    const form = el('form', { novalidate: true },
      el('div', { class: 'field' }, el('label', { for: 'es-title' }, '何に'), title),
      el('div', { class: 'field' }, el('label', { for: 'es-amount' }, '金額（円）'), amount),
      el('fieldset', { class: 'field' }, el('legend', null, '払った人'), payerChips),
      el('fieldset', { class: 'field' }, el('legend', null, '誰の分か（外した人は割り勘に入りません）'), forChips, split),
      el('div', { class: 'field' }, el('label', { for: 'es-date' }, '日付'), date),
      el('div', { class: 'field' }, el('label', { for: 'es-task' }, '関係するやること（任意）'), taskSel),
      el('div', { class: 'field' }, el('label', { for: 'es-note' }, 'メモ'), note,
        el('p', { class: 'hint' }, 'カード番号・口座番号は書かないでください。')));

    const who = () => [...form.querySelectorAll('input[name="es-for"]:checked')].map((i) => i.value);
    const picked = (name) => (form.querySelector('input[name="' + name + '"]:checked') || {}).value || '';
    function updateSplit() {
      const a = parseAmount(amount.value), n = who().length;
      if (!a || !n) { split.textContent = ''; return; }
      const base = Math.floor(a / n), rest = a - base * n;
      split.textContent = n + '人で割ると、1人 ' + yen(base) + (rest ? '。端数の' + yen(rest) + 'は、払った人が持ちます。' : '。');
    }
    form.addEventListener('input', updateSplit);
    form.addEventListener('change', updateSplit);
    updateSplit();

    const kids = [form];
    if (exp) {
      kids.push(el('div', { class: 'danger-zone' },
        el('button', { type: 'button', class: 'btn btn-sub', onclick: (e) => removeExpense(exp, e.currentTarget) }, '削除する')));
    }
    sheet.body.replaceChildren(...kids);

    const save = el('button', { type: 'submit', class: 'btn btn-main' }, '保存する');
    sheet.foot.replaceChildren(save);
    save.addEventListener('click', async (e) => {
      e.preventDefault();
      const name = title.value.trim();
      const a = parseAmount(amount.value);
      if (!name) { sheet.showError('何に使ったかを入れてください。'); title.focus(); return; }
      if (!a) { sheet.showError('金額は1円以上の整数で入れてください。'); amount.focus(); return; }
      if (!who().length) { sheet.showError('誰の分かを1人以上選んでください。'); return; }
      if (!date.value) { sheet.showError('日付を入れてください。'); date.focus(); return; }
      const fields = {
        title: name, amount: a, payer: picked('es-payer'), forWhom: who(), date: date.value,
        note: note.value.trim(), taskId: taskSel.value ? Number(taskSel.value) : ''
      };
      save.disabled = true; save.textContent = '保存しています';
      sheet.showError('');
      try {
        const r = isNew ? await api('createExpense', { expense: fields }) : await api('updateExpense', { id: exp.id, changes: fields });
        const i = M.expenses.findIndex((x) => x.id === r.expense.id);
        if (i >= 0) M.expenses[i] = r.expense; else M.expenses.push(r.expense);
        sheet.dlg.close();
        render();
      } catch (ex) {
        sheet.showError(plain(ex, '保存') + '入力した内容は残っています。');
        save.disabled = false; save.textContent = '保存する';
      }
    });
    form.addEventListener('submit', (e) => { e.preventDefault(); save.click(); });
    sheet.open();
    if (isNew) title.focus();
  }

  async function removeExpense(exp, btn) {
    btn.disabled = true;
    btn.textContent = '削除しています';
    try {
      await api('updateExpense', { id: exp.id, changes: { deleted: true } });
      M.expenses = M.expenses.filter((x) => x.id !== exp.id);
      sheet.dlg.close();
      render();
      toast('「' + exp.title + '」を削除しました', {
        label: '取り消す',
        fn: async () => {
          try {
            await api('updateExpense', { id: exp.id, changes: { deleted: false } });
            await load();
            toast('削除を取り消しました');
          } catch (e) {
            if (e.code !== 'bad_passcode') toast(plain(e, '取り消し'));
          }
        }
      });
    } catch (e) {
      btn.disabled = false;
      btn.textContent = '削除する';
      sheet.showError(plain(e, '削除'));
    }
  }

  document.addEventListener('trip:lock', () => { M.expenses = []; M.settlements = []; M.loaded = false; root.replaceChildren(); });
  document.addEventListener('trip:me', () => { if (M.loaded && S.tab === 'money') render(); });
  document.addEventListener('trip:tasks', () => { if (M.loaded && S.tab === 'money') render(); });

  T.tabs.money = { show, load };
})();
