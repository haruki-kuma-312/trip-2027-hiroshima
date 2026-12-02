/**
 * 2027年3月旅行計画：行きたい場所の共有 API（Google Apps Script）
 *
 * スプレッドシートに紐づいたスクリプトとして貼り付け、
 * 「デプロイ > 新しいデプロイ > ウェブアプリ（実行：自分／アクセス：全員）」で公開する。
 * 最初に seed() と seedPrep() を1回ずつ実行すると、シートの作成と初期データの投入ができる。
 *
 * 合言葉：スクリプトプロパティ PASSCODE に保存した文字列。すべての操作で、リクエストの passcode が
 * 一致しなければ何もしない（未設定のときも何もしない）。合言葉はコードに書かない。
 */

var SHEET_PLACES = 'places';
var SHEET_RATINGS = 'ratings';

// sourceUrl は末尾に足した（既存の列の位置を動かさないため）。既存のシートは、最初のアクセスで列が自動で増える
var PLACE_COLS = ['id', 'name', 'category', 'proposer', 'mapUrl', 'lat', 'lng',
  'pinSource', 'budget', 'note', 'createdAt', 'updatedAt', 'deleted', 'sourceUrl'];
var RATING_COLS = ['placeId', 'person', 'stars'];

// 数式として解釈されないよう、文字の列は書式を「書式なしテキスト」にする
var TEXT_COLS = ['name', 'category', 'proposer', 'mapUrl', 'pinSource', 'budget', 'note', 'createdAt', 'updatedAt', 'sourceUrl'];

var PEOPLE = ['ゆーじ', 'ばやし', 'いわき', 'てつ'];
var PROPOSERS = PEOPLE.concat(['全員']);
var CATEGORIES = ['飲食', '観光', '神社・寺', 'アート', '絶景・橋', '泊まる', '未分類'];
var BUDGETS = ['安い', '普通', '高い'];
var PIN_SOURCES = ['link', 'geocode', 'tap', 'none'];

var LIMITS = { name: 80, note: 400, mapUrl: 1000, sourceUrl: 1000 };
var MAX_BULK = 30; // まとめて発券：1回に作れる枚数
var TASK_BUY = ['事前のみ', '当日のみ', 'どちらでも', '要確認'];
var TASK_STATUS = ['まだ', 'やってる', '済み'];

// 準備・お金の6シート。text は「書式なしテキスト」にする列（数式として解釈されないように）
var TABLES = {
  polls: {
    cols: ['id', 'question', 'createdBy', 'createdAt', 'decidedOptionId', 'decidedBy', 'decidedAt'],
    text: ['question', 'createdBy', 'createdAt', 'decidedBy', 'decidedAt']
  },
  pollOptions: {
    cols: ['id', 'pollId', 'label', 'createdBy', 'createdAt'],
    text: ['label', 'createdBy', 'createdAt']
  },
  votes: {
    cols: ['pollId', 'person', 'optionId'],
    text: ['person']
  },
  tasks: {
    cols: ['id', 'title', 'due', 'buy', 'assignees', 'status', 'doneBy', 'doneAt', 'link', 'note', 'createdAt', 'updatedAt', 'deleted'],
    text: ['title', 'due', 'buy', 'assignees', 'status', 'doneBy', 'doneAt', 'link', 'note', 'createdAt', 'updatedAt']
  },
  expenses: {
    cols: ['id', 'title', 'amount', 'payer', 'forWhom', 'date', 'note', 'taskId', 'createdAt', 'updatedAt', 'deleted'],
    text: ['title', 'payer', 'forWhom', 'date', 'note', 'createdAt', 'updatedAt']
  },
  settlements: {
    cols: ['id', 'from', 'to', 'amount', 'checkedBy', 'checkedAt', 'deleted'],
    text: ['from', 'to', 'checkedBy', 'checkedAt']
  }
};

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

// ブラウザでURLを開いたときの動作確認用。データは返さない（データは合言葉つきのPOSTでだけ返す）
function doGet() {
  return json_({ ok: true, message: '動いています。データは画面から開いてください' });
}

var WRITES = {
  create: function (b) { return createPlace_(b.place || {}); },
  createMany: function (b) { return createMany_(b.places); },
  update: function (b) { return updatePlace_(b.id, b.changes || {}); },
  'delete': function (b) { return updatePlace_(b.id, { deleted: true }); },
  rate: function (b) { return rate_(b.placeId, b.person, b.stars); },
  createPoll: function (b) { return createPoll_(b.poll || {}); },
  addOption: function (b) { return addOption_(b.pollId, b.label, b.person); },
  vote: function (b) { return vote_(b.pollId, b.person, b.optionId); },
  decide: function (b) { return decide_(b.pollId, b.optionId, b.person); },
  createTask: function (b) { return createTask_(b.task || {}, b.person); },
  updateTask: function (b) { return updateTask_(b.id, b.changes || {}, b.person); },
  assignTask: function (b) { return assignTask_(b.id, b.person, b.on === true); },
  createExpense: function (b) { return createExpense_(b.expense || {}); },
  updateExpense: function (b) { return updateExpense_(b.id, b.changes || {}); },
  paySettlement: function (b) { return paySettlement_(b.from, b.to, b.amount, b.person); },
  unpaySettlement: function (b) { return unpaySettlement_(b.id); }
};

