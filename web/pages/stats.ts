// 요약 쪽 — 동 · 동 × 업종 숫자. 셈과 말은 앱의 core/ 함수를 그대로 쓴다(같은 값 · 같은 문장).
// 정한 규칙은 아래 주석에 — 바꾸면 tests/pages.test.ts가 자료에서 따로 셈한 값과 어긋난다
import { rowOf } from '../src/core/check'
import type { Industry } from '../src/core/data'
import { levelClass, toPct } from '../src/core/level'
import { type MixView, mixRow, mixSeoul, mixView } from '../src/core/mix'
import { nearestCell } from '../src/core/places'
import { cellCenters } from '../src/core/grid'
import { type PlaceType, placeType, quantile, siteCuts } from '../src/core/site'
import { type All, type BeInd, type Dong, type EntryCells, type MixFile, dense } from './data'

export interface Ctx {
  a: All
  dongs: Dong[]
  ofCell: Int32Array
  /** 이웃 동 번호 (칸이 맞닿은 동) */
  nbDongs: number[][]
  /** 동 안의 역 이름 (역에 가장 가까운 칸이 그 동 칸) */
  stations: { nm: string; x: number; y: number; cell: number }[][]
  centers: { x: Float64Array; y: Float64Array }
  n300Sorted: Float64Array
  cuts: ReturnType<typeof siteCuts>
  /** 업종(칠하는 34)마다 칸 가게 수 · 칸 값 */
  ind: Map<string, IndPart>
}

export interface IndPart {
  m: Industry
  /** 지도로 보낼 때 쓸 상가정보 소분류 코드 — 여러 코드를 묶은 업종은 서울 가게가 가장 많은 코드 */
  kind: string
  cnt: Int32Array
  v: (number | null)[]
  be: BeInd | null
  S: Map<number, number[]>
  D: Map<number, number[]>
  mix: MixFile | null
  entry: { o: Int32Array; k: Int32Array } | null
  /** 동마다 가게 수 */
  byDong: Int32Array
  /** 가게 수 순위 — 동 번호 → 1부터 (같으면 같은 순위) */
  rank: Int32Array
}

export function buildCtx(a: All, dongs: Dong[], ofCell: Int32Array): Ctx {
  const n = a.cells.h3.length
  const nbSets = dongs.map(() => new Set<number>())
  for (let i = 0; i < n; i++) {
    const d = ofCell[i]
    if (d < 0) continue
    for (let j = 0; j < 6; j++) {
      const q = a.nb[i * 6 + j]
      if (q >= 0 && ofCell[q] >= 0 && ofCell[q] !== d) nbSets[d].add(ofCell[q])
    }
  }
  const centers = cellCenters(a.cells.h3)
  const stations: Ctx['stations'] = dongs.map(() => [])
  for (const j of a.st.has) {
    const [x, y, nm] = a.st.st[j]
    const near = nearestCell(centers, x, y)
    if (near.i >= 0 && near.d <= 400 && ofCell[near.i] >= 0) stations[ofCell[near.i]].push({ nm, x, y, cell: near.i })
  }
  const kindN = new Map(a.kinds.kinds.map((k) => [k.c, k.n]))
  const entrySet = new Set(a.entry.ind.map((e) => e.k))
  const ind = new Map<string, IndPart>()
  for (const m of a.inds) {
    if (!m.paint) continue
    const cnt = new Int32Array(n)
    for (const c of m.codes) {
      if (!a.has(`kinds/cnt/${c}.json`)) continue
      const d = dense(a.read<number[]>(`kinds/cnt/${c}.json`), n)
      for (let i = 0; i < n; i++) cnt[i] += d[i]
    }
    const kind = [...m.codes].sort((x, y) => (kindN.get(y) ?? 0) - (kindN.get(x) ?? 0))[0]
    const be = a.be.ind.find((b) => b.k === m.k) ?? null
    const rows = be && a.has(`be/ind/${m.k}.json`) ? a.read<{ S: number[][]; D: number[][] }>(`be/ind/${m.k}.json`) : null
    const mix = be && a.has(`be/mix/${m.k}.json`) ? a.read<MixFile>(`be/mix/${m.k}.json`) : null
    // 새 가게 — 한 코드짜리 업종만 (묶은 업종은 코드마다 따로라 시제품에서는 뺀다)
    let entry: IndPart['entry'] = null
    if (m.codes.length === 1 && entrySet.has(m.codes[0])) {
      const e = a.read<EntryCells>(`entry/${m.codes[0]}.json`)
      entry = { o: dense(e.O, n, 3, 1), k: dense(e.K, n, 2, 1) }
    }
    const byDong = new Int32Array(dongs.length)
    for (let i = 0; i < n; i++) if (ofCell[i] >= 0) byDong[ofCell[i]] += cnt[i]
    const order = [...byDong.keys()].sort((x, y) => byDong[y] - byDong[x])
    const rank = new Int32Array(dongs.length)
    order.forEach((d, r) => { rank[d] = r > 0 && byDong[order[r - 1]] === byDong[d] ? rank[order[r - 1]] : r + 1 })
    ind.set(m.k, {
      m, kind, cnt, v: a.read<{ v: (number | null)[] }>(`ind/${m.k}.json`).v, be,
      S: new Map((rows?.S ?? []).map((r) => [r[0], r])), D: new Map((rows?.D ?? []).map((r) => [r[0], r])),
      mix, entry, byDong, rank,
    })
  }
  return {
    a, dongs, ofCell, nbDongs: nbSets.map((s) => [...s]), stations, centers,
    n300Sorted: Float64Array.from(a.cells.n300).sort(), cuts: siteCuts(a.cells.n300, a.site.tilt), ind,
  }
}

