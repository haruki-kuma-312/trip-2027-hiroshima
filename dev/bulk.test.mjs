// まとめて発券のテスト：リンクの読み取り（GAS）・まとめて作る（GAS）・文章からリンクを拾う（画面側）
//   node dev/bulk.test.mjs
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGas } from './fake-gas.mjs';
import { LINKS, fakeFetch, calls, geocode } from './fixtures.mjs';

const require = createRequire(import.meta.url);
const B = require(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bulk.js'));

let fails = 0;
const t = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : '\n   got  ' + JSON.stringify(got) + '\n   want ' + JSON.stringify(want));
};

const PASS = 'bulk-test-pass';
const gas = createGas({ passcode: PASS, geocode, fetch: fakeFetch });
const call = (action, extra = {}) => gas.post({ action, passcode: PASS, ...extra });
const parse = (url, hints = []) => call('parseLink', { url, hints });
const pick = (r) => ({ kind: r.kind, name: r.name, from: r.nameFrom, pin: r.pinSource, ll: r.lat === null ? null : [r.lat, r.lng], reason: r.reason });

// ── リンクの読み取り（GAS） ──
t('合言葉なしでは読めない', gas.post({ action: 'parseLink', url: LINKS.tabelogGeo }).error, 'bad_passcode');
t('URLでないものは断る', parse('javascript:alert(1)').error, 'bad_url');
t('URLでないものは断る（文字）', parse('お好み焼き').error, 'bad_url');
t('食べログ：座標つき', pick(parse(LINKS.tabelogGeo)), { kind: 'tabelog', name: '広島ダミー焼 ひろちゃん', from: 'page', pin: 'link', ll: [34.3977, 132.4757], reason: '' });
t('食べログ：住所から座標', pick(parse(LINKS.tabelogAddr)), { kind: 'tabelog', name: '牡蠣ダミー みなと', from: 'page', pin: 'geocode', ll: [34.3952, 132.4608], reason: '' });
t('食べログ：og:title だけ（駅/ジャンルは除く）', pick(parse(LINKS.tabelogOgOnly)), { kind: 'tabelog', name: 'ラーメン ダミー屋', from: 'page', pin: 'none', ll: null, reason: '' });
t('食べログ：同じサイトの転送は追う', pick(parse(LINKS.tabelogMoved)).name, '広島ダミー焼 ひろちゃん');
t('食べログ：読めない（404）→ 理由、店名は前後の行から', pick(parse(LINKS.tabelogMissing, ['', '山の上ダミー食堂 - 広島/定食 [食べログ]', ''])),
  { kind: 'tabelog', name: '山の上ダミー食堂', from: 'text', pin: 'none', ll: null, reason: 'ページを読めませんでした。店名だけ入れて発券できます' });
t('食べログ：読めない、ヒントもない → 理由は「読めませんでした」', parse(LINKS.tabelogMissing, []).reason, 'ページを読めませんでした。店名だけ入れて発券できます');
t('食べログ：別のサイトへの転送は追わない', [pick(parse(LINKS.tabelogEvil)).name, calls.some((u) => u.includes('evil.example'))], ['', false]);
t('Googleマップ：短縮リンク（店名は /place/ から）', pick(parse(LINKS.googleShort)), { kind: 'google', name: '厳島神社', from: 'link', pin: 'link', ll: [34.2959, 132.3199], reason: '' });
t('Googleマップ：/place/ と座標', pick(parse(LINKS.googlePlace)), { kind: 'google', name: 'Okonomi Dummy', from: 'link', pin: 'link', ll: [34.3915, 132.4523], reason: '' });
t('Googleマップ：座標なし、店名から探す', pick(parse(LINKS.googleNameOnly)), { kind: 'google', name: '下瀬美術館', from: 'link', pin: 'geocode', ll: [34.2252, 132.2345], reason: '' });
t('Googleマップ：座標だけ（店名は前の行から）', pick(parse(LINKS.googleBare, ['', 'ダミー展望台', ''])), { kind: 'google', name: 'ダミー展望台', from: 'text', pin: 'link', ll: [34.2, 132.3], reason: '' });
t('その他：店名がなければ空欄で「入れてください」', pick(parse(LINKS.instagram)), { kind: 'other', name: '', from: '', pin: 'none', ll: null, reason: '店名を入れてください' });
t('その他：前後の行から店名', pick(parse(LINKS.hotpepper, ['居酒屋ダミー 本店', '', ''])), { kind: 'other', name: '居酒屋ダミー 本店', from: 'text', pin: 'none', ll: null, reason: '' });
t('その他のサイトは取りにいかない', calls.some((u) => /instagram|hotpepper/.test(u)), false);
t('Googleマップ以外のgoogle.comは「その他」', gas.run("linkKind_('https://www.google.com/search?q=x')"), 'other');
t('goo.gl/maps はGoogleマップ', gas.run("linkKind_('https://goo.gl/maps/AbC')"), 'google');
t('食べログのサブドメイン', gas.run("linkKind_('https://s.tabelog.com/hiroshima/A1/')"), 'tabelog');
t('似た名前のサイトは食べログではない', gas.run("linkKind_('https://tabelog.com.evil.example/x')"), 'other');
t('resolveLink（既存）は店名も返す', call('resolveLink', { url: LINKS.googleShort }).name, '厳島神社');

