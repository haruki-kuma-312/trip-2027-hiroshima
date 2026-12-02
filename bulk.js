/* まとめて発券：貼った文章からリンクを拾う・重複を調べる。画面とは切り離した処理だけ。 */
(function (root) {
  'use strict';

  const MAX_BULK = 30;
  const URL_RE = /https?:\/\/[\x21-\x7e]+/g; // URLに使える半角の文字だけ（日本語の文字・全角の記号・空白で止まる）
  const TRAIL_RE = /[.,;:!?)\]}'"]+$/;

  // 文章からURLをすべて拾う。同じURLは1つにまとめる（最初に出てきた位置を残す）。
  // それぞれに「店名のヒント」を付ける：[同じ行のURLより前, 直前の行, 直後の行]
  function extractUrls(text) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    const seen = new Set();
    const items = [];
    lines.forEach((line, li) => {
      URL_RE.lastIndex = 0;
      let m;
      while ((m = URL_RE.exec(line))) {
        const url = m[0].replace(TRAIL_RE, '');
        if (!/^https?:\/\/[^/\s]+\.[^/\s]+/i.test(url)) continue;
        const key = urlKey(url);
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({ url, hints: [line.slice(0, m.index), nearLine(lines, li, -1), nearLine(lines, li, 1)] });
      }
    });
    return { items, total: items.length, tooMany: items.length > MAX_BULK };
  }

  // 空行を飛ばして、いちばん近い行を返す。
  // 直後の行は、そのすぐ次の行がURLなら「次のリンクの店名」なので、使わない
  function nearLine(lines, from, step) {
    for (let i = from + step; i >= 0 && i < lines.length; i += step) {
      const s = lines[i].trim();
      if (!s) continue;
      if (step > 0 && i + 1 < lines.length && /https?:\/\//.test(lines[i + 1])) return '';
      return s;
    }
    return '';
  }

  // URLの比べ方：# 以降と、末尾の / をそろえる
  function urlKey(u) {
    return String(u || '').trim().replace(/#.*$/, '').replace(/\/+$/, '').toLowerCase();
  }

  // 店名の比べ方：空白と記号を除いて、全角半角・大文字小文字をそろえる
  function normName(s) {
    return String(s || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
  }

  // すでにある切符と同じか：mapUrl・sourceUrl が同じ、または店名が同じ。同じなら、その切符を返す
  function findExisting(places, row) {
    const uk = urlKey(row.url);
    const nk = normName(row.name);
    return (places || []).find((p) => {
      if (uk && (urlKey(p.mapUrl) === uk || urlKey(p.sourceUrl) === uk)) return true;
      return !!nk && normName(p.name) === nk;
    }) || null;
  }

  const api = { MAX_BULK, extractUrls, urlKey, normName, findExisting };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TripBulk = api;
})(typeof window !== 'undefined' ? window : globalThis);
