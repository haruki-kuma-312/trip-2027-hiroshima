/* 2027年3月 広島・瀬戸内：行きたい場所を共有するサイト */
(function () {
  'use strict';

  // ───────────── 定数 ─────────────
  const PEOPLE = ['ゆーじ', 'ばやし', 'いわき', 'てつ'];
  const PROPOSERS = PEOPLE.concat(['全員']);
  const CATS = ['飲食', '観光', '神社・寺', 'アート', '絶景・橋', '泊まる', '未分類'];
  const CAT_COLOR = {
    '飲食': '#E39B2D', '観光': '#4C9A6A', '神社・寺': '#A0785A', 'アート': '#8C6BB1',
    '絶景・橋': '#3D86B8', '泊まる': '#5B6B8C', '未分類': '#9AA5AA'
  };
  const FARE_MARK = { '安い': '¥', '普通': '¥¥', '高い': '¥¥¥' };
  const PIN_LABEL = { link: 'リンクから', geocode: '場所名から', tap: '地図から', none: 'ピン未設定' };
  const STORE_KEY = 'trip2027.me';
  const PASS_KEY = 'trip2027.pass';
  const API_URL = (window.APP_CONFIG && window.APP_CONFIG.GAS_URL) || '';
  const REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ───────────── 道具 ─────────────
  const $ = (s, r) => (r || document).querySelector(s);
  const pad = (n) => String(n).padStart(4, '0');

  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v === null || v === undefined) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid === null || kid === undefined || kid === false) continue;
      e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return e;
  }

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 保存できなくても使える */ } },
    remove(k) { try { localStorage.removeItem(k); } catch (e) { /* 消せなくても使える */ } }
  };

  function fmtDate(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return d.getFullYear() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getDate()).padStart(2, '0');
  }

  function safeHttp(u) {
    try {
      const x = new URL(u);
      return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : '';
    } catch (e) { return ''; }
  }

  // ───────────── 通信 ─────────────
  class AppError extends Error {
    constructor(code, message) { super(message || code); this.code = code; }
  }

  async function api(action, payload) {
    if (!API_URL) throw new AppError('not_configured');
    let res;
    try {
      res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ action }, payload || {}, { passcode: S.pass }))
      });
    } catch (e) {
      throw new AppError('network');
    }
    let data;
    try { data = await res.json(); } catch (e) { throw new AppError('bad_response'); }
    if (!data || data.ok !== true) {
      const err = new AppError((data && data.error) || 'error', data && data.message);
      if (err.code === 'bad_passcode') badPasscode(); // 保存した合言葉を消して、入力画面に戻す
      throw err;
    }
    return data;
  }

  // ───────────── 状態 ─────────────
  const S = {
    me: null,
    pass: '',
    tab: 'places',
    places: [],
    ratings: new Map(), // placeId -> { person: stars }
    filter: '全部',
    sort: 'new',
    selected: null,
    loading: false,
    loadedOnce: false,
    loadedAt: 0,
    needFit: true,
    detail: null,   // { id, draft, orig, busy }
    placing: null   // { id, draft }
  };

  function normPlace(p) {
    const lat = p.lat === null || p.lat === '' || p.lat === undefined ? null : Number(p.lat);
    const lng = p.lng === null || p.lng === '' || p.lng === undefined ? null : Number(p.lng);
    const pinned = lat !== null && lng !== null && isFinite(lat) && isFinite(lng);
    return {
      id: Number(p.id),
      name: String(p.name || ''),
      category: CATS.includes(p.category) ? p.category : '未分類',
      proposer: PROPOSERS.includes(p.proposer) ? p.proposer : '全員',
      mapUrl: String(p.mapUrl || ''),
      sourceUrl: String(p.sourceUrl || ''),
      lat: pinned ? lat : null,
      lng: pinned ? lng : null,
      pinSource: pinned ? (p.pinSource || 'tap') : 'none',
      budget: FARE_MARK[p.budget] ? p.budget : '',
      note: String(p.note || ''),
      createdAt: String(p.createdAt || '')
    };
  }
  const hasPin = (p) => p.lat !== null && p.lng !== null;
  const byId = (id) => S.places.find((p) => p.id === Number(id));

  function setRatings(list) {
    const m = new Map();
    (list || []).forEach((r) => {
      const id = Number(r.placeId);
      if (!m.has(id)) m.set(id, {});
      m.get(id)[r.person] = Number(r.stars);
    });
    S.ratings = m;
    if (typeof keepPendingRates === 'function') keepPendingRates();
  }
  const starsOf = (id, person) => (S.ratings.get(Number(id)) || {})[person] || 0;
  function avgOf(id) {
    const vals = PEOPLE.map((p) => starsOf(id, p)).filter((n) => n > 0);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }

  function visiblePlaces() {
    let list = S.places.filter((p) => S.filter === '全部' || p.category === S.filter);
    const byNew = (a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id - b.id);
    if (S.sort === 'avg') {
      list = list.slice().sort((a, b) => {
        const x = avgOf(a.id), y = avgOf(b.id);
        return (y === null ? -1 : y) - (x === null ? -1 : x) || byNew(a, b);
      });
    } else {
      list = list.slice().sort(byNew);
    }
    return list;
  }

  // ───────────── 切符の部品 ─────────────
  function stampEl(who, extra) {
    return el('span', { class: 'stamp' + (extra ? ' ' + extra : ''), 'aria-hidden': 'true' }, who);
  }

  function holesEl(n) {
    const wrap = el('span', { class: 'holes', 'aria-hidden': 'true' });
    for (let i = 1; i <= 5; i++) wrap.append(el('span', { class: 'hole ' + (i <= n ? 'on' : 'off') }));
    return wrap;
  }

  function ratingLabel(person, id) {
    const n = starsOf(id, person);
    return person + ' ' + (n ? n + '/5' : '未評価');
  }

  // 一覧の切符の右下：平均と運賃
  function asideEl(p) {
    const a = avgOf(p.id);
    return el('span', { class: 'tk-aside' },
      a === null
        ? el('span', { class: 'avg' }, '未評価')
        : el('span', { class: 'avg' }, '平均 ', el('span', { class: 'avg-num' }, a.toFixed(1))),
      p.budget ? el('span', { class: 'fare-print' }, FARE_MARK[p.budget]) : null);
  }

  // 一覧・発券直後に使う、読むだけの切符
  function buildTicket(p, interactive) {
    const root = el(interactive ? 'button' : 'div', {
      class: interactive ? 'ticket' : 'tk',
      type: interactive ? 'button' : false,
      'data-cat': p.category
    });
    const a = avgOf(p.id);
    root.append(
      el('span', { class: 'tk-main' },
        el('span', { class: 'tk-top print' }, el('span', null, 'No.' + pad(p.id)), el('span', null, p.category)),
        el('span', { class: 'tk-name' }, p.name),
        hasPin(p) ? null : el('span', { class: 'tk-pin print' }, 'ピン未設定', el('span', { class: 'wide-only' }, ' ─ 地図リンク待ち')),
        stampEl(p.proposer)
      ),
      el('span', { class: 'tk-perf', 'aria-hidden': 'true' }),
      el('span', { class: 'tk-sub print' },
        PEOPLE.map((person) => el('span', { class: 'vote', role: 'img', 'aria-label': ratingLabel(person, p.id) },
          el('span', { class: 'vote-name print' }, el('span', { class: 'wide-only' }, person), el('span', { class: 'compact-only', title: person }, person.slice(0, 1))),
          holesEl(starsOf(p.id, person)))),
        asideEl(p))
    );
    if (interactive) {
      const parts = ['No.' + Number(p.id), p.name, p.category, '提案者 ' + p.proposer];
      if (p.budget) parts.push('予算 ' + p.budget);
      parts.push(hasPin(p) ? '' : 'ピン未設定');
      parts.push(PEOPLE.map((x) => ratingLabel(x, p.id)).join('、'));
      parts.push(a === null ? '' : '平均 ' + a.toFixed(1));
      root.setAttribute('aria-label', parts.filter(Boolean).join('、') + '。詳細を開く');
    }
    return root;
  }

  // ───────────── 地図 ─────────────
  const hasMap = !!window.L;
  const SETOUCHI = [[33.9, 132.0], [34.65, 134.95]]; // 柳井〜淡路島が収まる範囲（ピンがないときの初期表示）
  let map = null;
  const markerLayer = hasMap ? L.layerGroup() : null;
  const markers = new Map();

  const SHAPE_URL = 'data/japan-simple.json'; // 都道府県境を間引いたデフォルメ地図（dev/build-map.py で作る）
  const DETAIL_ZOOM = 11;                     // これ以上に拡大すると、地理院の白地図に切り替わる
  const LABEL_MAX_ZOOM = 9.5;                 // 県名を出すのは、このズームまで

  function initMap() {
    if (!hasMap || map) return;
    map = L.map('map', { zoomControl: false, attributionControl: false, minZoom: 5, maxZoom: 18, zoomSnap: 0.5 }).fitBounds(SETOUCHI, { padding: [24, 24], animate: false });
    map.createPane('shape');
    map.getPane('shape').style.zIndex = 150; // 地図タイル（200）の下。拡大して詳細な地図が出ると、隠れる
    map.createPane('shapeLabel');
    map.getPane('shapeLabel').style.zIndex = 160; // 県名。デフォルメ地図の上、ピンの下
    L.control.zoom({ position: 'topleft', zoomInTitle: '拡大', zoomOutTitle: '縮小',
      zoomInText: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square"/></svg>', zoomOutText: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square"/></svg>' }).addTo(map); // 全画面ボタンと同じ線の太さ
    loadShapes();
    // 静かな地図：国土地理院の白地図（ズーム14まで）。白地図がないズーム15以上は淡色地図に切り替える
    const GSI = 'https://cyberjapandata.gsi.go.jp/xyz/';
    L.tileLayer(GSI + 'blank/{z}/{x}/{y}.png', {
      minZoom: DETAIL_ZOOM, maxZoom: 14
    }).addTo(map); // 出典は地図の上に出さず、一覧のいちばん下に書く（.credit）
    L.tileLayer(GSI + 'pale/{z}/{x}/{y}.png', { minZoom: 15, maxZoom: 18 }).addTo(map);
    markerLayer.addTo(map);
    map.on('click', onMapClick);
    window.addEventListener('resize', () => { if (map) map.invalidateSize(); });
  }

  // デフォルメ地図：海岸線と県境だけの白い地図に、県名を添える。細かい島や地名は出さない
  function loadShapes() {
    fetch(SHAPE_URL).then((r) => r.json()).then((geo) => {
      if (!map) return;
      L.geoJSON(geo, {
        pane: 'shape', interactive: false,
        style: { color: '#7C8A92', weight: 1, fillColor: '#FCFDFD', fillOpacity: 1, lineJoin: 'round' }
      }).addTo(map);
      const labels = L.layerGroup();
      geo.features.forEach((f) => {
        if (![28, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 44].includes(f.properties.id)) return;
        const c = labelPoint(f.geometry);
        labels.addLayer(L.marker(c, {
          pane: 'shapeLabel', interactive: false, keyboard: false,
          icon: L.divIcon({ className: 'pref-label', html: f.properties.name, iconSize: [60, 16], iconAnchor: [30, 8] })
        }));
      });
      const sync = () => { if (map.getZoom() <= LABEL_MAX_ZOOM) labels.addTo(map); else labels.remove(); };
      map.on('zoomend', sync);
      sync();
    }).catch(() => { /* 取れなくても、ピンと切符は使える */ });
  }

  // 県名を置く場所：いちばん大きい陸地の、重心
  function labelPoint(g) {
    let best = null, bestA = -1;
    g.coordinates.forEach((poly) => {
      const r = poly[0];
      let a = 0, cx = 0, cy = 0;
      for (let i = 0; i < r.length - 1; i++) {
        const f = r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
        a += f; cx += (r[i][0] + r[i + 1][0]) * f; cy += (r[i][1] + r[i + 1][1]) * f;
      }
      a /= 2;
      if (Math.abs(a) > bestA) { bestA = Math.abs(a); best = [cy / (6 * a), cx / (6 * a)]; }
    });
    return best;
  }

  function pinIcon(p, selected) {
    return L.divIcon({
      className: 'pin-icon' + (selected ? ' is-selected' : ''),
      html: '<span class="pin" style="--cat:' + CAT_COLOR[p.category] + '"></span>',
      iconSize: [44, 44], iconAnchor: [22, 22]
    });
  }

  function renderMap() {
    if (!map) return;
    markerLayer.clearLayers();
    markers.clear();
    visiblePlaces().filter(hasPin).forEach((p) => {
      const m = L.marker([p.lat, p.lng], {
        icon: pinIcon(p, p.id === S.selected), title: p.name, alt: p.name, keyboard: true,
        zIndexOffset: p.id === S.selected ? 1000 : 0
      });
      m.on('click', () => {
        if (S.placing) return;
        select(p.id, { scroll: true });
        if (isFull()) openDetail(p.id, null, 'view'); // 全画面では一覧が見えないので、切符をそのまま開く
      });
      m.addTo(markerLayer);
      markers.set(p.id, m);
    });
  }

  function markSelectedPin() {
    markers.forEach((m, id) => {
      const elx = m.getElement();
      if (elx) elx.classList.toggle('is-selected', id === S.selected);
      m.setZIndexOffset(id === S.selected ? 1000 : 0);
    });
  }

  function fitMap() {
    if (!map) return;
    map.invalidateSize();
    const pts = visiblePlaces().filter(hasPin).map((p) => [p.lat, p.lng]);
    if (!pts.length) map.fitBounds(SETOUCHI, { padding: [24, 24], animate: false });
    else if (pts.length === 1) map.setView(pts[0], 11, { animate: false });
    else map.fitBounds(pts, { padding: [48, 48], maxZoom: 12, animate: false });
  }

  // ───────────── 一覧の描画 ─────────────
  function renderChips() {
    const wrap = $('#chips');
    const keep = wrap.scrollLeft; // 描き直しても、横の位置を戻さない
    wrap.replaceChildren();
    ['全部'].concat(CATS).forEach((c) => {
      wrap.append(el('button', {
        type: 'button', class: 'chip-face', 'data-cat': c === '全部' ? false : c,
        'aria-pressed': String(S.filter === c),
        onclick: () => { S.filter = c; renderAll(); fitMap(); }
      }, c === '全部' ? null : el('i', { class: 'sw', 'aria-hidden': 'true' }), c));
    });
    wrap.scrollLeft = keep;
    const on = wrap.querySelector('[aria-pressed="true"]');
    if (on) { // 選んだ分類が端で切れていたら、見える位置まで寄せる
      const a = on.offsetLeft - 12, b = on.offsetLeft + on.offsetWidth + 12;
      if (a < wrap.scrollLeft) wrap.scrollLeft = Math.max(0, a);
      else if (b > wrap.scrollLeft + wrap.clientWidth) wrap.scrollLeft = b - wrap.clientWidth;
    }
    chipsEdge();
  }
  // 右に続きがあるあいだだけ、端を薄れさせる（スクロールバーは隠している）
  function chipsEdge() {
    const w = $('#chips');
    w.classList.toggle('at-end', w.scrollLeft + w.clientWidth >= w.scrollWidth - 2);
  }

  $('#chips').addEventListener('scroll', chipsEdge, { passive: true });

  function renderList() {
    const list = visiblePlaces();
    const ol = $('#tickets');
    ol.replaceChildren(...list.map((p) => {
      const b = buildTicket(p, true);
      b.addEventListener('click', () => { select(p.id, { pan: true }); openDetail(p.id, null, 'view'); });
      if (p.id === S.selected) b.setAttribute('aria-current', 'true');
      return el('li', { 'data-id': p.id }, b);
    }));
    const empty = $('#empty');
    if (S.loadedOnce && !S.places.length) {
      empty.textContent = 'まだ切符がありません。行きたい場所を発券しよう';
      empty.hidden = false;
    } else if (S.loadedOnce && !list.length) {
      empty.textContent = 'この分類の切符はまだありません。';
      empty.hidden = false;
    } else {
      empty.hidden = true;
    }
    document.querySelectorAll('.seg').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sort === S.sort)));
  }

  function renderAll() {
    renderChips();
    renderList();
    renderMap();
    if (S.needFit && S.loadedOnce) { S.needFit = false; fitMap(); }
  }

  function select(id, opt) {
    S.selected = id;
    document.querySelectorAll('#tickets .ticket').forEach((b) => {
      const on = Number(b.closest('li').dataset.id) === id;
      if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
    markSelectedPin();
    if (opt && opt.scroll) {
      const li = $('#tickets li[data-id="' + id + '"]');
      if (li) li.scrollIntoView({ block: 'nearest', behavior: REDUCED ? 'auto' : 'smooth' });
    }
    if (opt && opt.pan && map) {
      const p = byId(id);
      if (p && hasPin(p)) map.panTo([p.lat, p.lng], { animate: !REDUCED });
    }
  }

  // ───────────── 読み込み ─────────────
  function setStatus(msg, isError) {
    const s = $('#status');
    s.textContent = msg || '';
    s.classList.toggle('is-error', !!isError);
  }

  async function load() {
    if (S.loading) return;
    S.loading = true;
    const btn = $('#refresh-btn');
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    if (!S.loadedOnce) setStatus('切符を読み込んでいます');
    let relock = false;
    try {
      const r = await api('list');
      S.places = r.places.map(normPlace);
      setRatings(r.ratings);
      S.loadedOnce = true;
      S.loadedAt = Date.now();
      setStatus('');
    } catch (e) {
      if (e.code === 'bad_passcode') {
        relock = true; // 入力画面に戻したので、ここでは何も出さない
      } else if (e.code === 'no_passcode') {
        setStatus(e.message, true);
      } else if (e.code === 'not_configured') {
        setStatus('まだ切符を読み込めません。設定が終わると、ここに切符が並びます');
        console.warn('GAS_URL が空です。README の手順で GAS をデプロイし、config.js の GAS_URL に Web アプリの URL（…/exec）を書いてください。');
      } else {
        setStatus((S.loadedOnce ? '最新にできませんでした。' : '読み込めませんでした。') + '通信を確認して「最新にする」を押してください。', true);
      }
    } finally {
      S.loading = false;
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      if (!relock) unlockUI();
      renderAll();
      if (S.detail) S.detail.renderVotes();
    }
  }

  // ───────────── 通知 ─────────────
  let toastTimer = 0;
  function toast(msg, action, ms) {
    const t = $('#toast');
    $('#toast-text').textContent = msg;
    const btn = $('#toast-act');
    btn.hidden = !action;
    btn.onclick = action ? () => { hideToast(); action.fn(); } : null;
    if (action) btn.textContent = action.label;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, ms || (action ? 7000 : 3500));
  }
  function hideToast() { clearTimeout(toastTimer); $('#toast').hidden = true; }

  function errorText(e, doing) {
    if (e && e.code === 'not_configured') return 'まだ切符を読み込めません。設定が終わるまで、' + doing + 'はできません。';
    if (e && e.code === 'network') return doing + 'できませんでした。通信を確認して、もう一度押してください。入力した内容は残っています。';
    if (e && e.message && e.message !== e.code) return e.message;
    return doing + 'できませんでした。少し待ってから、もう一度押してください。入力した内容は残っています。';
  }

  // ───────────── 名前 ─────────────
  function renderWho() {
    $('#who-name').textContent = S.me || '名前を選ぶ';
    $('#mint-stamp').textContent = S.me || '';
    document.dispatchEvent(new CustomEvent('trip:me'));
  }

  function openWho() {
    const list = $('#who-list');
    list.replaceChildren(...PEOPLE.map((n) => el('button', {
      type: 'button', class: 'who-opt',
      onclick: () => {
        S.me = n; store.set(STORE_KEY, n);
        $('#who-dialog').close();
        renderWho();
        if (S.detail) S.detail.renderVotes();
      }
    }, n, n === S.me ? el('small', null, 'いまの名前') : null)));
    $('#who-close').hidden = !S.me;
    if (!$('#who-dialog').open) $('#who-dialog').showModal();
  }

  // ───────────── 発券（券売機） ─────────────
  const mint = { dlg: $('#mint-dialog'), form: $('#mint-form'), busy: false, last: null };

  function buildCatRadios(container, name, current) {
    container.replaceChildren(...CATS.map((c) => el('label', { class: 'chip', 'data-cat': c },
      el('input', { type: 'radio', name, value: c, checked: c === current }),
      el('span', { class: 'chip-face' }, el('i', { class: 'sw', 'aria-hidden': 'true' }), c))));
  }

  function openMint(mode) {
    if (!S.me) { openWho(); return; }
    resetBulk();
    mint.form.reset();
    buildCatRadios($('#mint-cats'), 'mint-cat', '未分類');
    $('#mint-error').hidden = true;
    $('#minted').hidden = true;
    mint.form.hidden = false;
    $('#mint-submit').disabled = false;
    $('#mint-submit').textContent = '発券する';
    renderWho();
    setMode(mode === 'bulk' ? 'bulk' : 'one');
    if (!mint.dlg.open) mint.dlg.showModal();
    (mode === 'bulk' ? $('#bulk-text') : $('#mint-name')).focus();
  }

  async function submitMint(e) {
    e.preventDefault();
    if (mint.busy) return;
    const name = $('#mint-name').value.trim();
    const err = $('#mint-error');
    if (!name) {
      err.textContent = '場所名を入れてください。';
      err.hidden = false;
      $('#mint-name').focus();
      return;
    }
    const cat = (mint.form.querySelector('input[name="mint-cat"]:checked') || {}).value || '未分類';
    mint.busy = true;
    const btn = $('#mint-submit');
    btn.disabled = true;
    btn.textContent = '発券しています';
    err.hidden = true;
    try {
      const r = await api('create', { place: { name, category: cat, note: $('#mint-note').value.trim(), proposer: S.me } });
      const p = normPlace(r.place);
      S.places.push(p);
      S.loadedOnce = true;
      mint.last = p;
      renderAll();
      showMinted(p);
    } catch (ex) {
      err.textContent = errorText(ex, '発券');
      err.hidden = false;
      btn.disabled = false;
      btn.textContent = '発券する';
    } finally {
      mint.busy = false;
    }
  }

  function showMinted(p) {
    mint.form.hidden = true;
    $('#minted-msg').textContent = '発券しました';
    const old = $('#minted .minted-clip');
    if (old) old.remove();
    const face = buildTicket(p, false);
    if (!REDUCED) face.classList.add('rise');
    $('#minted').append(el('div', { class: 'minted-clip' }, face));
    $('#minted').hidden = false;
    $('#minted-view').focus();
  }

  function viewMinted() {
    const p = mint.last;
    mint.dlg.close();
    if (!p) return;
    if (S.filter !== '全部' && S.filter !== p.category) { S.filter = '全部'; }
    S.sort = 'new';
    S.needFit = false;
    renderAll();
    select(p.id, { scroll: true });
    $('#list-wrap').scrollTop = 0;
  }

  // ───────────── まとめて発券 ─────────────
  // LINEのトークを貼る → リンクを1件ずつ読む（GASの実行時間の制限に引っかからないよう、1件ずつ呼ぶ）
  // → 確認リスト → チェックの入ったものを一度に発券。確認リストは表で、切符にはしない（発券してから切符になる）
  const bulk = { step: 'paste', rows: [], run: null, busy: false, seq: 0 };
  const BULK_STEPS = ['paste', 'progress', 'review', 'done'];
  const STALE_SERVER = 'サーバーが、まだ「まとめて発券」に対応していません。Apps Script を新しいバージョンでデプロイし直してください。';
  const REASON_NET = '通信できませんでした。店名だけ入れて発券できます';
  const REASON_ANY = '読み取れませんでした。店名だけ入れて発券できます';

  function bulkStep(name) {
    bulk.step = name;
    BULK_STEPS.forEach((n) => { $('#bulk-' + n).hidden = n !== name; });
  }

  function setMode(mode) {
    const isBulk = mode === 'bulk';
    $('#mode-one').setAttribute('aria-pressed', String(!isBulk));
    $('#mode-bulk').setAttribute('aria-pressed', String(isBulk));
    $('#bulk').hidden = !isBulk;
    mint.form.hidden = isBulk;
    $('#minted').hidden = true;
    // 読んでいる途中で切り替えても、読み取りは続く（戻ると、確認リストができている）
  }

  function resetBulk() {
    if (bulk.run) bulk.run.aborted = true;
    bulk.rows = []; bulk.busy = false; bulk.run = null;
    $('#bulk-text').value = '';
    $('#bulk-error').hidden = true;
    $('#bulk-review-error').hidden = true;
    $('#bulk-rows').replaceChildren();
    $('#bulk-view').dataset.has = '';
    bulkStep('paste');
  }

  function bulkError(id, msg) {
    const e = $(id);
    e.textContent = msg || '';
    e.hidden = !msg;
  }

  // 読み取りの途中でシートを閉じたら、そこで止める（次のリンクは読まない）
  function abortBulk() {
    if (bulk.run) { bulk.run.aborted = true; bulk.busy = false; }
  }

  function bulkCancel() {
    if (bulk.run) bulk.run.aborted = true;
    bulk.busy = false;
    bulkStep('paste');
  }

  function setProgress(i, total) {
    $('#bulk-step').textContent = total + '件中' + (i + 1) + '件目を読んでいます';
    $('#bulk-bar-fill').style.width = Math.round((i / total) * 100) + '%';
  }

  async function bulkRead() {
    if (bulk.busy) return;
    bulkError('#bulk-error', '');
    const r = TripBulk.extractUrls($('#bulk-text').value);
    if (!r.total) { bulkError('#bulk-error', 'リンクが見つかりませんでした。LINEのトークを、リンクごと貼ってください。'); return; }
    if (r.tooMany) { bulkError('#bulk-error', r.total + '件見つかりました。' + TripBulk.MAX_BULK + '件ずつに分けて貼ってください。'); return; }

    const run = { aborted: false };
    bulk.run = run; bulk.busy = true;
    bulkStep('progress');
    const rows = [];
    try {
      for (let i = 0; i < r.items.length; i++) {
        if (run.aborted) return;
        setProgress(i, r.total);
        const it = r.items[i];
        let res = null, ex = null;
        try { res = await api('parseLink', { url: it.url, hints: it.hints }); } catch (e) { ex = e; }
        if (run.aborted) return;
        if (ex && ex.code === 'bad_passcode') return; // 鍵の画面に戻っている
        if (ex && ex.code === 'unknown_action') { // サーバー（GAS）が、まだこの機能のない版のまま
          bulkStep('paste');
          bulkError('#bulk-error', STALE_SERVER);
          return;
        }
        rows.push(makeRow(it, res, ex)); // 1件の失敗で、全体は止めない
      }
      if (run.aborted) return;
      markDuplicates(rows);
      bulk.rows = rows;
      bulk.busy = false; // 読み終わった。ここから先は、発券ボタンを押せる
      buildReview();
      bulkStep('review');
      const first = $('#bulk-rows input[type="text"]');
      if (first) first.focus({ preventScroll: true });
    } finally {
      if (bulk.run === run) { bulk.run = null; bulk.busy = false; }
    }
  }

  function makeRow(it, res, ex) {
    const ok = !!(res && res.ok);
    return {
      id: ++bulk.seq, url: it.url, kind: ok ? res.kind : 'other',
      name: ok ? String(res.name || '') : '', nameFrom: ok ? res.nameFrom : '',
      lat: ok && res.lat !== null ? res.lat : null, lng: ok && res.lng !== null ? res.lng : null,
      pinSource: ok ? res.pinSource : 'none',
      category: '飲食', checked: true,
      reason: ok ? String(res.reason || '') : (ex && ex.code === 'network' ? REASON_NET : REASON_ANY),
      dup: ''
    };
  }

  // すでにある切符、または上の行と同じものは「登録済み」にして、チェックをオフにする
  function dupOf(row, rows) {
    const ex = TripBulk.findExisting(S.places, row);
    if (ex) return '登録済み（No.' + pad(ex.id) + ' ' + ex.name + '）';
    const nk = TripBulk.normName(row.name);
    const idx = rows.indexOf(row);
    if (nk && rows.slice(0, idx).some((x) => TripBulk.normName(x.name) === nk)) return '上の行と同じ店名です';
    return '';
  }
  function markDuplicates(rows) {
    rows.forEach((row) => { row.dup = dupOf(row, rows); if (row.dup) row.checked = false; });
  }

  function rowNote(row) {
    if (row.dup) return { text: row.dup, strong: true };
    if (!row.name.trim()) return { text: row.reason || '店名を入れてください', strong: true };
    if (row.reason) return { text: row.reason, strong: false };
    if (row.nameFrom === 'text') return { text: '前後の行から拾った店名です。確認してください', strong: false };
    return null;
  }

  function buildReview() {
    const box = $('#bulk-rows');
    box.replaceChildren(...bulk.rows.map(buildRow));
    updateSum();
  }

  function buildRow(row) {
    const note = el('p', { class: 'bulk-note', id: 'bn' + row.id });
    function paintNote() {
      const n = rowNote(row);
      note.textContent = n ? n.text : '';
      note.hidden = !n;
      note.classList.toggle('is-strong', !!(n && n.strong));
    }
    const check = el('input', {
      type: 'checkbox', checked: row.checked, 'aria-label': '発券する', 'aria-describedby': 'bn' + row.id,
      onchange: () => { row.checked = check.checked; updateSum(); }
    });
    const nameIn = el('input', {
      type: 'text', class: 'bulk-name-in', maxlength: '80', autocomplete: 'off', value: row.name,
      placeholder: '店名を入れてください', 'aria-label': '店名', 'aria-describedby': 'bn' + row.id,
      // 自分で入れた店名には、「店名を入れてください」「前後の行から拾った」などの案内は要らない
      oninput: () => { row.name = nameIn.value; row.reason = ''; row.nameFrom = ''; row.dup = dupOf(row, bulk.rows); paintNote(); updateSum(); }
    });
    const sel = el('select', {
      class: 'bulk-cat', 'aria-label': 'カテゴリ',
      onchange: () => { row.category = sel.value; }
    }, CATS.map((c) => el('option', { value: c, selected: c === row.category }, c)));
    const hasPinNow = row.lat !== null;
    const link = safeHttp(row.url);
    paintNote();
    return el('div', { class: 'bulk-row', role: 'row' },
      el('label', { class: 'bulk-check', role: 'cell' }, check),
      el('div', { class: 'bulk-name', role: 'cell' }, nameIn, note),
      el('div', { role: 'cell', class: 'bulk-catcell' }, sel),
      el('span', { class: 'bulk-pin' + (hasPinNow ? '' : ' is-none'), role: 'cell' }, hasPinNow ? 'ピンあり' : 'ピンなし'),
      el('span', { class: 'bulk-linkcell', role: 'cell' },
        link ? el('a', { href: link, target: '_blank', rel: 'noopener', 'aria-label': '元のリンクを開く（' + (row.name || link) + '）' }, '元のリンク') : '─'));
  }

  function updateSum() {
    const total = bulk.rows.length;
    const on = bulk.rows.filter((r) => r.checked).length;
    const dup = bulk.rows.filter((r) => r.dup).length;
    const failed = bulk.rows.filter((r) => !r.dup && r.reason && /読み|通信/.test(r.reason)).length;
    const extra = [dup ? '登録済み・重複 ' + dup + '件' : '', failed ? '読めなかった ' + failed + '件' : ''].filter(Boolean).join('、');
    $('#bulk-sum').textContent = total + '件読みました。発券するのは ' + on + '件です' + (extra ? '（' + extra + '）' : '');
    const btn = $('#bulk-submit');
    btn.disabled = !on || bulk.busy;
    btn.textContent = on ? 'まとめて発券する（' + on + '枚）' : 'まとめて発券する';
  }

  async function bulkSubmit() {
    if (bulk.busy) return;
    const chosen = bulk.rows.filter((r) => r.checked);
    bulkError('#bulk-review-error', '');
    if (!chosen.length) return;
    const blank = chosen.find((r) => !r.name.trim());
    if (blank) {
      bulkError('#bulk-review-error', '店名が空の行があります。店名を入れるか、チェックを外してください。');
      const i = $('#bn' + blank.id).closest('.bulk-row').querySelector('input[type="text"]');
      if (i) i.focus();
      return;
    }
    bulk.busy = true;
    const btn = $('#bulk-submit');
    btn.disabled = true;
    btn.textContent = chosen.length + '枚を発券しています';
    try {
      const r = await api('createMany', { places: chosen.map((row) => ({
        name: row.name.trim(), category: row.category, proposer: S.me,
        mapUrl: row.kind === 'google' ? row.url : '', sourceUrl: row.url,
        lat: row.lat, lng: row.lng, pinSource: row.pinSource
      })) });
      const made = [];
      const left = [];
      chosen.forEach((row, i) => {
        const res = r.results[i];
        if (res && res.ok) made.push(normPlace(res.place));
        else { row.reason = (res && res.error) || REASON_ANY; row.checked = true; left.push(row); }
      });
      made.forEach((p) => S.places.push(p));
      if (made.length) { S.loadedOnce = true; mint.last = made[made.length - 1]; renderAll(); }
      const doneIds = new Set(chosen.filter((row) => !left.includes(row)).map((row) => row.id));
      bulk.rows = bulk.rows.filter((row) => !doneIds.has(row.id));
      if (left.length) {
        // 作れなかった行は、リストに残す（直して、もう一度発券できる）
        buildReview();
        bulkError('#bulk-review-error', made.length
          ? made.length + '枚発券しました。' + left.length + '枚は発券できませんでした。理由を見て、直してもう一度押してください。'
          : '発券できませんでした。理由を見て、直してもう一度押してください。');
      } else {
        showBundle(made);
      }
    } catch (ex) {
      bulkError('#bulk-review-error', ex && ex.code === 'unknown_action' ? STALE_SERVER : errorText(ex, '発券'));
    } finally {
      bulk.busy = false;
      if (bulk.step === 'review') updateSum();
    }
  }

  // 何枚でも、束がせり上がる演出は1回だけ
  function showBundle(made) {
    $('#bulk-done-msg').textContent = made.length + '枚発券しました';
    const old = $('#bulk-done .minted-clip');
    if (old) old.remove();
    const front = buildTicket(made[0], false);
    const backs = Math.min(2, made.length - 1);
    const bundle = el('div', { class: 'bundle' + (REDUCED ? '' : ' rise') },
      ...Array.from({ length: backs }, (_, i) => el('span', { class: 'tk-back b' + (backs - i), 'aria-hidden': 'true' })), front);
    $('#bulk-done').insertBefore(el('div', { class: 'minted-clip' }, bundle), $('#bulk-done .actions'));
    bulkStep('done');
    $('#bulk-view').focus();
  }

  // ───────────── 切符の詳細（最初は見るだけ。「編集する」で入力欄になる） ─────────────
  const detail = { dlg: $('#detail-dialog'), body: $('#detail-body'), keepState: false };
  const DRAFT_KEYS = ['name', 'category', 'proposer', 'note', 'mapUrl', 'lat', 'lng', 'pinSource', 'budget'];

  function pickFields(p) {
    const o = {};
    DRAFT_KEYS.forEach((k) => { o[k] = p[k]; });
    return o;
  }
  const isDirty = (d) => !!d && d.mode === 'edit' && DRAFT_KEYS.some((k) => d.draft[k] !== d.orig[k]);

  function showDetailError(msg) {
    const er = $('#detail-error');
    er.textContent = msg || '';
    er.hidden = !msg;
  }

  function openDetail(id, draftOverride, mode) {
    const p = byId(id);
    if (!p) return;
    S.detail = {
      id: p.id, mode: mode || 'view', orig: pickFields(p), draft: draftOverride || pickFields(p),
      busy: false, notice: '', renderVotes: () => {}, update: () => {}
    };
    showDetailError('');
    renderDetail();
    if (!detail.dlg.open) detail.dlg.showModal();
    detail.body.scrollTop = 0;
  }

  function renderDetail() {
    const D = S.detail;
    const p = byId(D.id);
    const editing = D.mode === 'edit';
    $('#detail-edit').textContent = editing ? '編集をやめる' : '編集する';
    $('#detail-foot').hidden = !editing;
    D.update = () => {};
    const kids = [];
    if (D.notice) {
      const n = el('p', { class: 'notice', role: 'status' }, D.notice);
      setTimeout(() => n.remove(), 3500);
      D.notice = '';
      kids.push(n);
    }
    kids.push(...(editing ? buildEdit(D, p) : buildView(D, p)));
    detail.body.replaceChildren(...kids);
    D.update();
  }

  function toggleEdit() {
    const D = S.detail;
    if (!D || D.busy) return;
    if (D.mode === 'edit' && isDirty(D) && !window.confirm('保存していない変更があります。捨てて表示に戻しますか？')) return;
    const p = byId(D.id);
    D.orig = pickFields(p);
    D.draft = pickFields(p);
    D.mode = D.mode === 'view' ? 'edit' : 'view';
    showDetailError('');
    renderDetail();
    detail.body.scrollTop = 0;
  }

  // 行きたい度：4人分。自分の行だけ押せる（見る・編集するのどちらでも）
  function votesBlock(D) {
    const box = el('div', { class: 'votes' });
    function renderVotes() {
      const focusN = document.activeElement && box.contains(document.activeElement) ? document.activeElement.dataset.n : null;
      const a = avgOf(D.id);
      box.replaceChildren(
        el('div', { class: 'vote-head print' },
          el('span', null, '行きたい度'),
          a === null ? el('span', null, '未評価') : el('span', null, '平均 ', el('span', { class: 'avg-num' }, a.toFixed(1)))),
        ...PEOPLE.map((person) => {
          const n = starsOf(D.id, person);
          const mine = person === S.me;
          const row = el('div', { class: 'vote-row print' + (mine ? ' mine' : ''), role: mine ? 'group' : 'img', 'aria-label': ratingLabel(person, D.id) },
            el('span', { class: 'vote-name' }, person));
          for (let i = 1; i <= 5; i++) {
            const hole = el('span', { class: 'hole-big ' + (i <= n ? 'on' : 'off'), 'aria-hidden': 'true' });
            if (mine) {
              row.append(el('button', {
                type: 'button', class: 'hole-btn', 'data-n': i, 'aria-label': person + ' ' + i + '/5にする',
                'aria-pressed': String(i === n),
                onclick: () => punch(i)
              }, hole));
            } else {
              row.append(el('span', { class: 'slotcell', 'aria-hidden': 'true' }, hole));
            }
          }
          row.append(el('span', { class: 'vote-count' }, n ? n + '/5' : ''));
          return row;
        }));
      if (focusN) { const b = box.querySelector('.hole-btn[data-n="' + focusN + '"]'); if (b) b.focus(); }
      if (!S.me) box.append(el('p', { class: 'hint' }, '右上で名前を選ぶと、自分の行にパンチできます。'));
    }
    D.renderVotes = renderVotes;
    renderVotes();
    return el('div', null, box, el('p', { class: 'hint' }, '自分の行の穴を押すとパンチできます。同じ穴をもう一度押すと外れます。'));
  }

  function mapsHref(url, name) {
    return safeHttp(url) || ('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(name));
  }

  // 見る
  function buildView(D, p) {
    const tk = el('div', { class: 'tk tk-big', 'data-cat': p.category },
      el('div', { class: 'tk-main' },
        el('div', { class: 'tk-top print' }, el('span', null, 'No.' + pad(p.id)), el('span', null, p.category)),
        el('p', { class: 'tk-name' }, p.name),
        p.note ? el('p', { class: 'tk-note' }, p.note) : null,
        hasPin(p) ? null : el('p', { class: 'tk-pin print' }, 'ピン未設定 ─ 地図リンク待ち'),
        stampEl(p.proposer)),
      el('span', { class: 'tk-perf', 'aria-hidden': 'true' }),
      el('div', { class: 'tk-sub-edit' },
        votesBlock(D),
        p.budget ? el('p', { class: 'print fare-line' }, '運賃 ' + FARE_MARK[p.budget] + ' ' + p.budget) : null,
        el('p', { class: 'print meta-date' }, '発券 ' + (fmtDate(p.createdAt) || '─'))));

    const mapSection = el('section', { class: 'section' },
      el('h3', null, '地図'),
      el('p', { class: 'pin-status' }, hasPin(p)
        ? 'ピンあり（' + PIN_LABEL[p.pinSource] + '）'
        : 'ピン未設定。「編集する」で、リンクを貼るか地図をタップしてピンを置けます。'),
      el('div', { class: 'pin-actions' },
        el('a', { class: 'btn btn-sub', href: mapsHref(p.mapUrl, p.name), target: '_blank', rel: 'noopener' }, 'Googleマップで開く'),
        // まとめて発券で拾った、元のリンク（食べログなど）。Googleマップのリンクと同じなら、重ねて出さない
        safeHttp(p.sourceUrl) && p.sourceUrl !== p.mapUrl
          ? el('a', { class: 'btn btn-sub', href: safeHttp(p.sourceUrl), target: '_blank', rel: 'noopener' }, '元のリンクを開く') : null));

    const danger = el('div', { class: 'danger-zone' },
      el('button', { type: 'button', class: 'btn btn-sub', onclick: (e) => deleteDetail(e.currentTarget) }, '削除する'));
    return [tk, mapSection, danger];
  }

  // 編集する
  function buildEdit(D, p) {
    const d = D.draft;
    const idp = 'd' + D.id + '-';

    const stamp = stampEl(d.proposer);
    const nameInput = el('input', {
      type: 'text', id: idp + 'name', class: 'tk-name-input', value: d.name, maxlength: '80', autocomplete: 'off', 'aria-label': '場所名',
      oninput: (e) => { d.name = e.target.value; update(); }
    });
    const catWrap = el('div', { class: 'cat-pick' });
    buildCatRadios(catWrap, idp + 'cat', d.category);
    catWrap.addEventListener('change', (e) => { d.category = e.target.value; tk.dataset.cat = d.category; update(); });
    const noteArea = el('textarea', {
      id: idp + 'note', rows: '2', maxlength: '400',
      oninput: (e) => { d.note = e.target.value; update(); }
    });
    noteArea.value = d.note;

    const main = el('div', { class: 'tk-main' },
      el('div', { class: 'tk-top print' }, 'No.' + pad(D.id)),
      nameInput,
      el('fieldset', { class: 'field' }, el('legend', { class: 'sr-only' }, 'カテゴリ'), catWrap),
      el('div', { class: 'field' }, el('label', { for: idp + 'note' }, 'ひとこと'), noteArea),
      stamp);

    const fares = el('div', { class: 'fares' });
    [['', '─', 'なし'], ['安い', '¥', '安い'], ['普通', '¥¥', '普通'], ['高い', '¥¥¥', '高い']].forEach(([v, mark, word]) => {
      fares.append(el('label', { class: 'fare' },
        el('input', { type: 'radio', name: idp + 'fare', value: v, checked: d.budget === v }),
        el('span', { class: 'fare-face' }, el('span', { class: 'fare-mark' }, mark), el('span', { class: 'fare-word' }, word))));
    });
    fares.addEventListener('change', (e) => { d.budget = e.target.value; update(); });

    const propSel = el('select', { id: idp + 'prop', onchange: (e) => { d.proposer = e.target.value; stamp.textContent = d.proposer; update(); } },
      PROPOSERS.map((n) => el('option', { value: n, selected: n === d.proposer }, n)));

    const sub = el('div', { class: 'tk-sub-edit' },
      votesBlock(D),
      el('fieldset', { class: 'field' }, el('legend', null, '予算感（運賃）'), fares),
      el('div', { class: 'proposer-field' },
        el('label', { for: idp + 'prop' }, '提案者'), propSel,
        el('span', { class: 'print meta-date' }, '発券 ' + (fmtDate(p.createdAt) || '─'))));

    const tk = el('div', { class: 'tk tk-edit', 'data-cat': d.category }, main, el('span', { class: 'tk-perf', 'aria-hidden': 'true' }), sub);

    // 地図（リンク・場所名・地図タップ）
    const linkInput = el('input', {
      type: 'url', id: idp + 'link', inputmode: 'url', placeholder: 'https://maps.app.goo.gl/…', value: d.mapUrl, autocomplete: 'off',
      oninput: (e) => { d.mapUrl = e.target.value.trim(); update(); }
    });
    const pinBtn = el('button', { type: 'button', class: 'btn btn-sub', onclick: (e) => resolveLinkPin(e.currentTarget) }, 'ピンを置く');
    const status = el('p', { class: 'pin-status', role: 'status' });
    const geoBtn = el('button', { type: 'button', class: 'btn btn-sub', onclick: (e) => geocodePin(e.currentTarget) }, '場所名から探す');
    const tapBtn = el('button', { type: 'button', class: 'btn btn-sub', onclick: () => enterPlacing('地図をタップしてピンを置いてください') }, '地図をタップして置く');

    const mapSection = el('section', { class: 'section' },
      el('h3', null, '地図'),
      el('label', { for: idp + 'link', class: 'sr-only' }, 'Googleマップのリンク'),
      el('div', { class: 'link-row' }, linkInput, pinBtn),
      status,
      el('div', { class: 'pin-actions' }, tapBtn, geoBtn));

    function update() {
      const hasP = d.lat !== null && d.lat !== undefined;
      const changedPin = d.lat !== D.orig.lat || d.lng !== D.orig.lng;
      status.textContent = hasP
        ? 'ピンあり（' + PIN_LABEL[d.pinSource] + '）' + (changedPin ? '。「保存する」で地図に反映されます。' : '')
        : 'ピン未設定。リンクを貼るか、地図をタップしてピンを置いてください。';
      $('#detail-save').disabled = D.busy || !isDirty(D);
      geoBtn.disabled = !d.name.trim();
    }
    D.update = update;
    return [tk, mapSection];
  }

  // パンチは押した瞬間に画面へ反映し、保存は後ろで行う。
  // 保存の返事を待たずに続けて押せる。送信中に押し直したら、最後の値だけを送る（途中の値は送らない）。
  const rateQ = new Map(); // placeId -> { want, saved, sending }
  function setMine(id, stars) {
    const now = Object.assign({}, S.ratings.get(id) || {});
    if (stars) now[S.me] = stars; else delete now[S.me];
    S.ratings.set(id, now);
  }
  function afterRate(id) {
    const D = S.detail;
    if (D && D.id === id && D.renderVotes) D.renderVotes();
    renderList();
  }
  function punch(n) {
    const D = S.detail;
    if (!D || !S.me) return;
    const id = D.id;
    const cur = starsOf(id, S.me);
    const next = cur === n ? 0 : n;
    let q = rateQ.get(id);
    if (!q) { q = { saved: cur, sending: false, me: S.me }; rateQ.set(id, q); }
    q.want = next;
    setMine(id, next);
    showDetailError('');
    afterRate(id);
    if (!q.sending) flushRate(id);
  }
  async function flushRate(id) {
    const q = rateQ.get(id);
    q.sending = true;
    while (q.want !== q.saved) {
      const v = q.want;
      try {
        await api('rate', { placeId: id, person: q.me, stars: v });
        q.saved = v;
      } catch (e) {
        // 失敗：最後に保存できた値へ戻す
        q.want = q.saved;
        if (S.me === q.me) setMine(id, q.saved);
        afterRate(id);
        if (e.code !== 'bad_passcode') {
          const msg = errorText(e, 'パンチ').replace('入力した内容は残っています。', '');
          if (S.detail && S.detail.id === id) showDetailError(msg); else toast(msg);
        }
        break;
      }
    }
    rateQ.delete(id);
  }
  // 読み込み直したときに、まだ保存中のパンチを上書きで消さない
  function keepPendingRates() {
    rateQ.forEach((q, id) => { if (S.me === q.me) setMine(id, q.want); });
  }

  // ピン：リンク・場所名・地図タップ
  async function resolveLinkPin(btn) {
    const D = S.detail;
    const d = D.draft;
    showDetailError('');
    if (!safeHttp(d.mapUrl)) {
      showDetailError('Googleマップのリンクを貼ってから「ピンを置く」を押してください。');
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = 'ピンを探しています'; }
    try {
      const r = await api('resolveLink', { url: d.mapUrl });
      d.lat = r.lat; d.lng = r.lng; d.pinSource = r.pinSource === 'geocode' ? 'geocode' : 'link';
      D.update();
    } catch (e) {
      if (e.code === 'no_coords' || e.code === 'bad_url') {
        enterPlacing(e.code === 'bad_url'
          ? 'Googleマップのリンクではないようです。地図をタップしてピンを置いてください。'
          : 'リンクから場所を読み取れませんでした。地図をタップしてピンを置いてください。');
      } else {
        showDetailError(errorText(e, 'ピンを置く'));
      }
    } finally {
      if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = 'ピンを置く'; }
    }
  }

  async function geocodePin(btn) {
    const D = S.detail;
    const d = D.draft;
    showDetailError('');
    if (btn) { btn.disabled = true; btn.textContent = '探しています'; }
    try {
      const r = await api('geocode', { query: d.name });
      d.lat = r.lat; d.lng = r.lng; d.pinSource = 'geocode';
      D.update();
    } catch (e) {
      showDetailError(e.code === 'no_coords'
        ? '「' + d.name + '」の場所が見つかりませんでした。リンクを貼るか、地図をタップしてピンを置いてください。'
        : errorText(e, '場所を探'));
    } finally {
      if (btn && btn.isConnected) { btn.disabled = !d.name.trim(); btn.textContent = '場所名から探す'; }
    }
  }

  function enterPlacing(msg) {
    const D = S.detail;
    if (!D || !hasMap) {
      showDetailError('地図を読み込めていません。ページを開き直してください。');
      return;
    }
    S.placing = { id: D.id, draft: D.draft };
    detail.keepState = true;
    detail.dlg.close();
    detail.keepState = false;
    S.detail = null;
    $('#place-banner-text').textContent = msg;
    $('#place-banner').hidden = false;
    S.fsBeforePlacing = isFull();
    setFull(true); // ピンを置くあいだは、地図を全画面に（狭い地図では置きにくいため）
    $('.map-wrap').classList.add('placing');
    const p = byId(S.placing.id);
    if (p && hasPin(p)) map.setView([p.lat, p.lng], Math.max(map.getZoom(), 9), { animate: false });
  }

  function leavePlacing() {
    const pl = S.placing;
    S.placing = null;
    $('#place-banner').hidden = true;
    $('.map-wrap').classList.remove('placing');
    if (pl) setFull(!!S.fsBeforePlacing);
    return pl;
  }

  function onMapClick(e) {
    if (!S.placing) return;
    const pl = leavePlacing();
    pl.draft.lat = Math.round(e.latlng.lat * 1e6) / 1e6;
    pl.draft.lng = Math.round(e.latlng.lng * 1e6) / 1e6;
    pl.draft.pinSource = 'tap';
    openDetail(pl.id, pl.draft, 'edit');
  }

  function placeAtCenter() {
    if (!S.placing) return;
    onMapClick({ latlng: map.getCenter() });
  }

  function cancelPlacing() {
    const pl = leavePlacing();
    if (pl) openDetail(pl.id, pl.draft, 'edit');
  }

  // 保存・削除
  async function saveDetail() {
    const D = S.detail;
    if (!D || D.busy || D.mode !== 'edit') return;
    const d = D.draft;
    if (!d.name.trim()) {
      showDetailError('場所名を入れてください。');
      return;
    }
    const changes = {};
    DRAFT_KEYS.forEach((k) => { if (d[k] !== D.orig[k]) changes[k] = k === 'name' ? d[k].trim() : d[k]; });
    if ('lat' in changes || 'lng' in changes || 'pinSource' in changes) {
      changes.lat = d.lat; changes.lng = d.lng; changes.pinSource = d.pinSource;
    }
    D.busy = true;
    showDetailError('');
    const btn = $('#detail-save');
    btn.disabled = true;
    btn.textContent = '保存しています';
    try {
      const r = await api('update', { id: D.id, changes });
      const np = normPlace(r.place);
      const i = S.places.findIndex((x) => x.id === np.id);
      if (i >= 0) S.places[i] = np; else S.places.push(np);
      D.orig = pickFields(np);
      D.draft = pickFields(np);
      D.mode = 'view';
      D.notice = '保存しました';
      D.busy = false;
      renderAll();
      renderDetail();
      detail.body.scrollTop = 0;
    } catch (e) {
      showDetailError(errorText(e, '保存'));
    } finally {
      D.busy = false;
      btn.textContent = '保存する';
      if (S.detail === D) D.update();
    }
  }

  async function deleteDetail(btn) {
    const D = S.detail;
    if (!D || D.busy) return;
    D.busy = true;
    btn.disabled = true;
    btn.textContent = '削除しています';
    showDetailError('');
    const id = D.id;
    const name = byId(id) ? byId(id).name : '';
    try {
      await api('delete', { id });
      S.places = S.places.filter((x) => x.id !== id);
      S.ratings.delete(id);
      if (S.selected === id) S.selected = null;
      closeDetail(true);
      renderAll();
      toast('「' + name + '」を削除しました', {
        label: '取り消す',
        fn: async () => {
          try {
            await api('update', { id, changes: { deleted: false } });
            await load();
            toast('削除を取り消しました');
          } catch (e) {
            toast(errorText(e, '取り消し').replace('入力した内容は残っています。', ''));
          }
        }
      });
    } catch (e) {
      showDetailError(errorText(e, '削除').replace('入力した内容は残っています。', ''));
      btn.disabled = false;
      btn.textContent = '削除する';
    } finally {
      D.busy = false;
    }
  }

  function closeDetail(force) {
    if (!force && isDirty(S.detail) && !window.confirm('保存していない変更があります。捨てて閉じますか？')) return;
    detail.dlg.close();
  }

  // ───────────── スマホ幅：一覧をスクロールすると地図が縮む（25% → 16%。タブの行が増えたぶん、前より詰めた） ─────────────
  // 地図の全画面：画面いっぱいに広げる（iPhone の Safari は要素の全画面表示に対応しないので、CSSで広げる）
  const isFull = () => $('#app').classList.contains('map-full');
  function setFull(on) {
    const app = $('#app');
    if (on === isFull()) return;
    app.classList.toggle('map-full', on);
    const b = $('#fs-btn');
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', on ? '地図の全画面をやめる' : '地図を全画面にする');
    if (map) {
      const c = map.getCenter(), z = map.getZoom();
      map.invalidateSize({ animate: false });
      map.setView(c, z, { animate: false }); // 広げても、見ていた場所を中心のまま
    }
  }

  function setupMapShrink() {
    const mq = window.matchMedia('(max-width: 899px)');
    const app = $('#app');
    const lw = $('#list-wrap');
    let queued = false;
    function apply() {
      queued = false;
      if (!mq.matches) {
        app.style.removeProperty('--map-h');
        app.style.removeProperty('--map-slack');
        if (map) map.invalidateSize({ animate: false });
        return;
      }
      const H = window.innerHeight;
      const max = H * 0.25, min = H * 0.16;
      const p = Math.min(1, lw.scrollTop / 120);
      app.style.setProperty('--map-h', (max - (max - min) * p).toFixed(1) + 'px');
      app.style.setProperty('--map-slack', (max - min).toFixed(1) + 'px'); // 縮んだぶん一覧が伸びても、下端で揺れないための余白
      if (map) map.invalidateSize({ animate: false });
    }
    lw.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(apply); } }, { passive: true });
    window.addEventListener('resize', apply);
    mq.addEventListener('change', apply);
    apply();
  }

  // ───────────── 合言葉 ─────────────
  // 合言葉はコードに書かない。最初に入力してもらい、正しければこの端末に保存する。
  const gate = { form: $('#pass-form'), busy: false };
  const PASS_WRONG = '合言葉が違います。グループLINEで確認してもう一度入力してください';

  function openPass(msg) {
    const d = $('#pass-dialog');
    $('#pass-input').value = '';
    $('#pass-input').type = 'password';
    $('#pass-show').checked = false;
    const er = $('#pass-error');
    er.textContent = msg || '';
    er.hidden = !msg;
    $('#pass-submit').disabled = false;
    $('#pass-submit').textContent = '入る';
    gate.busy = false;
    if (!d.open) d.showModal();
    $('#pass-input').focus();
  }

  // 合言葉を確かめるまでは、メインの画面（タイトル・地図・切符・タブ）を一切出さない。
  // 地図もここで初めて作る（合言葉がない人の端末では、地図のデータすら読み込まない）。
  const APP_TITLE = '2027年3月 広島・瀬戸内 行きたい場所';
  function unlockUI() {
    document.body.classList.remove('locked');
    document.title = APP_TITLE;
    $('#lock-msg').textContent = '';
    initMap();
    if (map) map.invalidateSize({ animate: false });
  }
  function lockUI(msg) {
    document.body.classList.add('locked');
    document.title = '旅の予定';
    $('#lock-msg').textContent = msg || '';
    document.querySelectorAll('dialog[open]').forEach((d) => { if (d.id !== 'pass-dialog') d.close(); });
    hideToast();
    // 画面に残っているデータも消す（別の人に端末を渡しても見えない）
    if (S.placing) leavePlacing();
    setFull(false);
    resetBulk(); // 貼ったトークや読み取った内容も消す
    S.places = []; S.ratings = new Map(); S.selected = null; S.loadedOnce = false;
    document.dispatchEvent(new CustomEvent('trip:lock'));
  }

  // サーバーに「違う」と言われた：保存した値を消して入力画面に戻す
  function badPasscode() {
    S.pass = '';
    store.remove(PASS_KEY);
    lockUI('');
    openPass(PASS_WRONG);
  }

  async function submitPass(e) {
    e.preventDefault();
    if (gate.busy) return;
    const v = $('#pass-input').value.trim();
    const er = $('#pass-error');
    if (!v) { er.textContent = '合言葉を入れてください'; er.hidden = false; $('#pass-input').focus(); return; }
    gate.busy = true;
    const btn = $('#pass-submit');
    btn.disabled = true;
    btn.textContent = '確かめています';
    er.hidden = true;
    S.pass = v;
    try {
      const r = await api('list');   // 一覧を取れれば、合言葉が正しい
      store.set(PASS_KEY, v);
      $('#pass-dialog').close();
      unlockUI();
      applyList(r);
      renderAll();
      if (!S.me) openWho();
    } catch (ex) {
      if (ex.code === 'bad_passcode') return; // badPasscode() が入力画面を出し直す
      S.pass = '';
      er.textContent = ex.code === 'network' || ex.code === 'bad_response'
        ? '通信できませんでした。通信を確認して、もう一度「入る」を押してください'
        : (ex.message && ex.message !== ex.code ? ex.message : '確かめられませんでした。少し待ってから、もう一度押してください');
      er.hidden = false;
      btn.disabled = false;
      btn.textContent = '入る';
      gate.busy = false;
    }
  }

  // ───────────── 画面の切り替え（行きたい場所／準備／お金） ─────────────
  const TAB_IDS = ['places', 'prep', 'money'];
  const tabs = {}; // 'prep' / 'money' が prep.js / money.js から { show, load } を登録する

  function setTab(name, focusTab) {
    if (!TAB_IDS.includes(name)) return;
    S.tab = name;
    document.body.dataset.tab = name;
    $('#app').dataset.tab = name;
    TAB_IDS.forEach((id) => {
      const t = $('#tab-' + id);
      t.setAttribute('aria-selected', String(id === name));
      t.tabIndex = id === name ? 0 : -1;
    });
    $('#panel-places').hidden = name !== 'places';
    $('#panel-prep').hidden = name !== 'prep';
    $('#panel-money').hidden = name !== 'money';
    if (focusTab) $('#tab-' + name).focus();
    if (name === 'places') {
      if (map) requestAnimationFrame(() => map.invalidateSize({ animate: false }));
    } else if (tabs[name]) {
      tabs[name].show();
    }
  }

  // 「最新にする」と、画面に戻ってきたときの読み直し：いま開いている画面だけ
  function refresh() {
    if (S.tab === 'places') return load();
    return tabs[S.tab] ? tabs[S.tab].load() : null;
  }

  function setupTabs() {
    TAB_IDS.forEach((id, i) => {
      const t = $('#tab-' + id);
      t.addEventListener('click', () => setTab(id));
      t.addEventListener('keydown', (e) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (d) { e.preventDefault(); setTab(TAB_IDS[(i + d + TAB_IDS.length) % TAB_IDS.length], true); }
      });
    });
  }

  // ───────────── 準備・お金の画面で使う共通部品 ─────────────
  // 下から出てくるシート（切符の詳細と同じ見た目）
  function makeSheet(id) {
    const title = el('h2', { id: id + '-title' });
    const closeBtn = el('button', { type: 'button', class: 'btn btn-sub' }, '閉じる');
    const error = el('p', { class: 'form-error', role: 'alert', hidden: true });
    const body = el('div', { class: 'sheet-body' });
    const foot = el('div', { class: 'sheet-foot' });
    const dlg = el('dialog', { class: 'sheet', id, 'aria-labelledby': id + '-title' },
      el('div', { class: 'sheet-head' }, title, closeBtn), error, body, foot);
    closeBtn.addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    document.body.append(dlg);
    return {
      dlg, title, body, foot,
      showError(msg) { error.textContent = msg || ''; error.hidden = !msg; },
      open() { if (!dlg.open) dlg.showModal(); body.scrollTop = 0; }
    };
  }

  const yen = (n) => '¥' + Number(n).toLocaleString('ja-JP');
  const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
  const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  // '2027-01-08' または '2027-01-08 10:00' → 日付・時刻（時刻はないことがある）
  function parseDue(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/.exec(String(s || ''));
    if (!m) return null;
    const date = new Date(+m[1], +m[2] - 1, +m[3]);
    return { date, time: m[4] !== undefined ? m[4] + ':' + m[5] : '', y: +m[1], mo: +m[2], d: +m[3] };
  }
  function fmtDay(date) { return date.getFullYear() + '/' + (date.getMonth() + 1) + '/' + date.getDate() + '(' + WEEK[date.getDay()] + ')'; }
  function fmtStamp(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const z = (n) => String(n).padStart(2, '0');
    return z(d.getMonth() + 1) + '.' + z(d.getDate()) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes());
  }

  // ───────────── 初期化 ─────────────
  function applyList(r) {
    S.places = r.places.map(normPlace);
    setRatings(r.ratings);
    S.loadedOnce = true;
    S.loadedAt = Date.now();
    setStatus('');
  }

  function boot() {
    if (!S.me) openWho();
    load();
  }

  function init() {
    S.me = PEOPLE.includes(store.get(STORE_KEY)) ? store.get(STORE_KEY) : null;
    S.pass = store.get(PASS_KEY) || '';
    renderWho();
    setupTabs();

    gate.form.addEventListener('submit', submitPass);
    $('#pass-show').addEventListener('change', (e) => { $('#pass-input').type = e.target.checked ? 'text' : 'password'; });
    $('#pass-dialog').addEventListener('cancel', (e) => e.preventDefault());

    $('#who-btn').addEventListener('click', openWho);
    $('#who-close').addEventListener('click', () => $('#who-dialog').close());
    $('#who-dialog').addEventListener('cancel', (e) => { if (!S.me) e.preventDefault(); });

    $('#mint-btn').addEventListener('click', () => openMint());
    $('#mint-close').addEventListener('click', () => { abortBulk(); mint.dlg.close(); });
    mint.form.addEventListener('submit', submitMint);
    $('#minted-view').addEventListener('click', viewMinted);
    $('#minted-again').addEventListener('click', () => openMint());
    $('#mode-one').addEventListener('click', () => setMode('one'));
    $('#mode-bulk').addEventListener('click', () => { setMode('bulk'); if (bulk.step === 'paste') $('#bulk-text').focus(); });
    $('#bulk-read').addEventListener('click', bulkRead);
    $('#bulk-cancel').addEventListener('click', () => { bulkCancel(); $('#bulk-text').focus(); });
    $('#bulk-back').addEventListener('click', () => { bulkError('#bulk-review-error', ''); bulkStep('paste'); $('#bulk-text').focus(); });
    $('#bulk-submit').addEventListener('click', bulkSubmit);
    $('#bulk-view').addEventListener('click', viewMinted);
    $('#bulk-again').addEventListener('click', () => openMint('bulk'));
    mint.dlg.addEventListener('close', abortBulk);
    mint.dlg.addEventListener('click', (e) => { if (e.target === mint.dlg) { abortBulk(); mint.dlg.close(); } });

    $('#detail-close').addEventListener('click', () => closeDetail(false));
    $('#detail-save').addEventListener('click', saveDetail);
    $('#detail-edit').addEventListener('click', toggleEdit);
    detail.dlg.addEventListener('click', (e) => { if (e.target === detail.dlg) closeDetail(false); });
    detail.dlg.addEventListener('cancel', (e) => {
      if (isDirty(S.detail) && !window.confirm('保存していない変更があります。捨てて閉じますか？')) e.preventDefault();
    });
    detail.dlg.addEventListener('close', () => {
      if (detail.keepState) return;
      const id = S.detail && S.detail.id;
      S.detail = null;
      if (id && !S.placing) {
        const b = $('#tickets li[data-id="' + id + '"] .ticket');
        if (b) b.focus({ preventScroll: true });
      }
    });

    $('#fs-btn').addEventListener('click', () => setFull(!isFull()));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isFull() && !S.placing && !document.querySelector('dialog[open]')) setFull(false);
    });
    $('#place-cancel').addEventListener('click', cancelPlacing);
    $('#place-center').addEventListener('click', placeAtCenter);
    $('#refresh-btn').addEventListener('click', refresh);
    document.querySelectorAll('.seg').forEach((b) => b.addEventListener('click', () => { S.sort = b.dataset.sort; renderList(); }));

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && S.pass && Date.now() - S.loadedAt > 3000) refresh();
    });

    document.body.dataset.tab = 'places';
    renderAll();
    setupMapShrink();
    if (!API_URL) { unlockUI(); load(); return; }  // 未設定：その旨を出すだけ
    if (!S.pass) { openPass(''); return; }         // 合言葉が先。名前（あなたは誰？）はそのあと
    $('#lock-msg').textContent = '確認しています';
    boot();
  }

  // 準備・お金の画面（prep.js / money.js）が使う
  window.TRIP = {
    $, el, PEOPLE, PROPOSERS, S, api, toast, errorText, store, makeSheet, openWho, tabs, setTab,
    yen, ymd, parseDue, fmtDay, fmtStamp, pad, safeHttp, hasApi: !!API_URL
  };

  init();
})();