// ── 店名の候補 ──
const cand = (h) => gas.run('candidateName_(' + JSON.stringify(h) + ')');
t('候補：「 - 」と「[食べログ]」より前', cand(['', '広島ダミー焼 ひろちゃん - 広島/お好み焼き [食べログ]', '']), '広島ダミー焼 ひろちゃん');
t('候補：（駅/ジャンル）は除く', cand(['', '', '牡蠣ダミー みなと (紙屋町西/牡蠣)']), '牡蠣ダミー みなと');
t('候補：LINEの「時刻 送信者 本文」', cand(['12:34 ゆーじ 酒場ダミー', '', '']), '酒場ダミー');
t('候補：文章（！？。で終わる）は店名にしない', cand(['12:34 てつ ここ行きたい！', '', '']), '');
t('候補：日付だけの行は飛ばして次の行', cand(['', '2026/12/01(火)', 'ダミー茶屋']), 'ダミー茶屋');
t('候補：スタンプ・写真は飛ばす', cand(['', '写真を送信しました', '']), '');
t('候補：長すぎる行は飛ばす', cand(['', 'あ'.repeat(41), '']), '');
t('候補：【】で囲まれた名前', cand(['', '【ダミー寿司】', '']), 'ダミー寿司');
t('候補：URLだけの行は空', cand(['', 'https://example.com/x', '']), '');
t('候補：「12:40 てつ」だけの行（送信者の見出し）は飛ばす', cand(['', '12:40 てつ', '居酒屋ダミー 本店']), '居酒屋ダミー 本店');
t('候補：送信者の名前だけの行は飛ばす', cand(['', 'ばやし', '']), '');
t('候補：ヒントなし', cand([]), '');
t('候補：配列でなければ空', cand(null), '');

