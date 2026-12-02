// 開発用：外のページ（Googleマップの短縮リンク・食べログ）の代わり。テストとモックサーバーが使う。
// 店名・住所・座標は、実在の店とは関係のないダミー。形だけ本物（食べログの JSON-LD と og:title）に合わせてある。

const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
const page = (title, ldObj) => `<html><head><meta property="og:title" content="${title}">${ldObj ? ld(ldObj) : ''}</head><body></body></html>`;
const shop = (name, addr, geo) => ({
  '@context': 'https://schema.org', '@type': 'Restaurant', name,
  address: { '@type': 'PostalAddress', streetAddress: addr[2], addressLocality: addr[1], addressRegion: addr[0], addressCountry: 'JP' },
  ...(geo ? { geo: { '@type': 'GeoCoordinates', latitude: geo[0], longitude: geo[1] } } : {})
});

const T = 'https://tabelog.com/hiroshima/A3401/A340101/';
export const LINKS = {
  tabelogGeo: T + '34000001/',          // 座標つき
  tabelogAddr: T + '34000002/',         // 住所だけ（住所から座標を探す）
  tabelogOgOnly: T + '34000003/',       // og:title だけ
  tabelogMissing: T + '34000004/',      // 404
  tabelogMoved: T + '34000005/',        // 301 → tabelogGeo
  tabelogEvil: T + '34000006/',         // 301 → 別のサイト（追わない）
  googleShort: 'https://maps.app.goo.gl/AbCd1234',                                   // 302 → /place/店名/@座標
  googlePlace: 'https://www.google.com/maps/place/Okonomi+Dummy/@34.3915,132.4523,17z',
  googleNameOnly: 'https://www.google.com/maps/place/%E4%B8%8B%E7%80%AC%E7%BE%8E%E8%A1%93%E9%A4%A8',  // 座標なし：店名から探す
  googleBare: 'https://www.google.com/maps/@34.2,132.3,15z',                         // 座標だけ（店名なし）
  instagram: 'https://www.instagram.com/p/DUMMYpost1/',
  hotpepper: 'https://www.hotpepper.jp/strJ000000001/'
};

const PAGES = {
  [LINKS.tabelogGeo]: { code: 200, body: page('広島ダミー焼 ひろちゃん  (広島駅/お好み焼き)', shop('広島ダミー焼 ひろちゃん ', ['広島県', '広島市南区', '松原町1-1'], [34.3977, 132.4757])) },
  [LINKS.tabelogAddr]: { code: 200, body: page('牡蠣ダミー みなと  (紙屋町西/牡蠣)', shop('牡蠣ダミー みなと', ['広島県', '広島市中区', '流川町9-9 ダミービル 2F'])) },
  [LINKS.tabelogOgOnly]: { code: 200, body: page('ラーメン ダミー屋  (宮島口/ラーメン)') },
  [LINKS.tabelogMissing]: { code: 404, body: '' },
  [LINKS.tabelogMoved]: { code: 301, headers: { Location: LINKS.tabelogGeo } },
  [LINKS.tabelogEvil]: { code: 301, headers: { Location: 'https://evil.example/steal' } },
  [LINKS.googleShort]: { code: 302, headers: { Location: 'https://www.google.com/maps/place/%E5%8E%B3%E5%B3%B6%E7%A5%9E%E7%A4%BE/@34.2959,132.3199,17z/data=!3m1' } }
};

export const calls = [];
export function fakeFetch(url) {
  calls.push(url);
  return PAGES[url] || { code: 404, headers: {}, body: '' };
}

// 地名 → 座標（本物は Maps サービス）。住所の一部が一致すれば返す
export const GEO = {
  '厳島神社': [34.2959, 132.3199], '下瀬美術館': [34.2252, 132.2345], '尾道駅': [34.4046, 133.195],
  '直島': [34.4577, 133.9945], '地中美術館': [34.4476, 133.9971], '淡路島': [34.35, 134.85],
  'しまなみ海道': [34.26, 133.12], '大鳴門橋': [34.2395, 134.6544], '多々羅大橋': [34.2573, 133.0977],
  '原爆ドーム': [34.39553, 132.45355], '広島平和記念資料館': [34.39145, 132.45233],
  '広島平和記念公園': [34.39284, 132.4524], '平和記念公園': [34.39284, 132.4524],
  '倉敷美観地区': [34.5961, 133.7726], '柳井': [33.9631, 132.1019],
  '流川町9-9': [34.3952, 132.4608]
};
export const geocode = (q) => {
  const key = Object.keys(GEO).find((k) => String(q).includes(k));
  return key ? { lat: GEO[key][0], lng: GEO[key][1] } : null;
};
