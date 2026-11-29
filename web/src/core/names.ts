import { cellToLatLng } from 'h3-js'
import type { FeatureCollection, Point } from 'geojson'
import type { StationData } from './places'

// 지도 이름 층 (화면 다시 잡기 11) — 칸 위에 구 · 동 · 역 이름만. 자리는 이미 받는 자료로 낸다:
// 구 · 동은 그 칸들의 가운데에 가장 가까운 칸(동 모양이 굽어도 이름이 그 동 안에 선다),
// 역은 places/stations.json의 좌표(서울 칸에서 걸어 닿는 역만 — 찾기 목록과 같은 역).
// 역 이름 · 자리는 OpenStreetMap 철도 정차 지점에서 왔다(이동 그래프, ODbL) — 지도는 역 이름을 따로 된 자료로 두고
// 그 자료에 '© OpenStreetMap contributors'를 달아, 역 이름이 보일 때 출처 줄에 나오게 한다(MapView)
// 계획은 브이월드 Hybrid 타일이었지만, 실제 타일(11-29)은 이름 말고도 도로 · 지하철 선과 아주 큰 지명까지 그려
// 칸 색을 덮었다. 그래서 이름만 우리 자료로 그린다

export type NameKind = 'gu' | 'dong' | 'st'

export interface NameProps {
  k: NameKind
  nm: string
  /** 동 번호(dongs.json) — 고른 칸의 동은 따로 크고 진하게. 구 · 역은 −1 */
  d: number
  /** 놓는 차례(작을수록 먼저, 겹치면 먼저 놓인 것이 남는다) — 동은 칸이 많은 곳, 역은 노선이 많은 곳부터 */
  s: number
}

const R = 6378137

/** EPSG:3857 m → [경도, 위도] */
export function toLngLat(x: number, y: number): [number, number] {
  return [((x / R) * 180) / Math.PI, ((2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180) / Math.PI]
}

const round5 = (v: number) => Math.round(v * 1e5) / 1e5

/** 칸들의 가운데에 가장 가까운 칸 — 그 칸 가운데 [경도, 위도] */
function middleCell(is: readonly number[], lng: Float64Array, lat: Float64Array): [number, number] {
  let mx = 0, my = 0
  for (const i of is) {
    mx += lng[i]
    my += lat[i]
  }
  mx /= is.length
  my /= is.length
  let best = is[0], bd = Infinity
  for (const i of is) {
    const d = (lng[i] - mx) ** 2 + (lat[i] - my) ** 2
    if (d < bd) {
      bd = d
      best = i
    }
  }
  return [round5(lng[best]), round5(lat[best])]
}

type Names = FeatureCollection<Point, NameProps>
const point = (k: NameKind, nm: string, coordinates: [number, number], d: number, s: number): Names['features'][number] =>
  ({ type: 'Feature', properties: { k, nm, d, s }, geometry: { type: 'Point', coordinates } })

/**
 * 구 · 동 이름 점 — 그 칸들의 가운데에 가장 가까운 칸.
 * @param h3 칸 번호(cells.json) · dong 칸마다 동 번호(−1 = 없음) · dongs '동|구'
 */
export function placeNames(h3: readonly string[], dong: ArrayLike<number>, dongs: readonly string[]): Names {
  const n = h3.length
  const lng = new Float64Array(n), lat = new Float64Array(n)
  const byDong = new Map<number, number[]>(), byGu = new Map<string, number[]>()
  for (let i = 0; i < n; i++) {
    const [a, b] = cellToLatLng(h3[i])
    lat[i] = a
    lng[i] = b
    const d = dong[i]
    if (d == null || d < 0 || !dongs[d]) continue
    const gu = dongs[d].split('|')[1]
    if (!byDong.has(d)) byDong.set(d, [])
    byDong.get(d)!.push(i)
    if (gu) {
      if (!byGu.has(gu)) byGu.set(gu, [])
      byGu.get(gu)!.push(i)
    }
  }
  const features: Names['features'] = []
  for (const [gu, is] of byGu) features.push(point('gu', gu, middleCell(is, lng, lat), -1, 0))
  for (const [d, is] of byDong) features.push(point('dong', dongs[d].split('|')[0], middleCell(is, lng, lat), d, -is.length))
  return { type: 'FeatureCollection', features }
}

/** 역 이름 점 — 서울 칸에서 걸어 닿는 역만, '…역'. 노선이 많은 역(갈아타는 역)부터 놓는다 */
export function stationNames(st: StationData): Names {
  const lines = new Map<number, number>()
  for (let j = 0; j + 1 < st.sl.length; j += 2) lines.set(st.sl[j], (lines.get(st.sl[j]) ?? 0) + 1)
  const features = st.has.map((j) => {
    const [x, y, nm] = st.st[j]
    const [a, b] = toLngLat(x, y)
    return point('st', `${nm}역`, [round5(a), round5(b)], -1, -(lines.get(j) ?? 1))
  })
  return { type: 'FeatureCollection', features }
}