// ── まとめて作る（GAS） ──
t('まとめて：空は断る', call('createMany', { places: [] }).error, 'invalid');
t('まとめて：31件は断る', call('createMany', { places: Array.from({ length: 31 }, (_, i) => ({ name: 'n' + i, proposer: 'てつ' })) }).error, 'too_many');
t('まとめて：30件はよい', call('createMany', { places: Array.from({ length: 30 }, (_, i) => ({ name: '一括' + i, proposer: 'てつ' })) }).results.filter((r) => r.ok).length, 30);
{
  const before = call('list').places.length;
  const r = call('createMany', { places: [
    { name: '広島ダミー焼 ひろちゃん', category: '飲食', proposer: 'いわき', sourceUrl: LINKS.tabelogGeo, lat: 34.3977, lng: 132.4757, pinSource: 'link' },
    { name: '', category: '飲食', proposer: 'いわき' },
    { name: '提案者が変', category: '飲食', proposer: '知らない人' },
    { name: 'ダミー展望台', category: '知らない分類', proposer: 'いわき', sourceUrl: 'javascript:alert(1)' },
    { name: '厳島神社', category: '神社・寺', proposer: 'いわき', mapUrl: LINKS.googleShort, sourceUrl: LINKS.googleShort, lat: 34.2959, lng: 132.3199, pinSource: 'link' }
  ] });
  t('まとめて：通ったものだけ作り、通らなかった行は理由つき', r.results.map((x) => (x.ok ? 'ok' : x.error)), ['ok', '場所名を入れてください', '提案者が正しくありません', '元のリンクが正しくありません', 'ok']);
  const list = call('list').places;
  t('まとめて：増えたのは2件', list.length - before, 2);
  const a = list.find((p) => p.name === '広島ダミー焼 ひろちゃん');
  t('まとめて：sourceUrl・座標・提案者を保存', [a.sourceUrl, a.lat, a.pinSource, a.proposer], [LINKS.tabelogGeo, 34.3977, 'link', 'いわき']);
  const ids = list.map((p) => p.id);
  t('まとめて：番号が重ならない', new Set(ids).size, ids.length);
  t('まとめて：番号は続き番号', [r.results[0].place.id + 1 === r.results[4].place.id], [true]);
  t('一覧のすべての切符に sourceUrl がある', list.every((p) => typeof p.sourceUrl === 'string'), true);
}