export interface RecRow {
  level: '상권' | '행정동'
  where: string
  /** 가게당 월매출(만 원) · 가게 수 */
  v: number
  n: number
  /** 이 동 칸 가운데 그 지역에 든 칸 수 */
  cells: number
  idx: number
  /** 서울 가게 분포의 아래 5%보다 낮거나 위 5%보다 높은 값 — 가게 수와 카드 결제 집계가 어긋났을 수 있어 머리 숫자로 쓰지 않는다 */
  out: boolean
}

export interface PairStat {
  dong: Dong
  d: number
  p: IndPart
  n: number
  rank: number
  /** 칸마다 가게 수 · 매출 수준(% 또는 null) — dong.cells 순서 */
  perCell: { i: number; n: number; pct: number | null; cls: number }[]
  painted: number
  /** 단계별 칸 수 (0~6) */
  cls: number[]
  hi: number
  mid: number
  lo: number
  /** 칠한 칸의 가운데 값(%) */
  medPct: number | null
  rec: RecRow[]
  recDong: RecRow[]
  mix: MixView | null
  entry: { o: number; k: number } | null
  /** 가게가 가장 많은 칸 — [지도에서 보기]가 여는 칸 */
  topCell: number
  /** 머리에 쓴 지역(상권 · 행정동) 안에 든 이 동 칸들의 매출 수준 가운데 값(%) — 기록과 추정을 같은 자리끼리 견준다 */
  headEst: number | null
}

/** 머리에 쓸 가게당 월매출 — 이 동 칸을 2개 이상 덮는 상권 가운데 이 업종 가게가 가장 많은 곳(없으면 한 칸 걸친 상권 · 행정동). 끝값과 가게 5곳 미만은 건너뛴다 */
export function headRec(s: { rec: RecRow[]; recDong: RecRow[] }): RecRow | null {
  return [...s.rec, ...s.recDong].find((r) => !r.out && r.n >= 5) ?? null
}

function median(xs: number[]): number | null {
  if (!xs.length) return null
  const s = Float64Array.from(xs).sort()
  return quantile(s, 0.5)
}