function route_(body) {
  var gate = checkPasscode_(body.passcode);
  if (gate) return gate;

  var action = String(body.action || '');
  switch (action) {
    case 'list': return listAll_();
    case 'listPrep': return listPrep_();
    case 'listMoney': return listMoney_();
    case 'resolveLink': return resolveLink_(body.url);
    case 'parseLink': return parseLink_(body.url, body.hints);
    case 'geocode': return geocodeAction_(body.query);
    default:
      if (Object.prototype.hasOwnProperty.call(WRITES, action)) {
        return withLock_(function () { return WRITES[action](body); });
      }
      return fail_('unknown_action', '知らない操作です');
  }
}

// ───────────────────────── 合言葉 ─────────────────────────

// 通ってよければ null、だめなら返すエラーを返す
function checkPasscode_(given) {
  var real = PropertiesService.getScriptProperties().getProperty('PASSCODE');
  if (!real) return fail_('no_passcode', '合言葉がまだ設定されていません。管理者がスクリプトプロパティ PASSCODE を設定してください');
  if (!sameText_(String(given === null || given === undefined ? '' : given), String(real))) {
    return fail_('bad_passcode', '合言葉が違います');
  }
  return null;
}

// 長さや途中の違いで時間が変わらない比較
function sameText_(a, b) {
  var diff = a.length ^ b.length;
  var n = Math.max(a.length, b.length);
  for (var i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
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
  if (sh.getMaxColumns() < cols.length) sh.insertColumnsAfter(sh.getMaxColumns(), cols.length - sh.getMaxColumns());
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
    deleted: isTrue_(o.deleted),
    sourceUrl: String(o.sourceUrl || '')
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
  sh.getRange(o._row, 1, 1, PLACE_COLS.length).setValues([rowOf_(o)]);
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
  if ('sourceUrl' in c) {
    var su = clean_(c.sourceUrl, LIMITS.sourceUrl);
    if (su && !validLink_(su)) return { error: '元のリンクが正しくありません' };
    out.sourceUrl = su;
  }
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

// 1件ぶんの行を組み立てる（検証つき）。書き込みはしない
function buildPlace_(p, id, now) {
  var base = {
    name: p.name,
    category: p.category || '未分類',
    proposer: p.proposer,
    mapUrl: p.mapUrl || '',
    sourceUrl: p.sourceUrl || '',
    note: p.note || '',
    budget: p.budget || '',
    lat: p.lat === undefined ? null : p.lat,
    lng: p.lng === undefined ? null : p.lng,
    pinSource: p.pinSource || 'none'
  };
  var v = validateChanges_(base);
  if (v.error) return { error: v.error };
  var o = v.values;
  if (o.lat === '' || o.lat === undefined) o.pinSource = 'none';
  o.id = id;
  o.createdAt = now;
  o.updatedAt = now;
  o.deleted = false;
  return { o: o };
}

function rowOf_(o) {
  return PLACE_COLS.map(function (c) {
    var v = o[c];
    return v === null || v === undefined ? '' : v;
  });
}

function maxPlaceId_() {
  var maxId = 0;
  readPlaces_().forEach(function (x) { maxId = Math.max(maxId, Number(x.id) || 0); });
  return maxId;
}

function createPlace_(p) {
  var b = buildPlace_(p, maxPlaceId_() + 1, new Date().toISOString());
  if (b.error) return fail_('invalid', b.error);
  var o = b.o;
  var sh = sheet_(SHEET_PLACES, PLACE_COLS);
  o._row = Math.max(sh.getLastRow(), 1) + 1;
  writePlaceRow_(o);
  return { ok: true, place: publicPlace_(o) };
}

// まとめて発券：検証に通ったものを、1回でまとめて書き込む。通らなかった行は理由を返す（全体は止めない）
function createMany_(list) {
  if (!Array.isArray(list) || !list.length) return fail_('invalid', '発券する切符がありません');
  if (list.length > MAX_BULK) return fail_('too_many', MAX_BULK + '件ずつに分けてください');
  var sh = sheet_(SHEET_PLACES, PLACE_COLS);
  var maxId = maxPlaceId_();
  var now = new Date().toISOString();
  var rows = [];
  var results = list.map(function (p) {
    var b = buildPlace_(p && typeof p === 'object' ? p : {}, maxId + rows.length + 1, now);
    if (b.error) return { ok: false, error: b.error };
    rows.push(rowOf_(b.o));
    return { ok: true, place: publicPlace_(b.o) };
  });
  if (rows.length) sh.getRange(Math.max(sh.getLastRow(), 1) + 1, 1, rows.length, PLACE_COLS.length).setValues(rows);
  return { ok: true, results: results };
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

// Googleマップのリンクの /place/店名/ の部分から、店名を取り出す
function placeNameOf_(u) {
  var m = /\/maps\/place\/([^\/?#@]+)/.exec(String(u));
  if (!m) return '';
  var name;
  try { name = decodeURIComponent(m[1].replace(/\+/g, ' ')); } catch (err) { return ''; }
  name = clean_(name, LIMITS.name);
  return /^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(name) ? '' : name; // 座標だけのときは店名ではない
}

function resolveLink_(url) {
  url = String(url || '').trim();
  var host = hostOf_(url);
  if (!/^https?:\/\//i.test(url) || !host || !GOOGLE_HOSTS.test(host)) {
    return fail_('bad_url', 'Googleマップのリンクを貼ってください');
  }

  var cur = url;
  for (var i = 0; i <= 5; i++) {
    var c = extractCoords_(cur);
    if (c) return { ok: true, lat: c.lat, lng: c.lng, pinSource: 'link', name: placeNameOf_(cur) };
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
  var name = placeNameOf_(cur);
  if (name) {
    var g = geocode_(name);
    if (g) return { ok: true, lat: g.lat, lng: g.lng, pinSource: 'geocode', name: name };
  }
  var f = fail_('no_coords', 'リンクから場所を読み取れませんでした');
  f.name = name; // 座標は取れなくても、店名が分かっていれば返す
  return f;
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

// ───────────────────────── まとめて発券：リンクの読み取り ─────────────────────────

var BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
var TABELOG_HOSTS = /(^|\.)tabelog\.com$/i;
var CHAT_NOISE = /(スタンプを送信|写真を送信|動画を送信|ボイスメッセージ|ボイス|通話|不在着信|メッセージの送信を取り消|ノート|アルバム|を送信しました|を削除しました)/;
var REASON_PAGE = 'ページを読めませんでした。店名だけ入れて発券できます';
var REASON_NAME = '店名を入れてください';

// リンクの種類：google（Googleマップ）／tabelog／other
function linkKind_(url) {
  var host = hostOf_(url).toLowerCase();
  if (!host) return 'other';
  var path = (/^https?:\/\/[^\/?#]+([^?#]*)/i.exec(url) || ['', ''])[1];
  if (host === 'maps.app.goo.gl') return 'google';
  if (host === 'goo.gl' && /^\/maps/i.test(path)) return 'google';
  if (GOOGLE_HOSTS.test(host) && (/^\/maps/i.test(path) || /^maps\./i.test(host))) return 'google';
  if (TABELOG_HOSTS.test(host)) return 'tabelog';
  return 'other';
}

// 前後の行から、店名の候補をひとつ拾う。hints は [同じ行のURLより前, 直前の行, 直後の行]
function candidateName_(hints) {
  if (!Array.isArray(hints)) return '';
  for (var i = 0; i < hints.length; i++) {
    var s = String(hints[i] === null || hints[i] === undefined ? '' : hints[i]);
    if (CHAT_NOISE.test(s)) continue;
    s = s.replace(/https?:\/\/\S+/g, ' ');
    if (/^\s*\d{1,2}:\d{2}(\s+\S+)?\s*$/.test(s)) continue;               // 「12:40 てつ」だけの行（送信者の見出し）
    s = s.replace(/^\s*\d{1,2}:\d{2}[\s\t]+\S+[\s\t]+(?=\S)/, '');   // LINEの「時刻 送信者 本文」
    s = s.replace(/^\s*\d{1,2}:\d{2}\s*/, '');
    s = s.split(/\s+[-–—]\s+/)[0];                                      // 「 - 」より前
    s = s.split(/[\[［【]?\s*食べログ\s*[\]］】]?/)[0];                  // 「[食べログ]」より前
    s = s.split(/\s*[|｜]\s*/)[0];
    s = s.replace(/\s*[(（][^()（）]*\/[^()（）]*[)）]\s*$/, '');          // 「(駅/ジャンル)」
    s = s.replace(/^[\s【\[「『"'“]+|[\s】\]」』"'”]+$/g, '');
    s = s.replace(/\s+/g, ' ');
    if (!s || s.length > 40) continue;
    if (PEOPLE.indexOf(s) >= 0) continue;                               // 送信者の名前だけ
    if (/^\d{4}[\/.\-年]\d{1,2}([\/.\-月]\d{1,2})?/.test(s) || /^\d{1,2}:\d{2}$/.test(s)) continue; // 日付・時刻だけ
    if (/[。！？!?]$/.test(s)) continue;                                // 文章っぽいものは店名にしない
    return clean_(s, LIMITS.name);
  }
  return '';
}

function decodeEntities_(t) {
  return String(t || '')
    .replace(/&#x([0-9a-f]+);/gi, function (m, h) { return String.fromCharCode(parseInt(h, 16)); })
    .replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(Number(d)); })
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

// ページを1回だけ取る。リダイレクトは、同じサイトの中だけ追う
function fetchPage_(url, hostRe) {
  var cur = url;
  for (var i = 0; i < 4; i++) {
    var h = hostOf_(cur);
    if (!h || !hostRe.test(h)) return null;
    var res;
    try {
      res = UrlFetchApp.fetch(cur, {
        followRedirects: false, muteHttpExceptions: true,
        headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'ja,en;q=0.8' }
      });
    } catch (err) {
      return null;
    }
    var code = res.getResponseCode();
    if (code >= 300 && code < 400) {
      var loc = headerValue_(res.getHeaders(), 'location');
      if (!loc) return null;
      cur = absoluteUrl_(cur, loc);
      continue;
    }
    return { code: code, body: code === 200 ? String(res.getContentText() || '') : '' };
  }
  return null;
}

// JSON-LD の中から、店（住所を持つ最初のもの）を探す
function findShopLd_(node) {
  if (Array.isArray(node)) {
    for (var i = 0; i < node.length; i++) { var f = findShopLd_(node[i]); if (f) return f; }
    return null;
  }
  if (!node || typeof node !== 'object') return null;
  if (node.name && node.address) return node;
  var keys = Object.keys(node);
  for (var k = 0; k < keys.length; k++) {
    var v = node[keys[k]];
    if (v && typeof v === 'object') { var g = findShopLd_(v); if (g) return g; }
  }
  return null;
}

function addressText_(a) {
  if (!a) return '';
  if (typeof a === 'string') return clean_(a, 200);
  return clean_([a.addressRegion, a.addressLocality, a.streetAddress].filter(function (x) { return x; }).join(''), 200);
}

// 食べログの店のページから、店名・住所・座標を読む（取れたものだけ返す）
function readShopPage_(html) {
  var out = { name: '', address: '', lat: null, lng: null };
  var re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  var m;
  while ((m = re.exec(html))) {
    var data;
    try { data = JSON.parse(m[1]); } catch (err) { continue; }
    var shop = findShopLd_(data);
    if (!shop) continue;
    out.name = clean_(decodeEntities_(shop.name), LIMITS.name);
    out.address = addressText_(shop.address);
    if (shop.geo) {
      var lat = toNum_(shop.geo.latitude), lng = toNum_(shop.geo.longitude);
      if (lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) { out.lat = lat; out.lng = lng; }
    }
    break;
  }
  if (!out.name) {
    var og = /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)["']/i.exec(html)
      || /<meta[^>]+content=["']([^"']*)["'][^>]*property=["']og:title["']/i.exec(html);
    if (og) out.name = candidateName_([decodeEntities_(og[1])]);
  }
  return out;
}

function parseLink_(url, hints) {
  url = clean_(url, LIMITS.sourceUrl);
  if (!/^https?:\/\/\S+$/i.test(url)) return fail_('bad_url', 'リンクが正しくありません');
  var kind = linkKind_(url);
  var out = { ok: true, kind: kind, url: url, name: '', nameFrom: '', lat: null, lng: null, pinSource: 'none', address: '', reason: '' };

  try {
    if (kind === 'google') {
      var r = resolveLink_(url);
      if (r.ok) { out.lat = r.lat; out.lng = r.lng; out.pinSource = r.pinSource; }
      else out.reason = 'リンクから場所を読み取れませんでした。店名だけ入れて発券できます';
      if (r.name) { out.name = r.name; out.nameFrom = 'link'; }
    } else if (kind === 'tabelog') {
      var page = fetchPage_(url, TABELOG_HOSTS);
      var info = page && page.code === 200 ? readShopPage_(page.body) : null;
      if (!info || !info.name) {
        out.reason = REASON_PAGE;
      } else {
        out.name = info.name; out.nameFrom = 'page'; out.address = info.address;
        if (info.lat !== null) {
          out.lat = info.lat; out.lng = info.lng; out.pinSource = 'link';
        } else if (info.address) {
          var g = geocode_(info.address);
          if (g) { out.lat = g.lat; out.lng = g.lng; out.pinSource = 'geocode'; }
        }
      }
    }
  } catch (err) {
    out.reason = kind === 'tabelog' ? REASON_PAGE : '読み取れませんでした。店名だけ入れて発券できます';
  }

  if (!out.name) {
    var cand = candidateName_(hints);
    if (cand) { out.name = cand; out.nameFrom = 'text'; }
  }
  if (!out.name && !out.reason) out.reason = REASON_NAME;
  return out;
}

// ───────────────────────── 準備・お金の表（共通） ─────────────────────────

function table_(name) {
  var t = TABLES[name];
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  var n = t.cols.length;
  var head = sh.getRange(1, 1, 1, n).getValues()[0];
  if (head.join('|') !== t.cols.join('|')) {
    sh.getRange(1, 1, 1, n).setValues([t.cols]);
    sh.setFrozenRows(1);
    t.text.forEach(function (c) {
      sh.getRange(2, t.cols.indexOf(c) + 1, Math.max(sh.getMaxRows() - 1, 1), 1).setNumberFormat('@');
    });
  }
  return sh;
}

function readTable_(name) {
  var t = TABLES[name];
  var sh = table_(name);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var rows = sh.getRange(2, 1, last - 1, t.cols.length).getValues();
  var out = [];
  rows.forEach(function (r, i) {
    if (r[0] === '' || r[0] === null) return;
    var o = { _row: i + 2 };
    t.cols.forEach(function (c, k) { o[c] = r[k]; });
    out.push(o);
  });
  return out;
}

// o._row があればその行を書き換え、なければ末尾に足す
function saveRow_(name, o) {
  var t = TABLES[name];
  var sh = table_(name);
  var row = o._row || Math.max(sh.getLastRow(), 1) + 1;
  var values = t.cols.map(function (c) {
    var v = o[c];
    return v === null || v === undefined ? '' : v;
  });
  var formats = t.cols.map(function (c) { return t.text.indexOf(c) >= 0 ? '@' : 'General'; });
  var range = sh.getRange(row, 1, 1, t.cols.length);
  range.setNumberFormats([formats]);
  range.setValues([values]);
  o._row = row;
  return o;
}

function nextId_(rows) {
  var m = 0;
  rows.forEach(function (r) { m = Math.max(m, Number(r.id) || 0); });
  return m + 1;
}

function nowIso_() { return new Date().toISOString(); }
function posInt_(v) { var n = Number(v); return isFinite(n) && n >= 1 && Math.floor(n) === n ? n : 0; }
function isPerson_(p) { return PEOPLE.indexOf(p) >= 0; }
function str_(v) { return v === null || v === undefined ? '' : String(v); }

// シートを手で直して日付になってしまった値も、文字に戻して読む
function ymdStr_(v) {
  if (v instanceof Date) {
    var s = Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm');
    return s.slice(11) === '00:00' ? s.slice(0, 10) : s;
  }
  return str_(v);
}

function validYmd_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  var dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

// 期限：「2027-01-08」または「2027-01-08 10:00」。空ならなし
function validDue_(s) {
  if (s === '') return true;
  var m = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}):(\d{2}))?$/.exec(s);
  if (!m || !validYmd_(m[1])) return false;
  if (m[2] !== undefined && (Number(m[2]) > 23 || Number(m[3]) > 59)) return false;
  return true;
}

function validLink_(s) { return s === '' || /^https?:\/\/\S+$/i.test(s); }

// ───────────────────────── 決めること（投票） ─────────────────────────

function pubPoll_(o) {
  return {
    id: Number(o.id), question: str_(o.question), createdBy: str_(o.createdBy), createdAt: str_(o.createdAt),
    decidedOptionId: toNum_(o.decidedOptionId), decidedBy: str_(o.decidedBy), decidedAt: str_(o.decidedAt)
  };
}
function pubOption_(o) {
  return { id: Number(o.id), pollId: Number(o.pollId), label: str_(o.label), createdBy: str_(o.createdBy), createdAt: str_(o.createdAt) };
}

function listPrep_() {
  var polls = readTable_('polls');
  var pollIds = {};
  polls.forEach(function (p) { pollIds[Number(p.id)] = true; });
  var options = readTable_('pollOptions').filter(function (o) { return pollIds[Number(o.pollId)]; });
  var optIds = {};
  options.forEach(function (o) { optIds[Number(o.id)] = Number(o.pollId); });
  var votes = readTable_('votes').filter(function (v) {
    return optIds[Number(v.optionId)] === Number(v.pollId) && isPerson_(str_(v.person));
  }).map(function (v) { return { pollId: Number(v.pollId), person: str_(v.person), optionId: Number(v.optionId) }; });
  var tasks = readTable_('tasks').filter(function (t) { return !isTrue_(t.deleted); }).map(pubTask_);
  return { ok: true, polls: polls.map(pubPoll_), options: options.map(pubOption_), votes: votes, tasks: tasks };
}

function findRow_(name, id) {
  var n = Number(id);
  var rows = readTable_(name);
  for (var i = 0; i < rows.length; i++) if (Number(rows[i].id) === n) return rows[i];
  return null;
}

function cleanLabel_(v, max) { return clean_(v, max).replace(/\s*\n\s*/g, ' '); }

function createPoll_(p) {
  var q = cleanLabel_(p.question, 80);
  if (!q) return fail_('invalid', '質問を入れてください');
  if (PROPOSERS.indexOf(p.createdBy) < 0) return fail_('invalid', '名前が正しくありません');
  var labels = [];
  (Array.isArray(p.options) ? p.options : []).forEach(function (x) {
    var l = cleanLabel_(x, 40);
    if (l && labels.indexOf(l) < 0) labels.push(l);
  });
  if (labels.length > 12) return fail_('invalid', '選択肢は12個までです');

  var now = nowIso_();
  var poll = saveRow_('polls', { id: nextId_(readTable_('polls')), question: q, createdBy: p.createdBy, createdAt: now, decidedOptionId: '', decidedBy: '', decidedAt: '' });
  var opts = readTable_('pollOptions');
  var id = nextId_(opts);
  var made = labels.map(function (l, i) {
    return saveRow_('pollOptions', { id: id + i, pollId: poll.id, label: l, createdBy: p.createdBy, createdAt: now });
  });
  return { ok: true, poll: pubPoll_(poll), options: made.map(pubOption_) };
}

function addOption_(pollId, label, person) {
  if (PROPOSERS.indexOf(person) < 0) return fail_('invalid', '名前が正しくありません');
  var poll = findRow_('polls', pollId);
  if (!poll) return fail_('not_found', '見つかりません');
  var l = cleanLabel_(label, 40);
  if (!l) return fail_('invalid', '選択肢を入れてください');
  var opts = readTable_('pollOptions');
  var mine = opts.filter(function (o) { return Number(o.pollId) === Number(poll.id); });
  for (var i = 0; i < mine.length; i++) {
    if (str_(mine[i].label) === l) return fail_('invalid', '同じ選択肢がすでにあります');
  }
  if (mine.length >= 20) return fail_('invalid', '選択肢は20個までです');
  var o = saveRow_('pollOptions', { id: nextId_(opts), pollId: poll.id, label: l, createdBy: person, createdAt: nowIso_() });
  return { ok: true, option: pubOption_(o) };
}

// optionId が 0 なら、その人の票を外す
function vote_(pollId, person, optionId) {
  if (!isPerson_(person)) return fail_('invalid', '名前が正しくありません');
  var poll = findRow_('polls', pollId);
  if (!poll) return fail_('not_found', '見つかりません');
  var oid = Number(optionId) || 0;
  if (oid) {
    var opt = findRow_('pollOptions', oid);
    if (!opt || Number(opt.pollId) !== Number(poll.id)) return fail_('not_found', '選択肢が見つかりません');
  }
  var rows = readTable_('votes');
  var hit = null;
  rows.forEach(function (r) { if (Number(r.pollId) === Number(poll.id) && str_(r.person) === person) hit = r; });
  if (!oid) {
    if (hit) table_('votes').deleteRow(hit._row);
  } else if (hit) {
    hit.optionId = oid;
    saveRow_('votes', hit);
  } else {
    saveRow_('votes', { pollId: poll.id, person: person, optionId: oid });
  }
  return { ok: true, pollId: Number(poll.id), person: person, optionId: oid };
}

// optionId が 0 なら、決定を取り消す
function decide_(pollId, optionId, person) {
  if (!isPerson_(person)) return fail_('invalid', '名前が正しくありません');
  var poll = findRow_('polls', pollId);
  if (!poll) return fail_('not_found', '見つかりません');
  var oid = Number(optionId) || 0;
  if (oid) {
    var opt = findRow_('pollOptions', oid);
    if (!opt || Number(opt.pollId) !== Number(poll.id)) return fail_('not_found', '選択肢が見つかりません');
    poll.decidedOptionId = oid; poll.decidedBy = person; poll.decidedAt = nowIso_();
  } else {
    poll.decidedOptionId = ''; poll.decidedBy = ''; poll.decidedAt = '';
  }
  saveRow_('polls', poll);
  return { ok: true, poll: pubPoll_(poll) };
}

// ───────────────────────── やること（タスク） ─────────────────────────

function pubTask_(o) {
  var as = str_(o.assignees).split(',').filter(function (x) { return isPerson_(x); });
  return {
    id: Number(o.id), title: str_(o.title), due: ymdStr_(o.due),
    buy: TASK_BUY.indexOf(str_(o.buy)) >= 0 ? str_(o.buy) : '',
    assignees: as,
    status: TASK_STATUS.indexOf(str_(o.status)) >= 0 ? str_(o.status) : 'まだ',
    doneBy: str_(o.doneBy), doneAt: str_(o.doneAt), link: str_(o.link), note: str_(o.note),
    createdAt: str_(o.createdAt), updatedAt: str_(o.updatedAt)
  };
}

function validateTask_(c) {
  var out = {};
  if ('title' in c) {
    var t = cleanLabel_(c.title, 80);
    if (!t) return { error: 'やることを入れてください' };
    out.title = t;
  }
  if ('due' in c) {
    var d = clean_(c.due, 16);
    if (!validDue_(d)) return { error: '期限の日付が正しくありません' };
    out.due = d;
  }
  if ('buy' in c) out.buy = TASK_BUY.indexOf(c.buy) >= 0 ? c.buy : '';
  if ('status' in c) {
    if (TASK_STATUS.indexOf(c.status) < 0) return { error: '状態が正しくありません' };
    out.status = c.status;
  }
  if ('link' in c) {
    var l = clean_(c.link, LIMITS.mapUrl);
    if (!validLink_(l)) return { error: 'リンクは http で始まるものを入れてください' };
    out.link = l;
  }
  if ('note' in c) out.note = clean_(c.note, LIMITS.note);
  if ('deleted' in c) out.deleted = c.deleted === true;
  return { values: out };
}

// 「済み」にしたときだけ、済ませた人と日時を記録する。済みから戻したら消す
function applyDone_(task, prevStatus, person) {
  if (task.status === '済み' && prevStatus !== '済み') {
    task.doneBy = isPerson_(person) ? person : '';
    task.doneAt = nowIso_();
  } else if (task.status !== '済み') {
    task.doneBy = ''; task.doneAt = '';
  }
}

function createTask_(t, person) {
  var base = { title: t.title, due: t.due || '', buy: t.buy || '', status: t.status || 'まだ', link: t.link || '', note: t.note || '' };
  var v = validateTask_(base);
  if (v.error) return fail_('invalid', v.error);
  var o = v.values;
  if (o.status === '済み' && !isPerson_(person)) return fail_('invalid', '名前が正しくありません');
  var rows = readTable_('tasks');
  var now = nowIso_();
  o.id = nextId_(rows); o.assignees = ''; o.doneBy = ''; o.doneAt = '';
  o.createdAt = now; o.updatedAt = now; o.deleted = false;
  applyDone_(o, '', person);
  saveRow_('tasks', o);
  return { ok: true, task: pubTask_(o) };
}

function updateTask_(id, changes, person) {
  var task = findRow_('tasks', id);
  if (!task) return fail_('not_found', '見つかりません。他の人が削除したかもしれません');
  var v = validateTask_(changes);
  if (v.error) return fail_('invalid', v.error);
  if (v.values.status === '済み' && task.status !== '済み' && !isPerson_(person)) return fail_('invalid', '名前が正しくありません');
  var prev = pubTask_(task).status;
  Object.keys(v.values).forEach(function (k) { task[k] = v.values[k]; });
  if ('status' in v.values) applyDone_(task, prev, person);
  task.updatedAt = nowIso_();
  saveRow_('tasks', task);
  return { ok: true, task: pubTask_(task) };
}

// 「やる」「やめる」：自分が担当に入る・外れる
function assignTask_(id, person, on) {
  if (!isPerson_(person)) return fail_('invalid', '名前が正しくありません');
  var task = findRow_('tasks', id);
  if (!task || isTrue_(task.deleted)) return fail_('not_found', '見つかりません。他の人が削除したかもしれません');
  var list = pubTask_(task).assignees.filter(function (x) { return x !== person; });
  if (on) list.push(person);
  list.sort(function (a, b) { return PEOPLE.indexOf(a) - PEOPLE.indexOf(b); });
  task.assignees = list.join(',');
  task.updatedAt = nowIso_();
  saveRow_('tasks', task);
  return { ok: true, task: pubTask_(task) };
}

// ───────────────────────── 立て替え・精算 ─────────────────────────

function pubExpense_(o) {
  var who = str_(o.forWhom).split(',').filter(function (x) { return isPerson_(x); });
  return {
    id: Number(o.id), title: str_(o.title), amount: Number(o.amount) || 0, payer: str_(o.payer),
    forWhom: who, date: ymdStr_(o.date).slice(0, 10), note: str_(o.note), taskId: toNum_(o.taskId),
    createdAt: str_(o.createdAt), updatedAt: str_(o.updatedAt)
  };
}
function pubSettlement_(o) {
  return { id: Number(o.id), from: str_(o.from), to: str_(o.to), amount: Number(o.amount) || 0, checkedBy: str_(o.checkedBy), checkedAt: str_(o.checkedAt) };
}

function listMoney_() {
  var ex = readTable_('expenses').filter(function (o) { return !isTrue_(o.deleted); }).map(pubExpense_);
  var st = readTable_('settlements').filter(function (o) { return !isTrue_(o.deleted); }).map(pubSettlement_);
  return { ok: true, expenses: ex, settlements: st };
}

function validateExpense_(c) {
  var out = {};
  if ('title' in c) {
    var t = cleanLabel_(c.title, 80);
    if (!t) return { error: '何に使ったかを入れてください' };
    out.title = t;
  }
  if ('amount' in c) {
    var a = Number(c.amount);
    if (!(isFinite(a) && Math.floor(a) === a && a >= 1 && a <= 99999999)) return { error: '金額は1円以上の整数で入れてください' };
    out.amount = a;
  }
  if ('payer' in c) {
    if (!isPerson_(c.payer)) return { error: '払った人が正しくありません' };
    out.payer = c.payer;
  }
  if ('forWhom' in c) {
    var who = [];
    (Array.isArray(c.forWhom) ? c.forWhom : []).forEach(function (x) { if (isPerson_(x) && who.indexOf(x) < 0) who.push(x); });
    if (!who.length) return { error: '誰の分かを1人以上選んでください' };
    who.sort(function (x, y) { return PEOPLE.indexOf(x) - PEOPLE.indexOf(y); });
    out.forWhom = who.join(',');
  }
  if ('date' in c) {
    var d = clean_(c.date, 10);
    if (!validYmd_(d)) return { error: '日付が正しくありません' };
    out.date = d;
  }
  if ('note' in c) out.note = clean_(c.note, LIMITS.note);
  if ('taskId' in c) out.taskId = posInt_(c.taskId) || '';
  if ('deleted' in c) out.deleted = c.deleted === true;
  return { values: out };
}

function createExpense_(e) {
  var v = validateExpense_({ title: e.title, amount: e.amount, payer: e.payer, forWhom: e.forWhom, date: e.date, note: e.note || '', taskId: e.taskId || '' });
  if (v.error) return fail_('invalid', v.error);
  var o = v.values;
  var now = nowIso_();
  o.id = nextId_(readTable_('expenses'));
  o.createdAt = now; o.updatedAt = now; o.deleted = false;
  saveRow_('expenses', o);
  return { ok: true, expense: pubExpense_(o) };
}

function updateExpense_(id, changes) {
  var row = findRow_('expenses', id);
  if (!row) return fail_('not_found', '見つかりません。他の人が削除したかもしれません');
  var v = validateExpense_(changes);
  if (v.error) return fail_('invalid', v.error);
  Object.keys(v.values).forEach(function (k) { row[k] = v.values[k]; });
  row.updatedAt = nowIso_();
  saveRow_('expenses', row);
  return { ok: true, expense: pubExpense_(row) };
}

// 「払った」のチェック：誰から誰へいくらを、誰がいつチェックしたかを残す
function paySettlement_(from, to, amount, person) {
  if (!isPerson_(from) || !isPerson_(to) || from === to) return fail_('invalid', '送金の組み合わせが正しくありません');
  var a = posInt_(amount);
  if (!a || a > 99999999) return fail_('invalid', '金額が正しくありません');
  if (!isPerson_(person)) return fail_('invalid', '名前が正しくありません');
  var rows = readTable_('settlements');
  var now = new Date().getTime();
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    // 同時に2人が押しても二重にならないよう、直前に同じチェックがあればそれを返す
    if (!isTrue_(r.deleted) && str_(r.from) === from && str_(r.to) === to && Number(r.amount) === a &&
        now - new Date(str_(r.checkedAt)).getTime() < 30000) {
      return { ok: true, settlement: pubSettlement_(r) };
    }
  }
  var o = saveRow_('settlements', { id: nextId_(rows), from: from, to: to, amount: a, checkedBy: person, checkedAt: nowIso_(), deleted: false });
  return { ok: true, settlement: pubSettlement_(o) };
}

function unpaySettlement_(id) {
  var row = findRow_('settlements', id);
  if (!row || isTrue_(row.deleted)) return fail_('not_found', '見つかりません。他の人が外したかもしれません');
  row.deleted = true;
  saveRow_('settlements', row);
  return { ok: true, id: Number(row.id) };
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
    rows.push(rowOf_(o));
    if (it[2]) Utilities.sleep(150);
  });

  sh.getRange(2, 1, rows.length, PLACE_COLS.length).setValues(rows);
  Logger.log('初期データを ' + rows.length + ' 件入れました。');
  if (failed.length) Logger.log('座標が取れなかった場所（ピン未設定のまま）：' + failed.join('、'));
}

/**
 * 「準備」タブの初期データ（決めること2件・やること8件）を入れる。1回だけ実行する。
 * polls か tasks に1件でもあれば、重複を避けて何もしない。
 * 期限は「3/23の夜に出発する場合」で置いてある。出発日が決まったら直す。
 */
function seedPrep() {
  if (readTable_('polls').length > 0 || readTable_('tasks').length > 0) {
    Logger.log('polls か tasks にすでにデータがあるので、初期データは入れませんでした。');
    return;
  }
  expenseSheetsReady_();

  var now = nowIso_();
  var polls = [
    ['何泊にする？', ['2泊3日', '3泊4日', '4泊5日']],
    ['出発日は？', []]
  ];
  var optId = 1;
  polls.forEach(function (p, i) {
    saveRow_('polls', { id: i + 1, question: p[0], createdBy: '全員', createdAt: now, decidedOptionId: '', decidedBy: '', decidedAt: '' });
    p[1].forEach(function (l) {
      saveRow_('pollOptions', { id: optId++, pollId: i + 1, label: l, createdBy: '全員', createdAt: now });
    });
  });

  var FIX = '出発日が決まったら期限を直す';
  var tasks = [
    ['地中美術館のチケットを買う', '2027-01-08 10:00', '事前のみ', '毎月第2金曜10:00に翌々月分が発売。1枠8人まで。当日の窓口は残りがあるときだけ。' + FIX],
    ['サンライズ瀬戸を取る（4人同時に10時打ち）', '2027-02-23 10:00', '事前のみ', '乗る日の1ヶ月前10:00発売。個室はe5489かみどりの窓口、えきねっとはノビノビ座席だけ。' + FIX],
    ['宿を予約する（倉敷・尾道・広島）', '', '事前のみ', '3月末は春休み＋桜で埋まりやすい'],
    ['帰りの飛行機 or 新幹線を取る', '', '事前のみ', '岩国錦帯橋空港→羽田と新幹線を比べる'],
    ['レンタカーを予約する（Day2・尾道で半日）', '', '事前のみ', ''],
    ['直島・宮島のフェリー', '', '当日のみ', '直島のフェリーは予約できない'],
    ['平和記念資料館のチケット', '', 'どちらでも', '朝夕の延長時間帯はWEB予約制'],
    ['下瀬美術館の入館方法を確認する', '', '要確認', '']
  ];
  tasks.forEach(function (t, i) {
    saveRow_('tasks', {
      id: i + 1, title: t[0], due: t[1], buy: t[2], assignees: '', status: 'まだ', doneBy: '', doneAt: '',
      link: '', note: t[3], createdAt: now, updatedAt: now, deleted: false
    });
  });
  Logger.log('準備の初期データを入れました（決めること ' + polls.length + ' 件、やること ' + tasks.length + ' 件）。');
}

// 立て替え・精算のシート（見出しと書式）を先に作っておく
function expenseSheetsReady_() {
  table_('votes'); table_('pollOptions'); table_('expenses'); table_('settlements');
}
