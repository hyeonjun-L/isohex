/// <reference types="node" />
// 지도 이름 층 (화면 다시 잡기 11 · core/names) — 구 · 동 · 역 이름 자리를 실제 판 자료로 본다
import { readFileSync } from 'node:fs'
import { latLngToCell } from 'h3-js'
import { describe, expect, it } from 'vitest'
import { placeNames, stationNames, toLngLat } from '../src/core/names'
import type { StationData } from '../src/core/places'

const ROOT = new URL('../public/data/', import.meta.url)
const { ver } = JSON.parse(readFileSync(new URL('latest.json', ROOT), 'utf8')) as { ver: string }
const read = <T,>(p: string) => JSON.parse(readFileSync(new URL(`${ver}/${p}`, ROOT), 'utf8')) as T
const cells = read<{ h3: string[]; dong: number[] }>('cells.json')
const dongs = read<string[]>('dongs.json')
const st = read<StationData>('places/stations.json')

describe('지도 이름 층', () => {
  const places = placeNames(cells.h3, cells.dong, dongs), stations = stationNames(st)
  const of = (k: string) => [...places.features, ...stations.features].filter((f) => f.properties.k === k)
  const cellOf = new Map(cells.h3.map((h, i) => [h, i]))

  it('구 25 · 칸이 있는 동마다 하나 · 걸어 닿는 역마다 하나', () => {
    expect(of('gu').map((f) => f.properties.nm).sort()).toHaveLength(25)
    expect(new Set(of('gu').map((f) => f.properties.nm)).size).toBe(25)
    expect(of('dong')).toHaveLength(new Set(cells.dong.filter((d) => d >= 0)).size)
    expect(of('st')).toHaveLength(st.has.length)
  })

  it('동 이름은 그 동 칸의 가운데에 선다 — 동 모양이 굽어도 그 동 안', () => {
    for (const f of of('dong')) {
      const [lng, lat] = f.geometry.coordinates
      const i = cellOf.get(latLngToCell(lat, lng, 9))
      expect(i, f.properties.nm).toBeDefined()
      expect(cells.dong[i!], f.properties.nm).toBe(f.properties.d)
      expect(dongs[f.properties.d].split('|')[0]).toBe(f.properties.nm)
    }
    // 구 이름도 그 구 칸 위
    for (const f of of('gu')) {
      const [lng, lat] = f.geometry.coordinates
      const i = cellOf.get(latLngToCell(lat, lng, 9))!
      expect(dongs[cells.dong[i]].split('|')[1]).toBe(f.properties.nm)
    }
  })

  it('놓는 차례 — 동은 칸이 많은 곳, 역은 노선이 많은 곳(갈아타는 역)부터', () => {
    const d = of('dong')[0]
    expect(d.properties.s).toBe(-cells.dong.filter((x) => x === d.properties.d).length)
    const seoul = of('st').find((f) => f.properties.nm === '서울역')!
    const one = of('st').filter((f) => f.properties.s === -1)
    expect(seoul.properties.s).toBeLessThan(-1)
    expect(one.length).toBeGreaterThan(0)
  })

  it('역 이름은 끝에 역 — 좌표는 EPSG:3857에서 경위도로', () => {
    expect(of('st').every((f) => f.properties.nm.endsWith('역') && !f.properties.nm.endsWith('역역'))).toBe(true)
    const [lng, lat] = toLngLat(14139408, 4522035) // 성신여대입구
    expect(lng).toBeCloseTo(127.0166, 3)
    expect(lat).toBeCloseTo(37.5926, 3)
    for (const f of of('st')) {
      const [x, y] = f.geometry.coordinates
      expect(x > 126.7 && x < 127.3 && y > 37.4 && y < 37.75, f.properties.nm).toBe(true)
    }
  })

  it('구 · 동과 역은 따로 된 자료 — 역(OpenStreetMap)만 출처를 단다', () => {
    expect(places.features.every((f) => f.properties.k !== 'st')).toBe(true)
    expect(stations.features.every((f) => f.properties.k === 'st')).toBe(true)
    expect(places.features.length).toBe(of('gu').length + of('dong').length)
  })
})