// ── sourceUrl の更新・古いシートの列追加 ──
{
  const id = call('list').places[0].id;
  t('sourceUrl を更新できる', call('update', { id, changes: { sourceUrl: 'https://tabelog.com/x/' } }).place.sourceUrl, 'https://tabelog.com/x/');
  t('sourceUrl が http でないと断る', call('update', { id, changes: { sourceUrl: 'javascript:alert(1)' } }).error, 'invalid');
  t('sourceUrl を空にできる', call('update', { id, changes: { sourceUrl: '' } }).place.sourceUrl, '');
  t('1件ずつの発券でも sourceUrl を保存', call('create', { place: { name: '一件ずつ', proposer: 'てつ', sourceUrl: 'https://tabelog.com/y/' } }).place.sourceUrl, 'https://tabelog.com/y/');
}
{
  // 列が13の古いシート（sourceUrl がない）でも、そのまま使えて、列が自動で増える
  const old = createGas({ passcode: PASS });
  const sh = old.ctx.SpreadsheetApp.getActiveSpreadsheet().insertSheet('places');
  sh.getRange(1, 1, 1, 13).setValues([['id', 'name', 'category', 'proposer', 'mapUrl', 'lat', 'lng', 'pinSource', 'budget', 'note', 'createdAt', 'updatedAt', 'deleted']]);
  sh.getRange(2, 1, 1, 13).setValues([[1, '旧シートの店', '飲食', '全員', 'https://maps.app.goo.gl/old', 34.1, 132.1, 'link', '', 'メモ', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', false]]);
  const r = old.post({ action: 'list', passcode: PASS });
  t('古いシート：読める・元の値はそのまま', [r.places[0].name, r.places[0].mapUrl, r.places[0].lat, r.places[0].sourceUrl], ['旧シートの店', 'https://maps.app.goo.gl/old', 34.1, '']);
  t('古いシート：見出しに sourceUrl が増える', sh.getRange(1, 14).getValue(), 'sourceUrl');
  t('古いシート：元の行は壊れない', [sh.getRange(2, 2).getValue(), sh.getRange(2, 13).getValue()], ['旧シートの店', false]);
  const c = old.post({ action: 'create', passcode: PASS, place: { name: '新しい店', proposer: 'てつ', sourceUrl: 'https://tabelog.com/z/' } });
  t('古いシート：続けて発券できる', [c.place.id, c.place.sourceUrl], [2, 'https://tabelog.com/z/']);
}

// ── 文章からリンクを拾う（画面側） ──
{
  const text = [
    '2026/12/01(火)',
    '12:30 ゆーじ',
    '広島ダミー焼 ひろちゃん - 広島/お好み焼き [食べログ]',
    'https://tabelog.com/hiroshima/A3401/A340101/34000001/',
    '12:31 てつ ここ！ https://maps.app.goo.gl/AbCd1234 絶対行きたい',
    '',
    '',
    'https://tabelog.com/hiroshima/A3401/A340101/34000001/#reviews',
    '（https://www.instagram.com/p/DUMMYpost1/）',
    'ざっと見て https://www.hotpepper.jp/strJ000000001/、あとで',
    'リンクなしの行'
  ].join('\n');
  const r = B.extractUrls(text);
  t('拾う：同じURLは1つ（#以降は無視）', r.items.map((i) => i.url), [
    'https://tabelog.com/hiroshima/A3401/A340101/34000001/',
    'https://maps.app.goo.gl/AbCd1234',
    'https://www.instagram.com/p/DUMMYpost1/',
    'https://www.hotpepper.jp/strJ000000001/'
  ]);
  t('拾う：（ ）・読点で終わるURL', [r.items[2].url.endsWith('/'), r.items[3].url.endsWith('/')], [true, true]);
  t('拾う：ヒント（前の行・次の行）', r.items[0].hints, ['', '広島ダミー焼 ひろちゃん - 広島/お好み焼き [食べログ]', '12:31 てつ ここ！ https://maps.app.goo.gl/AbCd1234 絶対行きたい']);
  t('拾う：ヒント（同じ行の前）', r.items[1].hints[0], '12:31 てつ ここ！ ');
  t('拾う：件数と上限', [r.total, r.tooMany], [4, false]);
  {
    const r2 = B.extractUrls(['12:40 てつ', 'https://www.instagram.com/p/A/', 'ダミー居酒屋', 'https://www.hotpepper.jp/B/', '', 'ダミー展望台', '', 'https://example.com/C/', 'タイトルC'].join('\n'));
    t('拾う：直後の行が、すぐ次のリンクの店名なら使わない（空行をはさめば使う）', r2.items.map((i) => i.hints[2]), ['', 'ダミー展望台', 'タイトルC']);
    t('拾う：前の行は使う', r2.items[1].hints, ['', 'ダミー居酒屋', 'ダミー展望台']);
  }
  t('拾う：31件は多すぎ', B.extractUrls(Array.from({ length: 31 }, (_, i) => 'https://example.com/' + i).join('\n')).tooMany, true);
  t('拾う：30件はよい', B.extractUrls(Array.from({ length: 30 }, (_, i) => 'https://example.com/' + i).join('\n')).tooMany, false);
  t('拾う：何もない文章', B.extractUrls('こんにちは\nよろしく').total, 0);
  t('拾う：空', B.extractUrls('').total, 0);
}

// ── 重複 ──
{
  const places = [
    { id: 1, name: '広島 お好み焼き（ひろちゃん）', mapUrl: '', sourceUrl: '' },
    { id: 2, name: '厳島神社', mapUrl: 'https://maps.app.goo.gl/AbCd1234', sourceUrl: '' },
    { id: 3, name: '牡蠣小屋', mapUrl: '', sourceUrl: 'https://tabelog.com/x/1/' }
  ];
  t('重複：店名が同じ（空白・記号・全角半角を除く）', B.findExisting(places, { url: 'https://a.example/1', name: '広島お好み焼き ひろちゃん' })?.id, 1);
  t('重複：mapUrl が同じ（末尾の/・#は無視）', B.findExisting(places, { url: 'https://maps.app.goo.gl/AbCd1234/#x', name: '別の名前' })?.id, 2);
  t('重複：sourceUrl が同じ', B.findExisting(places, { url: 'https://tabelog.com/x/1', name: '' })?.id, 3);
  t('重複：どれにも当たらない', B.findExisting(places, { url: 'https://a.example/9', name: '新しい店' }), null);
  t('重複：店名が空なら、店名では当てない', B.findExisting(places, { url: 'https://a.example/9', name: '' }), null);
  t('店名の正規化', [B.normName('ＡＢＣ　Ｃａｆé！'), B.normName('')], ['abccafé', '']);
}

console.log(fails ? `\n${fails} 件失敗` : '\nすべて成功');
process.exit(fails ? 1 : 0);
