#!/usr/bin/env python3
"""デフォルメ地図のデータを作る。
元データ：地球地図日本（国土地理院）の都道府県境の GeoJSON
  https://github.com/dataofjapan/land （japan.geojson）
使い方：  python3 dev/build-map.py <元の japan.geojson> data/japan-simple.json
瀬戸内まわりは細かく残し、それ以外は大きく間引く。小さな島は面積で落とす（旅行先の島は残る）。
"""
import json, sys, math

CORE = {24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 44}  # 近畿・中国・四国・九州北部
SHORT = lambda n: n.rstrip('県府都') if n not in ('北海道',) else n

def dp(points, tol):
    # Douglas-Peucker（反復版）。点は [lon, lat]
    n = len(points)
    if n < 3: return points
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    t2 = tol * tol
    while stack:
        a, b = stack.pop()
        ax, ay = points[a]; bx, by = points[b]
        dx, dy = bx - ax, by - ay
        L = dx * dx + dy * dy
        best, idx = -1.0, -1
        for i in range(a + 1, b):
            px, py = points[i]
            if L == 0:
                d = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L))
                d = (px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2
            if d > best: best, idx = d, i
        if best > t2 and idx > 0:
            keep[idx] = True
            stack.append((a, idx)); stack.append((idx, b))
    return [p for p, k in zip(points, keep) if k]

def area(ring):
    s = 0.0
    for i in range(len(ring) - 1):
        s += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
    return abs(s) / 2

def main(src, dst):
    d = json.load(open(src, encoding='utf-8'))
    feats = []
    total = 0
    for f in d['features']:
        pid = f['properties']['id']
        core = pid in CORE
        tol, min_area = (0.004, 0.00025) if core else (0.03, 0.02)
        g = f['geometry']
        polys = g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]
        out = []
        for poly in polys:
            outer = poly[0]
            if area(outer) < min_area: continue
            ring = dp(outer, tol)
            if len(ring) < 4: continue
            ring = [[round(x, 3), round(y, 3)] for x, y in ring]
            out.append([ring])  # 穴（湖など）は捨てる
            total += len(ring)
        if not out: continue
        feats.append({'type': 'Feature', 'properties': {'id': pid, 'name': SHORT(f['properties']['nam_ja'])},
                      'geometry': {'type': 'MultiPolygon', 'coordinates': out}})
    json.dump({'type': 'FeatureCollection', 'features': feats}, open(dst, 'w', encoding='utf-8'),
              ensure_ascii=False, separators=(',', ':'))
    print('features', len(feats), 'points', total)

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
