/// <reference types="node" />
// 이 화면 칸 목록 (2026-12-19) — 줄 세우기(core/cellList) · 줄 글 · 역 방향(core/places stationFrom) · 지표마다 칸 값(core/layers value · valueText)
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { distText } from '../src/core/card'
import { LIST_MAX, ORDER_NM, listCells, listHead, noneText, rowSub } from '../src/core/cellList'
import { sameKind } from '../src/core/kinds'
import { SHOW_NM, entryLayer, perPy, potLayer, rentLayer, sameLayer, storeLayer, unmLayer, type Layer, type Show } from '../src/core/layers'
import { levelText, toPct } from '../src/core/level'
import { buildPlaceIndex, dirWord, nearestStation, placeGrid, stationFrom, type StationData } from '../src/core/places'

const ROOT = new URL('../public/data/', import.meta.url)
const { ver } = JSON.parse(readFileSync(new URL('latest.json', ROOT), 'utf8')) as { ver: string }
const read = <T,>(p: string) => JSON.parse(readFileSync(new URL(`${ver}/${p}`, ROOT), 'utf8')) as T
const cells = read<{ h3: string[]; dong: number[]; n300: number[] }>('cells.json')
const dongs = read<string[]>('dongs.json')
const ind = read<{ k: string; nm: string; codes: string[] }[]>('ind/index.json')
const reb = read<{ rents: { n: string; v: Record<string, number | null> }[]; cell: number[] }>('reb/index.json')
const nb = read<number[]>('grid/nb.json')
const N = cells.h3.length
const grid = placeGrid(cells)
const idx = buildPlaceIndex(grid, dongs, read<StationData>('places/stations.json'))
const cafe = ind.find((x) => x.nm === '카페')!
const cafeV = read<{ v: (number | null)[] }>(`ind/${cafe.k}.json`).v

describe('줄 세우기', () => {
  const vals: Record<number, number | null> = { 3: 10, 5: null, 7: 30, 9: 10, 11: -20, 13: null }
  const value = (i: number) => vals[i] ?? null
  const seen = [3, 5, 7, 9, 11, 13]

  it('높은 순 · 낮은 순, 같은 값은 칸 번호 순 — 값이 없는 칸은 줄에서 빼고 센다', () => {
    expect(listCells(seen, value, 'hi')).toEqual({ ids: [7, 3, 9, 11], valued: 4, none: 2 })
    expect(listCells(seen, value, 'lo')).toEqual({ ids: [11, 3, 9, 7], valued: 4, none: 2 })
  })

  it(`줄은 ${LIST_MAX}개까지 — 잘렸는지는 valued로 안다`, () => {
    expect(listCells(seen, value, 'hi', 2)).toEqual({ ids: [7, 3], valued: 4, none: 2 })
    const all = Array.from({ length: N }, (_, i) => i)
    const P = potLayer(cafeV, '카페')
    const r = listCells(all, P.value, 'hi')
    expect(r.ids).toHaveLength(LIST_MAX)
    expect(r.valued + r.none).toBe(N)
    // 서울 전체에서 앞 50 = 매출 수준이 가장 높은 칸들 — 줄 차례대로 내려가고, 줄 밖 칸은 50째보다 높지 않다
    const p = r.ids.map((i) => P.value(i)!)
    for (let k = 1; k < p.length; k++) expect(p[k]).toBeLessThanOrEqual(p[k - 1])
    const inList = new Set(r.ids)
    for (const i of all) if (!inList.has(i) && P.value(i) != null) expect(P.value(i)!).toBeLessThanOrEqual(p[p.length - 1])
  })

  it('빈 화면 · 값 없는 칸만 있는 화면', () => {
    expect(listCells([], value, 'hi')).toEqual({ ids: [], valued: 0, none: 0 })
    expect(listCells([5, 13], value, 'lo')).toEqual({ ids: [], valued: 0, none: 2 })
  })
})

describe('줄 글', () => {
  it('목록 머리 — 업종에 딸린 지표만 업종 이름을, 매출 수준은 추정이라고', () => {
    expect(listHead('pot', '카페', 'hi')).toBe('카페 · 매출 수준(추정) 높은 순')
    expect(listHead('same', '카페', 'lo')).toBe('카페 · 같은 업종 적은 순')
    expect(listHead('entry', '카페', 'hi')).toBe('카페 · 새 가게 많은 순')
    expect(listHead('rent', '카페', 'hi')).toBe('1층 임대료 비싼 순') // 1층 임대료는 업종과 상관없다
    expect(listHead('store', null, 'lo')).toBe('가게 수 적은 순')
    for (const s of Object.keys(SHOW_NM) as Show[]) expect(ORDER_NM[s]).toHaveLength(2)
  })

  it('둘째 줄 — 역 · 방향 · 거리(자리 카드와 같은 거리 글) + 반경 300m 가게 수, 가게 수 지도는 값이 그 수라 뺀다', () => {
    const st = { name: '망원', m: 248, dir: '남동쪽' }
    expect(rowSub(st, 126, 'pot')).toBe('망원역 남동쪽 250m · 반경 300m 가게 126곳')
    expect(rowSub(st, 1234, 'same')).toBe('망원역 남동쪽 250m · 반경 300m 가게 1,234곳')
    expect(rowSub(st, 126, 'store')).toBe('망원역 남동쪽 250m')
    expect(rowSub(null, 7, 'pot')).toBe('반경 300m 가게 7곳')
    expect(rowSub(null, 7, 'store')).toBe('')
    expect(noneText(3, '추정 안 함')).toBe('추정 안 함 칸 3개는 차례를 매길 값이 없어 줄에 넣지 않았어요')
  })
})

