/* 準備タブ：決めること（投票）と、やること（タスク）。ドット文字は使わず、静かな読みやすいリストにする。 */
(function () {
  'use strict';
  const T = window.TRIP;
  if (!T) return;
  const { $, el, PEOPLE, S, api, toast, errorText, makeSheet, openWho } = T;

  const BUYS = ['事前のみ', '当日のみ', 'どちらでも', '要確認'];
  const STATUSES = ['まだ', 'やってる', '済み'];
  const root = $('#prep-root');

  const P = {
    polls: [], options: [], votes: [], tasks: [],
    loaded: false, loading: false, loadedAt: 0, error: '',
    doneOpen: false, drafts: {}
  };
  const busy = new Set();

  const plain = (e, doing) => errorText(e, doing).replace('入力した内容は残っています。', '');

  // ───────────── 読み込み ─────────────
  async function load() {
    if (P.loading) return;
    P.loading = true;
    P.error = '';
    const btn = $('#refresh-btn');
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    if (!P.loaded) render();
    try {
      const r = await api('listPrep');
      P.polls = r.polls; P.options = r.options; P.votes = r.votes; P.tasks = r.tasks;
      P.loaded = true;
      P.loadedAt = Date.now();
    } catch (e) {
      if (e.code !== 'bad_passcode') {
        P.error = (P.loaded ? '最新にできませんでした。' : '読み込めませんでした。') + (e.code === 'no_passcode' ? e.message : '通信を確認して「最新にする」を押してください。');
      }
    } finally {
      P.loading = false;
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      render();
      document.dispatchEvent(new CustomEvent('trip:tasks'));
    }
  }

  // お金の画面が、タスクを紐づけるときに使う
  async function ensure() { if (!P.loaded) await load(); }

  function show() {
    if (!P.loaded || Date.now() - P.loadedAt > 30000) load(); else render();
  }

  // ───────────── 描画 ─────────────
  function render() {
    const active = document.activeElement;
    const key = active && root.contains(active) ? active.dataset.key : null;
    const kids = [];
    if (P.error) kids.push(el('p', { class: 'status is-error' }, P.error));
    if (!P.loaded && !P.error) kids.push(el('p', { class: 'status' }, '読み込んでいます'));
    if (P.loaded) kids.push(pollsSection(), tasksSection());
    root.replaceChildren(...kids);
    if (key) {
      const b = root.querySelector('[data-key="' + key.replace(/"/g, '\\"') + '"]');
      if (b) b.focus({ preventScroll: true });
    }
  }

  // ───────────── 決めること ─────────────
  function pollsSection() {
    return el('section', { class: 'prep-sec', 'aria-labelledby': 'h-polls' },
      el('div', { class: 'sec-head' },
        el('h2', { id: 'h-polls' }, '決めること'),
        el('button', { type: 'button', class: 'btn btn-sub', 'data-key': 'poll-new', onclick: openPollSheet }, '足す')),
      P.polls.length
        ? P.polls.map(pollBlock)
        : el('p', { class: 'hint' }, 'まだありません。決めたいことを足してください。'));
  }

  function pollBlock(poll) {
    const opts = P.options.filter((o) => o.pollId === poll.id).sort((a, b) => a.id - b.id);
    const fixed = opts.find((o) => o.id === poll.decidedOptionId) || null;
    const mine = P.votes.find((v) => v.pollId === poll.id && v.person === S.me);

    const box = el('section', { class: 'poll' + (fixed ? ' is-fixed' : ''), 'aria-label': poll.question },
      el('h3', { class: 'poll-q' }, poll.question));

    if (fixed) {
      box.append(el('div', { class: 'poll-fix' },
        el('p', { class: 'poll-fix-text' }, el('span', { class: 'tag tag-fix' }, '決定'), fixed.label),
        el('p', { class: 'hint' }, poll.decidedBy + 'が決めました　' + T.fmtStamp(poll.decidedAt)),
        el('button', { type: 'button', class: 'btn btn-sub', 'data-key': 'undecide-' + poll.id, onclick: () => decide(poll, 0) }, '決定を取り消す')));
    }

    if (opts.length) {
      box.append(el('ul', { class: 'opts' }, opts.map((o) => optionRow(poll, o, mine, fixed))));
    } else {
      box.append(el('p', { class: 'hint' }, 'まだ選択肢がありません。候補を足してください。'));
    }

    const inId = 'opt-in-' + poll.id;
    const input = el('input', {
      type: 'text', id: inId, maxlength: '40', autocomplete: 'off', placeholder: '選択肢を足す', value: P.drafts[poll.id] || '',
      oninput: (e) => { P.drafts[poll.id] = e.target.value; }
    });
    box.append(el('form', {
      class: 'add-opt', novalidate: true,
      onsubmit: (e) => { e.preventDefault(); addOption(poll, input); }
    },
      el('label', { class: 'sr-only', for: inId }, '「' + poll.question + '」の選択肢を足す'),
      input,
      el('button', { type: 'submit', class: 'btn btn-sub', 'data-key': 'addopt-' + poll.id }, '足す')));
    return box;
  }

  function optionRow(poll, o, mine, fixed) {
    const who = PEOPLE.filter((p) => P.votes.some((v) => v.pollId === poll.id && v.optionId === o.id && v.person === p));
    const picked = !!mine && mine.optionId === o.id;
    const isFix = !!fixed && fixed.id === o.id;
    const label = o.label + '、' + who.length + '票' + (who.length ? '（' + who.join('、') + '）' : '') + (picked ? '、あなたが選択中' : '');
    return el('li', { class: 'opt' + (picked ? ' is-mine' : '') + (isFix ? ' is-fix' : '') },
      el('button', {
        type: 'button', class: 'opt-pick', 'data-key': 'opt-' + o.id,
        'aria-pressed': String(picked), 'aria-label': label,
        onclick: () => vote(poll, o)
      },
        el('span', { class: 'mark', 'aria-hidden': 'true' }),
        el('span', { class: 'opt-label' }, o.label),
        el('span', { class: 'opt-count', 'aria-hidden': 'true' }, who.length + '票')),
      fixed ? null : el('button', { type: 'button', class: 'btn btn-sub opt-decide', 'data-key': 'decide-' + o.id, onclick: () => decide(poll, o.id) }, 'これで決定'),
      el('p', { class: 'opt-who', 'aria-hidden': 'true' }, who.length ? who.join('・') : '票なし'));
  }

  async function vote(poll, o) {
    if (!S.me) { openWho(); return; }
    const k = 'v' + poll.id;
    if (busy.has(k)) return;
    busy.add(k);
    const prev = P.votes;
    const mine = prev.find((v) => v.pollId === poll.id && v.person === S.me);
    const next = mine && mine.optionId === o.id ? 0 : o.id; // 同じものをもう一度押すと外れる
    P.votes = prev.filter((v) => !(v.pollId === poll.id && v.person === S.me));
    if (next) P.votes.push({ pollId: poll.id, person: S.me, optionId: next });
    render();
    try {
      await api('vote', { pollId: poll.id, person: S.me, optionId: next });
    } catch (e) {
      P.votes = prev;
      render();
      if (e.code !== 'bad_passcode') toast(plain(e, '投票'));
    } finally {
      busy.delete(k);
    }
  }

  async function decide(poll, optionId) {
    if (!S.me) { openWho(); return; }
    const k = 'd' + poll.id;
    if (busy.has(k)) return;
    busy.add(k);
    const before = { id: poll.decidedOptionId, by: poll.decidedBy, at: poll.decidedAt };
    poll.decidedOptionId = optionId || null;
    poll.decidedBy = optionId ? S.me : '';
    poll.decidedAt = optionId ? new Date().toISOString() : '';
    render();
    try {
      const r = await api('decide', { pollId: poll.id, optionId, person: S.me });
      Object.assign(poll, r.poll);
      render();
    } catch (e) {
      poll.decidedOptionId = before.id; poll.decidedBy = before.by; poll.decidedAt = before.at;
      render();
      if (e.code !== 'bad_passcode') toast(plain(e, optionId ? '決定' : '取り消し'));
    } finally {
      busy.delete(k);
    }
  }

  async function addOption(poll, input) {
    if (!S.me) { openWho(); return; }
    const label = input.value.trim();
    if (!label) { input.focus(); return; }
    const k = 'a' + poll.id;
    if (busy.has(k)) return;
    busy.add(k);
    const btn = input.form.querySelector('button');
    btn.disabled = true;
    try {
      const r = await api('addOption', { pollId: poll.id, label, person: S.me });
      P.options.push(r.option);
      P.drafts[poll.id] = '';
      render();
      const again = $('#opt-in-' + poll.id);
      if (again) again.focus({ preventScroll: true });
    } catch (e) {
      btn.disabled = false;
      if (e.code !== 'bad_passcode') toast(plain(e, '選択肢の追加'));
    } finally {
      busy.delete(k);
    }
  }

  // 質問を足す
  const pollSheet = makeSheet('poll-sheet');
  function openPollSheet() {
    if (!S.me) { openWho(); return; }
    pollSheet.title.textContent = '決めることを足す';
    pollSheet.showError('');
    const q = el('input', { type: 'text', id: 'ps-q', maxlength: '80', autocomplete: 'off', placeholder: '例：行きの交通は？' });
    const opts = el('textarea', { id: 'ps-opts', rows: '4', placeholder: '1行に1つ。あとから足せるので、空でもOK' });
    const save = el('button', { type: 'submit', class: 'btn btn-main' }, '足す');
    const form = el('form', { novalidate: true },
      el('div', { class: 'field' }, el('label', { for: 'ps-q' }, '質問'), q),
      el('div', { class: 'field' }, el('label', { for: 'ps-opts' }, '選択肢（任意）'), opts));
    pollSheet.body.replaceChildren(form);
    pollSheet.foot.replaceChildren(save);
    save.addEventListener('click', async (e) => {
      e.preventDefault();
      const question = q.value.trim();
      if (!question) { pollSheet.showError('質問を入れてください。'); q.focus(); return; }
      const options = opts.value.split('\n').map((x) => x.trim()).filter(Boolean);
      save.disabled = true; save.textContent = '足しています';
      pollSheet.showError('');
      try {
        const r = await api('createPoll', { poll: { question, options, createdBy: S.me } });
        P.polls.push(r.poll);
        P.options.push(...r.options);
        pollSheet.dlg.close();
        render();
      } catch (ex) {
        pollSheet.showError(plain(ex, '追加') + '入力した内容は残っています。');
        save.disabled = false; save.textContent = '足す';
      }
    });
    form.addEventListener('submit', (e) => { e.preventDefault(); save.click(); });
    pollSheet.open();
    q.focus();
  }

  // ───────────── やること ─────────────
  function dueInfo(t) {
    const d = T.parseDue(t.due);
    if (!d) return null;
    const now = new Date();
    const end = d.time
      ? new Date(d.y, d.mo - 1, d.d, +d.time.slice(0, 2), +d.time.slice(3))
      : new Date(d.y, d.mo - 1, d.d, 23, 59, 59);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const days = Math.round((d.date - today) / 86400000);
    const overdue = end < now;
    const label = overdue ? '期限切れ' : days === 0 ? '今日まで' : 'あと' + days + '日';
    return { text: T.fmtDay(d.date) + (d.time ? ' ' + d.time : ''), overdue, urgent: overdue || days <= 3, label, ms: end.getTime() };
  }

  function sortTasks(list) {
    return list.slice().sort((a, b) => {
      const x = dueInfo(a), y = dueInfo(b);
      return (x ? x.ms : Infinity) - (y ? y.ms : Infinity) || a.id - b.id;
    });
  }

  function tasksSection() {
    const open = sortTasks(P.tasks.filter((t) => t.status !== '済み'));
    const done = P.tasks.filter((t) => t.status === '済み').sort((a, b) => (a.doneAt < b.doneAt ? 1 : -1));
    const nobody = open.filter((t) => !t.assignees.length).length;

    const sec = el('section', { class: 'prep-sec', 'aria-labelledby': 'h-tasks' },
      el('div', { class: 'sec-head' },
        el('h2', { id: 'h-tasks' }, 'やること'),
        el('button', { type: 'button', class: 'btn btn-sub', 'data-key': 'task-new', onclick: () => openTaskSheet(null) }, '足す')),
      el('p', { class: 'sum' }, '未完了 ' + open.length + '件' + (nobody ? '・担当なし ' + nobody + '件' : '')));

    sec.append(open.length
      ? el('ul', { class: 'tasks' }, open.map(taskRow))
      : el('p', { class: 'hint' }, P.tasks.length ? 'すべて済みました。' : 'まだありません。やることを足してください。'));

    if (done.length) {
      const fold = el('details', { class: 'done-fold', ontoggle: (e) => { P.doneOpen = e.target.open; } },
        el('summary', { 'data-key': 'done-fold' }, '済み ' + done.length + '件'),
        el('ul', { class: 'tasks' }, done.map(taskRow)));
      if (P.doneOpen) fold.open = true;
      sec.append(fold);
    }
    return sec;
  }

  function taskRow(t) {
    const due = t.status === '済み' ? null : dueInfo(t);
    const urgent = !!due && due.urgent;
    const mineOn = t.assignees.includes(S.me);
    const d = T.parseDue(t.due);

    const li = el('li', { class: 'task' + (urgent ? ' is-urgent' : '') + (t.status === '済み' ? ' is-done' : ''), 'data-status': t.status });

    // 本文は大きな1つのボタン（押すと、直すシートが開く）
    li.append(el('button', { type: 'button', class: 'task-open', 'data-key': 'task-' + t.id, onclick: () => openTaskSheet(t) },
      el('span', { class: 'task-title' }, t.buy ? el('span', { class: 'tag' }, t.buy) : null, t.title),
      t.due ? el('span', { class: 'task-due' },
        '期限 ', d ? T.fmtDay(d.date) + (d.time ? ' ' + d.time : '') : t.due,
        due ? el('span', { class: 'when' + (urgent ? ' is-urgent' : '') }, due.label) : null) : null,
      t.status === '済み'
        ? el('span', { class: 'task-done' }, '済み　' + (t.doneBy || '') + '　' + T.fmtStamp(t.doneAt) + (t.assignees.length ? '　担当 ' + t.assignees.join('、') : ''))
        : el('span', { class: 'task-who' }, t.assignees.length ? '担当 ' + t.assignees.join('、') : el('span', { class: 'tag tag-none' }, '担当なし')),
      t.note ? el('span', { class: 'task-note' }, t.note) : null));

    li.append(el('div', { class: 'task-ctrl' },
      el('div', { class: 'st', role: 'group', 'aria-label': '「' + t.title + '」の状態' },
        STATUSES.map((s) => el('button', {
          type: 'button', class: 'st-btn', 'data-key': 'st-' + t.id + '-' + s,
          'aria-pressed': String(t.status === s), onclick: () => setStatus(t, s)
        }, s))),
      t.status === '済み' ? null : el('button', {
        type: 'button', class: 'btn btn-sub task-me', 'data-key': 'me-' + t.id,
        'aria-label': '「' + t.title + '」の担当を' + (mineOn ? 'やめる' : 'やる'),
        onclick: () => assign(t, !mineOn)
      }, mineOn ? 'やめる' : 'やる'),
      T.safeHttp(t.link) ? el('span', { class: 'task-link' }, el('a', { href: T.safeHttp(t.link), target: '_blank', rel: 'noopener' }, 'リンクを開く')) : null));
    return li;
  }

  function mergeTask(next) {
    const i = P.tasks.findIndex((x) => x.id === next.id);
    if (i >= 0) P.tasks[i] = next; else P.tasks.push(next);
  }

  async function assign(t, on) {
    if (!S.me) { openWho(); return; }
    const k = 't' + t.id;
    if (busy.has(k)) return;
    busy.add(k);
    const prev = t.assignees;
    t.assignees = (on ? prev.concat(S.me) : prev.filter((x) => x !== S.me)).sort((a, b) => PEOPLE.indexOf(a) - PEOPLE.indexOf(b));
    render();
    try {
      const r = await api('assignTask', { id: t.id, person: S.me, on });
      mergeTask(r.task);
      render();
    } catch (e) {
      t.assignees = prev;
      render();
      if (e.code !== 'bad_passcode') toast(plain(e, '担当の変更'));
    } finally {
      busy.delete(k);
    }
  }

  async function setStatus(t, status) {
    if (!S.me) { openWho(); return; }
    if (t.status === status) return;
    const k = 't' + t.id;
    if (busy.has(k)) return;
    busy.add(k);
    const before = { status: t.status, doneBy: t.doneBy, doneAt: t.doneAt };
    t.status = status;
    if (status === '済み') { t.doneBy = S.me; t.doneAt = new Date().toISOString(); } else { t.doneBy = ''; t.doneAt = ''; }
    render();
    try {
      const r = await api('updateTask', { id: t.id, person: S.me, changes: { status } });
      mergeTask(r.task);
      render();
      if (status === '済み') {
        toast('「' + t.title + '」を済みにしました', { label: '元に戻す', fn: () => { const x = P.tasks.find((y) => y.id === t.id); if (x) setStatus(x, before.status); } });
      }
    } catch (e) {
      Object.assign(t, before);
      render();
      if (e.code !== 'bad_passcode') toast(plain(e, '状態の変更'));
    } finally {
      busy.delete(k);
    }
  }

  // やることの追加・編集シート
  const taskSheet = makeSheet('task-sheet');

  function radioChips(name, values, current, withKey) {
    return el('div', { class: 'cat-pick' }, values.map((v) => el('label', { class: 'chip' },
      el('input', { type: 'radio', name, value: v, checked: v === current }),
      el('span', { class: 'chip-face' }, v))));
  }
  const picked = (form, name) => (form.querySelector('input[name="' + name + '"]:checked') || {}).value || '';

  function openTaskSheet(task) {
    if (!S.me) { openWho(); return; }
    const isNew = !task;
    const d = task ? T.parseDue(task.due) : null;
    taskSheet.title.textContent = isNew ? 'やることを足す' : 'やることを直す';
    taskSheet.showError('');

    const title = el('input', { type: 'text', id: 'ts-title', maxlength: '80', autocomplete: 'off', value: task ? task.title : '' });
    const date = el('input', { type: 'date', id: 'ts-date', value: d ? d.y + '-' + String(d.mo).padStart(2, '0') + '-' + String(d.d).padStart(2, '0') : '' });
    const time = el('input', { type: 'time', id: 'ts-time', value: d ? d.time : '' });
    const link = el('input', { type: 'url', id: 'ts-link', maxlength: '1000', autocomplete: 'off', inputmode: 'url', placeholder: 'https://', value: task ? task.link : '' });
    const note = el('textarea', { id: 'ts-note', rows: '3', maxlength: '400' });
    note.value = task ? task.note : '';
    const mine = el('input', { type: 'checkbox', id: 'ts-mine' });

    const form = el('form', { novalidate: true },
      el('div', { class: 'field' }, el('label', { for: 'ts-title' }, 'やること'), title),
      el('div', { class: 'field' },
        el('span', { class: 'field-label' }, '期限（日付だけでもOK。なければ空のまま）'),
        el('div', { class: 'due-row' },
          el('label', { class: 'sr-only', for: 'ts-date' }, '期限の日付'), date,
          el('label', { class: 'sr-only', for: 'ts-time' }, '期限の時刻'), time)),
      el('fieldset', { class: 'field' }, el('legend', null, '買い方'), radioChips('ts-buy', BUYS, task && task.buy ? task.buy : 'どちらでも')),
      isNew ? null : el('fieldset', { class: 'field' }, el('legend', null, '状態'), radioChips('ts-status', STATUSES, task.status)),
      isNew ? el('div', { class: 'field check-line' }, mine, el('label', { for: 'ts-mine' }, '自分が担当する（やる）')) : null,
      el('div', { class: 'field' }, el('label', { for: 'ts-link' }, '予約などのリンク'), link),
      el('div', { class: 'field' }, el('label', { for: 'ts-note' }, 'メモ'), note));

    const kids = [form];
    if (task) {
      if (task.status === '済み') kids.push(el('p', { class: 'hint' }, '済ませた人：' + (task.doneBy || '─') + '　' + T.fmtStamp(task.doneAt)));
      kids.push(el('p', { class: 'hint' }, '担当：' + (task.assignees.length ? task.assignees.join('、') : 'なし') + '。担当は、一覧の「やる」「やめる」で自分で入れます。'));
      kids.push(el('div', { class: 'danger-zone' },
        el('button', { type: 'button', class: 'btn btn-sub', onclick: (e) => removeTask(task, e.currentTarget) }, '削除する')));
    }
    taskSheet.body.replaceChildren(...kids);

    const save = el('button', { type: 'submit', class: 'btn btn-main' }, '保存する');
    taskSheet.foot.replaceChildren(save);

    save.addEventListener('click', async (e) => {
      e.preventDefault();
      const name = title.value.trim();
      if (!name) { taskSheet.showError('やることを入れてください。'); title.focus(); return; }
      if (time.value && !date.value) { taskSheet.showError('時刻だけは入れられません。日付も入れてください。'); date.focus(); return; }
      const url = link.value.trim();
      if (url && !T.safeHttp(url)) { taskSheet.showError('リンクは http で始まるものを入れてください。'); link.focus(); return; }
      const fields = {
        title: name, due: date.value ? date.value + (time.value ? ' ' + time.value : '') : '',
        buy: picked(form, 'ts-buy'), link: url, note: note.value.trim()
      };
      save.disabled = true; save.textContent = '保存しています';
      taskSheet.showError('');
      try {
        let r;
        if (isNew) {
          r = await api('createTask', { person: S.me, task: Object.assign({ status: 'まだ' }, fields) });
          if (mine.checked) r = await api('assignTask', { id: r.task.id, person: S.me, on: true });
        } else {
          r = await api('updateTask', { id: task.id, person: S.me, changes: Object.assign({ status: picked(form, 'ts-status') || task.status }, fields) });
        }
        mergeTask(r.task);
        taskSheet.dlg.close();
        render();
      } catch (ex) {
        taskSheet.showError(plain(ex, '保存') + '入力した内容は残っています。');
        save.disabled = false; save.textContent = '保存する';
      }
    });
    form.addEventListener('submit', (e) => { e.preventDefault(); save.click(); });
    taskSheet.open();
    if (isNew) title.focus();
  }

  async function removeTask(task, btn) {
    btn.disabled = true;
    btn.textContent = '削除しています';
    try {
      await api('updateTask', { id: task.id, person: S.me, changes: { deleted: true } });
      P.tasks = P.tasks.filter((x) => x.id !== task.id);
      taskSheet.dlg.close();
      render();
      toast('「' + task.title + '」を削除しました', {
        label: '取り消す',
        fn: async () => {
          try {
            await api('updateTask', { id: task.id, person: S.me, changes: { deleted: false } });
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
      taskSheet.showError(plain(e, '削除'));
    }
  }

  document.addEventListener('trip:lock', () => { P.polls = []; P.options = []; P.votes = []; P.tasks = []; P.loaded = false; P.drafts = {}; root.replaceChildren(); });
  document.addEventListener('trip:me', () => { if (P.loaded && S.tab === 'prep') render(); });

  T.tabs.prep = { show, load };
  T.prep = { ensure, tasks: () => P.tasks };
})();
