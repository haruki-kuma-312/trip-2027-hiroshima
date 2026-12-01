/**
 * 2027年3月旅行計画：行きたい場所の共有 API（Google Apps Script）
 *
 * スプレッドシートに紐づいたスクリプトとして貼り付け、
 * 「デプロイ > 新しいデプロイ > ウェブアプリ（実行：自分／アクセス：全員）」で公開する。
 * 最初に seed() を1回だけ実行すると、シートの作成と初期データの投入ができる。
 */

var SHEET_PLACES = 'places';
var SHEET_RATINGS = 'ratings';

var PLACE_COLS = ['id', 'name', 'category', 'proposer', 'mapUrl', 'lat', 'lng',
  'pinSource', 'budget', 'note', 'createdAt', 'updatedAt', 'deleted'];
var RATING_COLS = ['placeId', 'person', 'stars'];

// 数式として解釈されないよう、文字の列は書式を「書式なしテキスト」にする
var TEXT_COLS = ['name', 'category', 'proposer', 'mapUrl', 'pinSource', 'budget', 'note', 'createdAt', 'updatedAt'];

var PEOPLE = ['ゆーじ', 'ばやし', 'いわき', 'てつ'];
var PROPOSERS = PEOPLE.concat(['全員']);
var CATEGORIES = ['飲食', '観光', '神社・寺', 'アート', '絶景・橋', '泊まる', '未分類'];
var BUDGETS = ['安い', '普通', '高い'];
var PIN_SOURCES = ['link', 'geocode', 'tap', 'none'];

var LIMITS = { name: 80, note: 400, mapUrl: 1000 };
var GOOGLE_HOSTS = /(^|\.)(google\.com|google\.co\.jp|goo\.gl|g\.co|maps\.app\.goo\.gl)$/i;

// ───────────────────────── エントリポイント ─────────────────────────

function doPost(e) {
  var out;
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    out = route_(body);
  } catch (err) {
    out = fail_('bad_request', '読み取れない要求です');
  }
  return json_(out);
}

// ブラウザでURLを開いたときの動作確認用（一覧を返す）
function doGet() {
  try {
    return json_(route_({ action: 'list' }));
  } catch (err) {
    return json_(fail_('server_error', String(err)));
  }
}