describe('역에서 본 방향', () => {
  it('8방위 — 위가 북, 오른쪽이 동. 경계(22.5°)는 시계 방향 쪽으로', () => {
    expect([[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]].map(([x, y]) => dirWord(x, y)))
      .toEqual(['북쪽', '북동쪽', '동쪽', '남동쪽', '남쪽', '남서쪽', '서쪽', '북서쪽'])
    expect(dirWord(Math.sin(Math.PI / 8 + 1e-9), Math.cos(Math.PI / 8 + 1e-9))).toBe('북동쪽')
    expect(dirWord(Math.sin(Math.PI / 8 - 1e-9), Math.cos(Math.PI / 8 - 1e-9))).toBe('북쪽')
    expect(dirWord(-1e-9, -1)).toBe('남쪽') // 바로 남쪽은 −180° 쪽에서 와도 남쪽
    expect(dirWord(0, 0)).toBe('북쪽')
  })

  it('stationFrom = nearestStation(이름 · 거리)에 방향만 더한 것 — 서울 모든 칸', () => {
    let n = 0
    for (let i = 0; i < N; i++) {
      const a = nearestStation(idx, grid.x[i], grid.y[i], 1000), b = stationFrom(idx, grid.x[i], grid.y[i], 1000)
      expect(b && { name: b.name, m: b.m }).toEqual(a)
      if (b) n++
    }
    expect(n).toBeGreaterThan(N / 2) // 1km 안에 역이 있는 칸이 반 넘는다
  })

  it('방향을 붙이면 같은 동에서 똑같이 읽히는 칸이 크게 준다 (12-19 시안: 서교동 두 칸이 모두 망원역 200m)', () => {
    const before = new Map<string, number>(), after = new Map<string, number>()
    for (let i = 0; i < N; i++) {
      const st = stationFrom(idx, grid.x[i], grid.y[i], 1000)
      if (!st) continue
      const k = `${cells.dong[i]}|${st.name}|${distText(st.m)}`
      before.set(k, (before.get(k) ?? 0) + 1)
      after.set(`${k}|${st.dir}`, (after.get(`${k}|${st.dir}`) ?? 0) + 1)
    }
    const alike = (m: Map<string, number>) => [...m.values()].filter((v) => v > 1).reduce((a, v) => a + v, 0)
    expect(alike(after)).toBeLessThan(alike(before) / 3)
  })
})

describe('지표마다 칸 값 — 목록이 세우는 값과 줄 오른쪽 글', () => {
  /** 값이 없으면 색도 없다(−1) · 없는 칸 글은 범례의 짧은 이름 */
  function same(L: Layer, text: (i: number) => string) {
    for (let i = 0; i < N; i++) {
      const v = L.value(i)
      expect(v == null).toBe(L.classes[i] < 0)
      expect(L.valueText(i)).toBe(v == null ? L.legend.none!.short : text(i))
    }
  }

  it('매출 수준 — 서울 이 업종 평균 대비 %(말풍선 · 자리 카드와 같은 말)', () => {
    const P = potLayer(cafeV, '카페')
    same(P, (i) => levelText(toPct(cafeV[i])))
    const k = cafeV.findIndex((x) => x != null && x >= 350 && x < 450)
    expect(P.value(k)).toBe(cafeV[k]! / 10)
    expect(P.valueText(k)).toBe('40% 높음')
  })

  it('가게 수 · 같은 업종 · 새 가게 · 무인 가게 — 곳 수', () => {
    same(storeLayer(cells.n300), (i) => `${cells.n300[i].toLocaleString('ko-KR')}곳`)
    const near = sameKind(read<number[]>('kinds/cnt/I21201.json'), nb, N).near
    same(sameLayer(near, '카페', '2026년 2분기'), (i) => `${near[i].toLocaleString('ko-KR')}곳`)
    expect(entryLayer(Int32Array.from([0, 3]), '카페', '2025Q1~Q2').valueText(1)).toBe('3곳')
    expect(unmLayer(Int32Array.from([2]), '무인 빨래방', 647, 1165, '2025년 말').value(0)).toBe(2)
  })

  it('1층 임대료 — 3.3㎡당 만 원, 조사 상권 밖은 값이 없다', () => {
    const R = rentLayer(reb.cell, reb.rents)
    same(R, (i) => `${perPy(reb.rents[reb.cell[i]].v['대표1층']!).toFixed(1)}만 원`)
    const inR = reb.cell.findIndex((r) => r >= 0)
    expect(R.value(inR)).toBeCloseTo(perPy(reb.rents[reb.cell[inR]].v['대표1층']!), 9)
  })
})