export function pairStat(c: Ctx, d: number, k: string): PairStat {
  const p = c.ind.get(k)!, dong = c.dongs[d], a = c.a
  const perCell = dong.cells.map((i) => {
    const pct = toPct(p.v[i])
    return { i, n: p.cnt[i], pct, cls: levelClass(pct) }
  })
  const cls = [0, 0, 0, 0, 0, 0, 0]
  for (const x of perCell) if (x.cls >= 0) cls[x.cls]++
  const painted = perCell.filter((x) => x.cls >= 0).length
  const qs = a.be.meta.qs, q = p.be?.q ?? []
  const lo = (q[qs.indexOf(0.05)] ?? -Infinity) / 10, hi = (q[qs.indexOf(0.95)] ?? Infinity) / 10
  const tally = (ix: ArrayLike<number>, rows: Map<number, number[]>, names: readonly string[], level: RecRow['level']): RecRow[] => {
    const cnt = new Map<number, number>()
    for (const i of dong.cells) {
      const s = ix[i] ?? -1
      if (s >= 0) cnt.set(s, (cnt.get(s) ?? 0) + 1)
    }
    const out: RecRow[] = []
    for (const [s, cells] of cnt) {
      const r = rowOf(rows.get(s))
      if (r) out.push({ level, where: names[s], v: r.sales, n: r.n, cells, idx: s, out: r.sales < lo || r.sales > hi })
    }
    // 차례 — 이 동 칸을 2개 이상 덮는 곳 먼저, 그 안에서는 이 업종 가게가 많은 순 (매출 금액으로 고르지 않는다)
    return out.sort((x, y) => Number(x.cells < 2) - Number(y.cells < 2) || y.n - x.n || y.cells - x.cells)
  }
  const rec = tally(a.beCells.c2s, p.S, a.bePlaces.sang.nm, '상권')
  // 행정동 줄은 이 동 칸의 15% 이상(적어도 2칸)을 덮는 곳만 — 귀퉁이 한두 칸이 걸친 이웃 동은 뺀다
  const minCells = Math.max(2, Math.ceil(dong.cells.length * 0.15))
  const recDong = tally(a.beCells.c2d, p.D, a.bePlaces.dong.nm, '행정동').filter((r) => r.cells >= minCells || dong.cells.length < 4)
  // 손님 구성 — 머리에 쓴 가게당 월매출과 같은 지역
  let mix: MixView | null = null
  const top = headRec({ rec, recDong })
  if (top && p.mix && p.be) {
    const r = (top.level === '상권' ? p.mix.S : p.mix.D).find((x) => x[0] === top.idx)
    if (r) mix = mixView(mixRow(r), p.mix.seoul ? mixSeoul(p.mix.seoul) : null, p.be.codes.length > 1 ? `'${p.be.nm}'` : p.m.nm, top.level, top.where, p.mix.year)
  }
  let entry: PairStat['entry'] = null
  if (p.entry) {
    let o = 0, kk = 0
    for (const i of dong.cells) {
      o += p.entry.o[i]
      kk += p.entry.k[i]
    }
    entry = { o, k: kk }
  }
  let headEst: number | null = null
  if (top) {
    const ix = top.level === '상권' ? a.beCells.c2s : a.beCells.c2d
    headEst = median(perCell.filter((x) => x.pct != null && ix[x.i] === top.idx).map((x) => x.pct!))
  }
  const best = [...perCell].sort((x, y) => y.n - x.n || (y.pct ?? -1e9) - (x.pct ?? -1e9))[0]
  return {
    dong, d, p, n: p.byDong[d], rank: p.rank[d], perCell, painted, cls,
    hi: cls[4] + cls[5] + cls[6], mid: cls[3], lo: cls[0] + cls[1] + cls[2],
    medPct: median(perCell.filter((x) => x.pct != null).map((x) => x.pct!)),
    rec, recDong, mix, entry, topCell: best.i, headEst,
  }
}

export interface DongStat {
  dong: Dong
  d: number
  /** 반경 300m 가게 수 — 칸의 가운데 값과 서울 칸 가운데 위쪽 몫 */
  n300Med: number
  n300Up: number
  types: [PlaceType, number][]
  /** 칠하는 업종 — 가게 많은 순 */
  inds: PairStat[]
  reb: { name: string; v: number; cells: number }[]
  sang: { nm: string; cells: number }[]
}

export function dongStat(c: Ctx, d: number, minShops = 10): DongStat {
  const dong = c.dongs[d], a = c.a
  const ns = dong.cells.map((i) => a.cells.n300[i])
  const med = median(ns) ?? 0
  let above = 0
  for (const v of c.n300Sorted) if (v > med) above++
  const tc = new Map<PlaceType, number>()
  for (const i of dong.cells) {
    const t = placeType(a.cells.n300[i], a.site.tilt[i], c.cuts)
    tc.set(t, (tc.get(t) ?? 0) + 1)
  }
  const rebCnt = new Map<number, number>()
  for (const i of dong.cells) {
    const r = a.reb.cell[i]
    if (r >= 0 && a.reb.rents[r].v['대표1층'] != null) rebCnt.set(r, (rebCnt.get(r) ?? 0) + 1)
  }
  const sangCnt = new Map<number, number>()
  for (const i of dong.cells) {
    const s = a.beCells.c2s[i] ?? -1
    if (s >= 0) sangCnt.set(s, (sangCnt.get(s) ?? 0) + 1)
  }
  const inds = [...c.ind.keys()].map((k) => pairStat(c, d, k)).filter((s) => s.n >= minShops).sort((x, y) => y.n - x.n)
  return {
    dong, d, n300Med: med, n300Up: above / c.n300Sorted.length,
    types: [...tc].sort((x, y) => y[1] - x[1]),
    inds,
    reb: [...rebCnt].map(([r, cells]) => ({ name: a.reb.rents[r].n, v: a.reb.rents[r].v['대표1층']!, cells })).sort((x, y) => y.cells - x.cells),
    sang: [...sangCnt].map(([s, cells]) => ({ nm: a.bePlaces.sang.nm[s], cells })).sort((x, y) => y.cells - x.cells),
  }
}
