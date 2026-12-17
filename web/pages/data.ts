/// <reference types="node" />
// 요약 쪽(검색에서 들어오는 문) — 자료 읽기와 동 묶기.
// 재료는 모두 이미 공개된 public/data/<판>/ 파일이다 — 원자료 · 열쇠 없이 빌드 때(CI에서도) 만든다 (2026-12-18)
import fs from 'node:fs'
import path from 'node:path'
import type { BeInd, BeMeta } from '../src/core/check'
import type { Cells, Industry, Manifest } from '../src/core/data'
import type { EntryCells } from '../src/core/entry'
import type { KindsData } from '../src/core/kinds'
import type { BdongData } from '../src/core/links'
import type { MixFile } from '../src/core/mix'
import type { StationData } from '../src/core/places'
import type { SiteData } from '../src/core/site'

export interface Reb {
  rents: { n: string; v: Record<string, number | null> }[]
  cell: number[]
}

export interface All {
  ver: string
  manifest: Manifest
  cells: Cells
  inds: Industry[]
  kinds: KindsData
  site: SiteData
  /** 칸마다 이웃 6 (−1 = 없음) */
  nb: number[]
  st: StationData
  bdong: BdongData
  reb: Reb
  be: { meta: BeMeta; ind: BeInd[] }
  bePlaces: { sang: { nm: string[] }; dong: { nm: string[] } }
  beCells: { c2s: number[]; c2d: number[] }
  entry: { meta: { period: string; stock: string }; ind: { k: string; nm: string }[] }
  read<T>(p: string): T
  has(p: string): boolean
}

/** public/data(latest.json이 있는 폴더)에서 지금 판을 읽는다 */
export function loadAll(dataRoot: string): All {
  const { ver } = JSON.parse(fs.readFileSync(path.join(dataRoot, 'latest.json'), 'utf8')) as { ver: string }
  const base = path.join(dataRoot, ver)
  const cache = new Map<string, unknown>()
  const read = <T>(p: string): T => {
    if (!cache.has(p)) cache.set(p, JSON.parse(fs.readFileSync(path.join(base, p), 'utf8')))
    return cache.get(p) as T
  }
  return {
    ver,
    manifest: read('manifest.json'),
    cells: read('cells.json'),
    inds: read('ind/index.json'),
    kinds: read('kinds/index.json'),
    site: read('grid/site.json'),
    nb: read('grid/nb.json'),
    st: read('places/stations.json'),
    bdong: read('places/bdong.json'),
    reb: read('reb/index.json'),
    be: read('be/index.json'),
    bePlaces: read('be/places.json'),
    beCells: read('be/cells.json'),
    entry: read('entry/index.json'),
    read,
    has: (p) => fs.existsSync(path.join(base, p)),
  }
}

/** 요약 쪽의 동 — 법정동을 사람들이 부르는 이름으로 묶은 것 ('성수동1가' · '성수동2가' → '성수동') */
export interface Dong {
  /** '성동구/성수동' */
  key: string
  nm: string
  gu: string
  /** 묶인 법정동 이름 */
  parts: string[]
  /** 가게가 있는 칸만 — 둘레 300m 가게가 FEW곳 미만인 칸(강 · 산 · 공원)은 뺀다 */
  cells: number[]
}

/** 이보다 적으면 가게가 거의 없는 곳 — core/site.ts siteCuts의 few와 같다(시험이 맞춰 본다) */
export const FEW = 10

/** 법정동 이름 → 부르는 이름: '성수동1가' → '성수동' · '을지로3가' → '을지로' · '명륜1가' → '명륜동' */
export function dongName(bd: string): string {
  const m = /^(.*?)(\d+)가$/.exec(bd)
  if (!m) return bd
  return /[동로]$/.test(m[1]) ? m[1] : `${m[1]}동`
}

/**
 * 칸 → 동. 칸의 법정동은 places/bdong.json(칸 안 가게가 가장 많은 법정동)이라 동 경계와 조금 어긋난다 — 쪽에 그렇게 밝힌다.
 * 이름이 같은 동(신사동 · 신정동 · 충정로)은 구가 달라 key로 갈린다
 */
export function buildDongs(a: Pick<All, 'cells' | 'bdong'>): { list: Dong[]; ofCell: Int32Array } {
  const by = new Map<string, Dong>()
  const n = a.cells.h3.length
  for (let i = 0; i < n; i++) {
    const b = a.bdong.bd[a.bdong.c[i]]
    if (!b || a.cells.n300[i] < FEW) continue
    const gu = a.bdong.gu[b[1]], nm = dongName(b[0]), key = `${gu}/${nm}`
    let d = by.get(key)
    if (!d) by.set(key, (d = { key, nm, gu, parts: [], cells: [] }))
    if (!d.parts.includes(b[0])) d.parts.push(b[0])
    d.cells.push(i)
  }
  const list = [...by.values()].sort((x, y) => (x.key < y.key ? -1 : 1))
  const ofCell = new Int32Array(n).fill(-1)
  list.forEach((d, j) => { for (const i of d.cells) ofCell[i] = j })
  return { list, ofCell }
}

/** [칸, 값…]… 납작 배열 → 칸마다 값 (kinds/cnt는 step 2, entry의 O는 step 3) */
export function dense(flat: ArrayLike<number>, n: number, step = 2, at = 1): Int32Array {
  const out = new Int32Array(n)
  for (let t = 0; t < flat.length; t += step) out[flat[t]] += flat[t + at]
  return out
}

export type { BeInd, BeMeta, EntryCells, MixFile }