function route_(body) {
  var action = String(body.action || '');
  switch (action) {
    case 'list': return listAll_();
    case 'resolveLink': return resolveLink_(body.url);
    case 'geocode': return geocodeAction_(body.query);
    case 'create':
    case 'update':
    case 'delete':
    case 'rate':
      return withLock_(function () {
        if (action === 'create') return createPlace_(body.place || {});
        if (action === 'update') return updatePlace_(body.id, body.changes || {});
        if (action === 'delete') return updatePlace_(body.id, { deleted: true });
        return rate_(body.placeId, body.person, body.stars);
      });
    default:
      return fail_('unknown_action', '知らない操作です');
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function fail_(error, message) {
  return { ok: false, error: error, message: message || error };
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return fail_('busy', '混み合っています。少し待ってからもう一度お試しください');
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

// ───────────────────────── シート入出力 ─────────────────────────

function sheet_(name, cols) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  var head = sh.getRange(1, 1, 1, cols.length).getValues()[0];
  if (head.join('|') !== cols.join('|')) {
    sh.getRange(1, 1, 1, cols.length).setValues([cols]);
    sh.setFrozenRows(1);
    if (name === SHEET_PLACES) {
      TEXT_COLS.forEach(function (c) {
        var i = cols.indexOf(c) + 1;
        sh.getRange(2, i, sh.getMaxRows() - 1, 1).setNumberFormat('@');
      });
    }
    if (name === SHEET_RATINGS) {
      sh.getRange(2, 2, sh.getMaxRows() - 1, 1).setNumberFormat('@');
    }
  }
  return sh;
}

function readPlaces_() {
  var sh = sheet_(SHEET_PLACES, PLACE_COLS);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var rows = sh.getRange(2, 1, last - 1, PLACE_COLS.length).getValues();
  return rows.map(function (r, i) {
    var o = { _row: i + 2 };
    PLACE_COLS.forEach(function (c, k) { o[c] = r[k]; });
    return o;
  }).filter(function (o) { return o.id !== '' && o.id !== null; });
}

function publicPlace_(o) {
  return {
    id: Number(o.id),
    name: String(o.name),
    category: String(o.category || '未分類'),
    proposer: String(o.proposer || '全員'),
    mapUrl: String(o.mapUrl || ''),
    lat: toNum_(o.lat),
    lng: toNum_(o.lng),
    pinSource: String(o.pinSource || 'none'),
    budget: String(o.budget || ''),
    note: String(o.note || ''),
    createdAt: String(o.createdAt || ''),
    updatedAt: String(o.updatedAt || ''),
    deleted: isTrue_(o.deleted)
  };
}

function toNum_(v) {
  if (v === '' || v === null || v === undefined) return null;
  var n = Number(v);
  return isFinite(n) ? n : null;
}

function isTrue_(v) {
  return v === true || String(v).toLowerCase() === 'true';
}

function writePlaceRow_(o) {
  var sh = sheet_(SHEET_PLACES, PLACE_COLS);
  var row = PLACE_COLS.map(function (c) {
    var v = o[c];
    return v === null || v === undefined ? '' : v;
  });
  sh.getRange(o._row, 1, 1, PLACE_COLS.length).setValues([row]);
}

// ───────────────────────── 一覧 ─────────────────────────

function listAll_() {
  var places = readPlaces_().filter(function (o) { return !isTrue_(o.deleted); });
  var alive = {};
  places.forEach(function (o) { alive[Number(o.id)] = true; });

  var rsh = sheet_(SHEET_RATINGS, RATING_COLS);
  var rlast = rsh.getLastRow();
  var ratings = [];
  if (rlast >= 2) {
    rsh.getRange(2, 1, rlast - 1, 3).getValues().forEach(function (r) {
      var pid = Number(r[0]);
      var stars = Number(r[2]);
      if (alive[pid] && PEOPLE.indexOf(String(r[1])) >= 0 && stars >= 1 && stars <= 5) {
        ratings.push({ placeId: pid, person: String(r[1]), stars: stars });
      }
    });
  }
  return { ok: true, places: places.map(publicPlace_), ratings: ratings };
}

// ───────────────────────── 追加・更新・削除 ─────────────────────────

function clean_(v, max) {
  return String(v === null || v === undefined ? '' : v).replace(/\r\n?/g, '\n').trim().slice(0, max);
}

// 入力を検証して、書き込める値だけを返す。問題があれば { error } を返す
function validateChanges_(c) {
  var out = {};
  if ('name' in c) {
    var name = clean_(c.name, LIMITS.name);
    if (!name) return { error: '場所名を入れてください' };
    out.name = name;
  }
  if ('category' in c) out.category = CATEGORIES.indexOf(c.category) >= 0 ? c.category : '未分類';
  if ('proposer' in c) {
    if (PROPOSERS.indexOf(c.proposer) < 0) return { error: '提案者が正しくありません' };
    out.proposer = c.proposer;
  }
  if ('mapUrl' in c) out.mapUrl = clean_(c.mapUrl, LIMITS.mapUrl);
  if ('note' in c) out.note = clean_(c.note, LIMITS.note);
  if ('budget' in c) out.budget = BUDGETS.indexOf(c.budget) >= 0 ? c.budget : '';
  if ('lat' in c || 'lng' in c) {
    var lat = toNum_(c.lat), lng = toNum_(c.lng);
    if (lat === null && lng === null) {
      out.lat = ''; out.lng = '';
    } else if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return { error: '座標が正しくありません' };
    } else {
      out.lat = lat; out.lng = lng;
    }
  }
  if ('pinSource' in c) out.pinSource = PIN_SOURCES.indexOf(c.pinSource) >= 0 ? c.pinSource : 'none';
  if ('deleted' in c) out.deleted = c.deleted === true;
  return { values: out };
}

function createPlace_(p) {
  var base = {
    name: p.name,
    category: p.category || '未分類',
    proposer: p.proposer,
    mapUrl: p.mapUrl || '',
    note: p.note || '',
    budget: p.budget || '',
    lat: p.lat === undefined ? null : p.lat,
    lng: p.lng === undefined ? null : p.lng,
    pinSource: p.pinSource || 'none'
  };
  var v = validateChanges_(base);
  if (v.error) return fail_('invalid', v.error);
  var o = v.values;
  if (o.lat === '' || o.lat === undefined) o.pinSource = 'none';

  var all = readPlaces_();
  var maxId = 0;
  all.forEach(function (x) { maxId = Math.max(maxId, Number(x.id) || 0); });
  var now = new Date().toISOString();
  o.id = maxId + 1;
  o.createdAt = now;
  o.updatedAt = now;
  o.deleted = false;

  var sh = sheet_(SHEET_PLACES, PLACE_COLS);
  var row = Math.max(sh.getLastRow(), 1) + 1;
  o._row = row;
  writePlaceRow_(o);
  return { ok: true, place: publicPlace_(o) };
}

function updatePlace_(id, changes) {
  var target = findPlace_(id);
  if (!target) return fail_('not_found', '見つかりません。他の人が削除したかもしれません');
  var v = validateChanges_(changes);
  if (v.error) return fail_('invalid', v.error);
  Object.keys(v.values).forEach(function (k) { target[k] = v.values[k]; });
  if (target.lat === '' || target.lat === null) target.pinSource = 'none';
  target.updatedAt = new Date().toISOString();
  writePlaceRow_(target);
  return { ok: true, place: publicPlace_(target) };
}

function findPlace_(id) {
  var n = Number(id);
  var all = readPlaces_();
  for (var i = 0; i < all.length; i++) {
    if (Number(all[i].id) === n) return all[i];
  }
  return null;
}

// ───────────────────────── 行きたい度 ─────────────────────────

function rate_(placeId, person, stars) {
  if (PEOPLE.indexOf(person) < 0) return fail_('invalid', '名前が正しくありません');
  var s = Math.round(Number(stars));
  if (!(s >= 0 && s <= 5)) return fail_('invalid', '1〜5で指定してください');
  var place = findPlace_(placeId);
  if (!place || isTrue_(place.deleted)) return fail_('not_found', '見つかりません。他の人が削除したかもしれません');

  var pid = Number(placeId);
  var sh = sheet_(SHEET_RATINGS, RATING_COLS);
  var last = sh.getLastRow();
  var hit = 0;
  if (last >= 2) {
    var rows = sh.getRange(2, 1, last - 1, 3).getValues();
    for (var i = 0; i < rows.length; i++) {
      if (Number(rows[i][0]) === pid && String(rows[i][1]) === person) { hit = i + 2; break; }
    }
  }
  if (s === 0) {
    if (hit) sh.deleteRow(hit);
  } else if (hit) {
    sh.getRange(hit, 3).setValue(s);
  } else {
    sh.getRange(last + 1, 1, 1, 3).setValues([[pid, person, s]]);
  }
  return { ok: true, placeId: pid, person: person, stars: s };
}

// ───────────────────────── 地図リンク・場所名 → 座標 ─────────────────────────

function resolveLink_(url) {
  url = String(url || '').trim();
  var host = hostOf_(url);
  if (!/^https?:\/\//i.test(url) || !host || !GOOGLE_HOSTS.test(host)) {
    return fail_('bad_url', 'Googleマップのリンクを貼ってください');
  }

  var cur = url;
  for (var i = 0; i <= 5; i++) {
    var c = extractCoords_(cur);
    if (c) return { ok: true, lat: c.lat, lng: c.lng, pinSource: 'link' };
    if (i === 5) break;

    var res;
    try {
      res = UrlFetchApp.fetch(cur, { followRedirects: false, muteHttpExceptions: true });
    } catch (err) {
      break;
    }
    var code = res.getResponseCode();
    if (code < 300 || code >= 400) break;
    var loc = headerValue_(res.getHeaders(), 'location');
    if (!loc) break;
    cur = absoluteUrl_(cur, loc);
    var h = hostOf_(cur);
    if (!h || !GOOGLE_HOSTS.test(h)) break; // Google以外へ飛ぶリンクは追わない
  }

  // 座標が無くても /place/場所名/ があれば、その名前で探す
  var m = /\/maps\/place\/([^\/?#]+)/.exec(cur);
  if (m) {
    var name;
    try { name = decodeURIComponent(m[1].replace(/\+/g, ' ')); } catch (err) { name = ''; }
    if (name) {
      var g = geocode_(name);
      if (g) return { ok: true, lat: g.lat, lng: g.lng, pinSource: 'geocode', name: name };
    }
  }
  return fail_('no_coords', 'リンクから場所を読み取れませんでした');
}

function extractCoords_(u) {
  var s = String(u);
  try { s = decodeURIComponent(s); } catch (err) { /* そのまま使う */ }
  var pats = [
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /[?&]q=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
    /[?&]ll=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
    /[?&]query=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/
  ];
  for (var i = 0; i < pats.length; i++) {
    var m = pats[i].exec(s);
    if (m) {
      var lat = Number(m[1]), lng = Number(m[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat: lat, lng: lng };
    }
  }
  return null;
}

function hostOf_(u) {
  var m = /^https?:\/\/([^\/?#:]+)/i.exec(String(u));
  return m ? m[1] : '';
}

function headerValue_(headers, key) {
  var k = Object.keys(headers).filter(function (x) { return x.toLowerCase() === key; })[0];
  return k ? headers[k] : '';
}

function absoluteUrl_(base, loc) {
  if (/^https?:\/\//i.test(loc)) return loc;
  var m = /^(https?:\/\/[^\/]+)/i.exec(base);
  if (!m) return loc;
  return loc.charAt(0) === '/' ? m[1] + loc : m[1] + '/' + loc;
}

function geocodeAction_(query) {
  var q = clean_(query, 120);
  if (!q) return fail_('invalid', '場所名を入れてください');
  var g = geocode_(q);
  if (!g) return fail_('no_coords', '場所が見つかりませんでした');
  return { ok: true, lat: g.lat, lng: g.lng, pinSource: 'geocode' };
}

function geocode_(query) {
  try {
    var res = Maps.newGeocoder().setLanguage('ja').setRegion('jp').geocode(query);
    if (res && res.status === 'OK' && res.results && res.results.length) {
      var loc = res.results[0].geometry.location;
      return { lat: loc.lat, lng: loc.lng };
    }
  } catch (err) { /* 見つからなかった扱い */ }
  return null;
}

// ───────────────────────── 初期データ ─────────────────────────

/**
 * シートを作り、最初の18件を入れる。1回だけ実行する。
 * places に1件でもあれば、重複を避けて何もしない。
 */
function seed() {
  sheet_(SHEET_PLACES, PLACE_COLS);
  sheet_(SHEET_RATINGS, RATING_COLS);
  if (readPlaces_().length > 0) {
    Logger.log('places にすでにデータがあるので、初期データは入れませんでした。');
    return;
  }

  // [場所名, カテゴリ, 地名検索の言い方（空ならピン未設定）]
  var items = [
    ['厳島神社', '神社・寺', '厳島神社 広島県'],
    ['下瀬美術館', 'アート', '下瀬美術館 広島県'],
    ['尾道駅', '観光', '尾道駅 広島県'],
    ['直島', 'アート', '直島 香川県'],
    ['地中美術館', 'アート', '地中美術館 香川県'],
    ['淡路島', '観光', '淡路島 兵庫県'],
    ['しまなみ海道', '絶景・橋', 'しまなみ海道'],
    ['大鳴門橋', '絶景・橋', '大鳴門橋'],
    ['多々羅大橋', '絶景・橋', '多々羅大橋'],
    ['原爆ドーム', '観光', '原爆ドーム 広島市'],
    ['広島平和記念資料館', '観光', '広島平和記念資料館'],
    ['平和記念公園', '観光', '広島平和記念公園'],
    ['倉敷美観地区', '観光', '倉敷美観地区 岡山県'],
    ['柳井 白壁の町並み', '観光', '柳井市 白壁の町並み 山口県'],
    ['生牡蠣の店', '飲食', ''],
    ['広島お好み焼きの店', '飲食', ''],
    ['酒がうまい店', '飲食', ''],
    ['飯がうまい店', '飲食', '']
  ];

  var sh = sheet_(SHEET_PLACES, PLACE_COLS);
  var base = new Date().getTime();
  var rows = [];
  var failed = [];

  items.forEach(function (it, i) {
    var pos = it[2] ? geocode_(it[2]) : null;
    if (it[2] && !pos) failed.push(it[0]);
    // 一覧の初期の並び（新しい順）が、上の並びと同じになるよう、先頭ほど新しい時刻にする
    var t = new Date(base - i * 1000).toISOString();
    var o = {
      id: i + 1, name: it[0], category: it[1], proposer: '全員', mapUrl: '',
      lat: pos ? pos.lat : '', lng: pos ? pos.lng : '', pinSource: pos ? 'geocode' : 'none',
      budget: '', note: '', createdAt: t, updatedAt: t, deleted: false
    };
    rows.push(PLACE_COLS.map(function (c) { return o[c]; }));
    if (it[2]) Utilities.sleep(150);
  });

  sh.getRange(2, 1, rows.length, PLACE_COLS.length).setValues(rows);
  Logger.log('初期データを ' + rows.length + ' 件入れました。');
  if (failed.length) Logger.log('座標が取れなかった場所（ピン未設定のまま）：' + failed.join('、'));
}
