import { useEffect, useRef, useState } from 'react'
import { Map as MLMap, Marker, setWorkerUrl, type ExpressionSpecification, type GeoJSONSource, type MapLayerMouseEvent, type PaddingOptions, type StyleSpecification } from 'maplibre-gl'
import { IcoCube, IcoMinus, IcoPlus, IcoTarget } from '../ui/icons'
import type { FeatureCollection } from 'geojson'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import 'maplibre-gl/dist/maplibre-gl.css'
import { cellToBoundary, cellToLatLng } from 'h3-js'
import { cleanKey } from '../core/address'
import { loadBldgMeta, loadJSON, type BaseData } from '../core/data'
import { placeNames, stationNames } from '../core/names'
import type { StationData } from '../core/places'
import { PROTO_DEFAULT, type Proto, type View } from './proto'
import { BASE_COLORS, MAP_COLORS, PILLAR_HEIGHT, hatchImage, stationDotImage, type MapMode, type Theme } from './palette'
import { canHover, setHover } from '../ui/hover'

setWorkerUrl(workerUrl)

/** 칠하는 것 — 동네 보기 지표(core/layers.ts) 또는 후보 찾기 시간 띠 */
export type Mode = MapMode

/** 후보 찾기 그림 — 정한 시간 경계선 · 기준 칸 · 후보 칸(순서대로) · 맞춰 볼 범위(fitKey가 바뀔 때만 옮긴다).
 *  비교함도 같은 그림을 쓴다(경계선 · 기준 칸 없이 번호만, label '비교함') */
export interface FindLook {
  iso: FeatureCollection | null
  base: number | null
  cands: number[]
  bounds: [[number, number], [number, number]] | null
  fitKey: string
  /** 번호 표시의 이름 — '후보 3' · '비교함 2'. 없으면 후보 찾기 — 점으로 찍고 고르거나 목록에서 손을 올린 후보만 번호 핀 */
  label?: string
  /** 기준점 이름 — 표시 아래 '기준점 시청역' */
  baseLabel?: string | null
}
export type { Proto, View } from './proto'
export { PROTO_DEFAULT } from './proto'

interface Props {
  data: BaseData
  classes: Int8Array | null // 칸마다 색 번호(-1 = 칠하지 않음)
  mode: Mode
  /** 칠하지 않는 칸(-1)을 빗금으로(추정하지 않음) — 아니면 비워 둔다(자료 밖) */
  hatch: boolean
  theme: Theme
  view: View
  selected: number | null
  onSelect: (i: number | null) => void
  proto?: Proto
  /** 이곳으로 날아가기 (n이 바뀔 때마다) */
  goTo?: { at: [number, number]; n: number } | null
  /** 정한 시간 안이지만 조건 밖인 칸(1) — 흐리게 (후보 찾기) */
  fade?: Uint8Array | null
  /** 후보 찾기 — 있으면 경계선 · 기준점 · 번호 기둥을 그린다 */
  find?: FindLook | null
  /** 후보 찾기 목록에서 손을 올린 후보 — 점을 번호 핀으로 */
  hl?: number | null
  /** 지도에서 기준점 찍기 — 켜져 있으면 칸을 누를 때 onPick */
  picking?: boolean
  onPick?: (i: number) => void
  /** 폰 아래 시트가 지금 덮는 높이(px) — 잴 수 없으면 null(지도 높이의 반으로 본다) */
  bottom?: number | null
  /** 오른쪽 지도 단추의 '위에서 보기' — 3D ↔ 위에서 */
  onView?: (v: View) => void
  /** 데스크톱 왼쪽 패널 너비(px) — 400, 비교함은 표 폭까지(780) */
  panelW?: number
  /** 지도 위쪽을 덮는 칩 줄 · 범례의 높이(px) — 고른 칸 · 맞춰 보는 범위가 그 아래에 오게 (App의 mapTop) */
  top?: number
  /** 이 화면 칸 목록 — 있으면 지도가 멈출 때마다 패널 · 시트 · 칩 줄에 가리지 않는 곳에 중심이 든 칸을 알린다(칸 번호 오름차순) */
  onSeen?: ((ids: number[]) => void) | null
  /** 이 화면 칸 목록에서 마우스 · 초점이 간 칸 — 마우스를 올린 칸과 같은 테두리 */
  ring?: number | null
}

type Cam = { center: [number, number]; zoom: number; pitch: number; bearing: number }

const VWORLD_KEY = cleanKey(import.meta.env.VITE_VWORLD_KEY as string | undefined)
const SEOUL: [number, number] = [126.986, 37.5615]
// 지도 라이브러리가 스스로 다는 말 — 기본이 영어라('Map' · 'Toggle attribution') 화면 낭독기가 영어로 읽었다 (2026-12-18 접근성).
// 지도 틀(캔버스)은 키보드로 화살표 · + · −가 된다
const MAP_LOCALE: Record<string, string> = {
  'Map.Title': '지도 — 화살표 키로 옮기고 + · − 키로 확대 · 축소해요',
  'AttributionControl.ToggleAttribution': '자료 출처 펴기 · 접기',
  'AttributionControl.MapFeedback': '지도 의견 보내기',
  'Marker.Title': '지도 표시',
  'Popup.Close': '닫기',
  'LogoControl.Title': 'MapLibre 로고',
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
const narrow = () => window.innerWidth < 640
const NONE: ExpressionSpecification = ['==', ['coalesce', ['feature-state', 'c'], -1], -1]
const FADED: ExpressionSpecification = ['==', ['coalesce', ['feature-state', 'f'], 0], 1]
const EMPTY_FC: FeatureCollection = { type: 'FeatureCollection', features: [] }
/** 칸 바닥 진하기 — 배경지도가 있으면 조금 비치게 */
const FILL_OP = VWORLD_KEY ? 0.74 : 0.86

/** 후보 칸들 — 번호 기둥 자료 */
function candFeatures(h3: string[], cands: readonly number[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: cands.map((i, n) => {
      const ring = cellToBoundary(h3[i], true)
      ring.push(ring[0])
      return { type: 'Feature', id: i, properties: { i, n: n + 1 }, geometry: { type: 'Polygon', coordinates: [ring] } }
    }),
  }
}

function camera(view: View) {
  if (view === 'top') return { pitch: 0, bearing: 0 }
  return narrow() ? { pitch: 35, bearing: -15 } : { pitch: 45, bearing: -15 }
}

/** 패널 · 찾기 칸 · 칩 줄에 가리지 않는 지도 영역 — 데스크톱은 왼쪽에 붙은 패널(400 + 12, 화면 다시 잡기 W01), 폰은 위 찾기 칸 · 칩 줄과 아래 시트(지금 덮는 높이) 사이.
 *  top = 지도 위쪽을 덮는 것의 높이(App의 mapTop — 화면마다 다르다). styles.css와 맞춘다 */
function viewPadding(sheetPx: number | null, h: number, panelW = 400, top = 12): PaddingOptions {
  if (narrow()) {
    const bottom = (sheetPx ?? Math.round(h * 0.5)) + 8
    // 시트를 크게 펴 남는 곳이 좁으면 위 여백을 줄인다 — 여백이 지도보다 커지지 않게
    return { top: Math.max(8, Math.min(top, h - bottom - 120)), right: 8, left: 8, bottom }
  }
  return { top, right: 12, bottom: 12, left: panelW + 12 }
}

/** 여백 바꾸기 — 움직임(맞춰 보기 · 3D ↔ 위에서 · 날아가기 · 끌기)이 도는 중이면 끝난 뒤에 한 번.
 *  setPadding은 jumpTo라 도는 움직임을 멈춘다 — 그림이 느린 폰에서는 시트 높이가 멈춘 뒤 오는 여백이 비교함 맞춰 보기를
 *  끊어 지도가 기운 채 멈췄다(11-28 CI). 돌려주는 함수는 아직 기다리는 것을 거둔다 */
function padWhenStill(map: MLMap, pad: () => PaddingOptions): () => void {
  const apply = () => map.setPadding(pad())
  if (!map.isMoving()) {
    apply()
    return () => {}
  }
  map.once('moveend', apply)
  return () => {
    map.off('moveend', apply)
  }
}

/** 처음 줌 — 서울 전체가 보이게. 데스크톱 10.15, 폰 9.4(기울인 서울의 세로가 280px쯤).
 *  키가 작은 폰(사파리 주소창이 있는 아이폰 등)은 위 찾기 칸 · 칩 줄과 시트 사이가 280px보다 좁아 그만큼 더 멀리서 본다
 *  — 그래도 minZoom · maxBounds가 허락하는 데까지만 멀어진다 */
function firstZoom(h: number, top: number, sheetPx: number | null): number {
  if (!narrow()) return 10.15
  const band = h - ((sheetPx ?? Math.round(h * 0.5)) + 8) - top // 처음 시트 아래로 보이는 세로
  return Math.min(9.4, 9.4 + Math.log2(Math.max(band, 140) / 280))
}

/** 고른 칸 하나 (없으면 빈 모음) — 기둥 자료 */
function selFeature(h3: string[], i: number | null): FeatureCollection {
  if (i == null) return { type: 'FeatureCollection', features: [] }
  const ring = cellToBoundary(h3[i], true)
  ring.push(ring[0])
  return { type: 'FeatureCollection', features: [{ type: 'Feature', id: i, properties: { i }, geometry: { type: 'Polygon', coordinates: [ring] } }] }
}

function cellFeatures(h3: string[]) {
  return {
    type: 'FeatureCollection' as const,
    features: h3.map((h, i) => {
      const ring = cellToBoundary(h, true)
      ring.push(ring[0])
      return { type: 'Feature' as const, id: i, properties: { i }, geometry: { type: 'Polygon' as const, coordinates: [ring] } }
    }),
  }
}

function fillColor(mode: Mode, theme: Theme): ExpressionSpecification {
  const cols = MAP_COLORS[mode][theme]
  const pairs = cols.flatMap((c, i) => [i, c])
  return ['match', ['coalesce', ['feature-state', 'c'], -1], ...pairs, BASE_COLORS[theme].none] as unknown as ExpressionSpecification
}

/** 건물 색 — 회색, 또는 바닥 칸과 같은 색(물들이기). 칸 밖·추정하지 않는 칸의 건물은 회색 */
function bldgColor(p: Proto, classes: Int8Array | null, mode: Mode, theme: Theme): string | ExpressionSpecification {
  const B = BASE_COLORS[theme]
  if (p.bldg !== 'tint' || !classes) return B.bldg
  const cols = MAP_COLORS[mode][theme]
  const arr = Array.from(classes, (c) => (c >= 0 ? cols[c] : B.bldg))
  // 글자 색 배열은 to-color로 감싸야 한다 — 그냥 두면 'array<color> 자리에 array<string>'으로 거절된다
  return ['case', ['has', 'c'], ['to-color', ['at', ['get', 'c'], ['literal', arr]]], B.bldg] as unknown as ExpressionSpecification
}

function styleBldg(map: MLMap, p: Proto, classes: Int8Array | null, mode: Mode, theme: Theme) {
  if (!map.getLayer('bldg')) return
  map.setLayoutProperty('bldg', 'visibility', p.bldg === 'off' ? 'none' : 'visible')
  map.setPaintProperty('bldg', 'fill-extrusion-color', bldgColor(p, classes, mode, theme))
  map.setPaintProperty('bldg', 'fill-extrusion-opacity', p.bop ?? BASE_COLORS[theme].bldgOpacity)
}

function buildStyle(theme: Theme, bg: Proto['bg']): StyleSpecification {
  const B = BASE_COLORS[theme]
  const style: StyleSpecification = {
    version: 8,
    sources: {},
    layers: [{ id: 'land', type: 'background', paint: { 'background-color': B.land } }],
  }
  if (VWORLD_KEY && bg === 'vworld') {
    const layer = theme === 'dark' ? 'midnight' : 'white'
    style.sources.vworld = {
      type: 'raster',
      tiles: [`https://api.vworld.kr/req/wmts/1.0.0/${VWORLD_KEY}/${layer}/{z}/{y}/{x}.png`],
      tileSize: 256,
      minzoom: 6,
      maxzoom: 18,
      attribution: '배경지도 © 브이월드(국토교통부)',
    }
    style.layers.push({ id: 'vworld', type: 'raster', source: 'vworld' })
  }
  return style
}

// 지도 이름 층 (화면 다시 잡기 11 · core/names) — 칸 · 건물 위, 고른 칸 기둥 · 테두리 아래.
// 글자는 기기 글꼴로 그린다: 스타일에 glyphs 주소가 없으면 MapLibre가 브라우저로 글자를 그린다(내려받기 없음).
// MapLibre는 맨 앞 이름의 낱말로 굵기를 정하므로 맨 앞에 'Bold' · 'Medium'(없는 글꼴 이름이라 브라우저는 건너뛴다)
const NAME_FONT = (w: 'Bold' | 'Medium') => [w, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', 'Noto Sans CJK KR']
/** 이름 층 — 아래부터: 동 · 역 · 구 · 고른 칸의 동. 위에 놓인 층의 이름이 먼저 자리를 잡는다(겹치면 아래 층 이름이 빠진다) */
const NAME_LAYERS = ['names-dong', 'names-st', 'names-gu', 'names-sel'] as const
const isDong = (d: number, on: boolean): ExpressionSpecification => ['all', ['==', ['get', 'k'], 'dong'], [on ? '==' : '!=', ['get', 'd'], d]]

/** 고른 칸의 동 이름은 크고 진하게(W01 · S06의 '망원1동') — 그 동은 보통 동 이름 층에서 뺀다 */
function setNameSel(map: MLMap, d: number) {
  if (!map.getLayer('names-sel')) return
  map.setFilter('names-dong', isDong(d, false))
  map.setFilter('names-sel', isDong(d, true))
}

function addNameLayers(map: MLMap, theme: Theme, selDong: number) {
  const B = BASE_COLORS[theme]
  const halo = { 'text-halo-color': B.halo, 'text-halo-width': 2, 'text-halo-blur': 0.5 }
  map.addImage('st-dot', stationDotImage(B.halo, B.name), { pixelRatio: 2 })
  map.addLayer({
    id: 'names-dong', type: 'symbol', source: 'names', minzoom: 12.5, filter: isDong(selDong, false),
    layout: { 'text-field': ['get', 'nm'], 'text-font': NAME_FONT('Medium'), 'text-size': 13, 'text-padding': 6, 'symbol-sort-key': ['get', 's'] },
    paint: { 'text-color': B.name2, ...halo },
  })
  map.addLayer({
    id: 'names-st', type: 'symbol', source: 'names-st', minzoom: 12.5,
    layout: {
      'icon-image': 'st-dot', 'text-field': ['get', 'nm'], 'text-font': NAME_FONT('Bold'), 'text-size': 13,
      // 점(11px) 오른쪽 5px에 이름 — W01의 역 표시
      'text-anchor': 'left', 'text-offset': [0.8, 0], 'text-padding': 4, 'symbol-sort-key': ['get', 's'],
    },
    paint: { 'text-color': B.name, ...halo },
  })
  // 구 이름 — 멀리서 본 지도(후보 찾기 · 처음 화면)에서만. 13px · 옅은 글자(S13 '종로구')
  map.addLayer({
    id: 'names-gu', type: 'symbol', source: 'names', minzoom: 9, maxzoom: 12.5, filter: ['==', ['get', 'k'], 'gu'],
    layout: { 'text-field': ['get', 'nm'], 'text-font': NAME_FONT('Medium'), 'text-size': 13, 'text-padding': 4 },
    paint: { 'text-color': B.name3, ...halo },
  })
  map.addLayer({
    id: 'names-sel', type: 'symbol', source: 'names', minzoom: 12, filter: isDong(selDong, true),
    layout: { 'text-field': ['get', 'nm'], 'text-font': NAME_FONT('Bold'), 'text-size': 15 },
    paint: { 'text-color': B.name, ...halo },
  })
}

/** 고른 칸이 패널 밖 보이는 곳에 있게 — 처음 연 공유 주소면 가까이 당겨서 */
function focusCell(map: MLMap, h3: string, first: boolean) {
  const [lat, lng] = cellToLatLng(h3)
  if (first) {
    map.jumpTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 13.5) })
    return
  }
  const { top = 0, right = 0, bottom = 0, left = 0 } = map.getPadding()
  const p = map.project([lng, lat])
  const { clientWidth: w, clientHeight: h } = map.getContainer()
  const inside = p.x >= left && p.x <= w - right && p.y >= top && p.y <= h - bottom
  if (!inside) map.easeTo({ center: [lng, lat], duration: reducedMotion() ? 0 : 600 })
}

/** 칸 중심 경위도 — 이 화면 칸 목록이 처음 열릴 때 한 번 */
function lngLats(h3: readonly string[]): { lng: Float64Array; lat: Float64Array } {
  const lng = new Float64Array(h3.length), lat = new Float64Array(h3.length)
  for (let i = 0; i < h3.length; i++) [lat[i], lng[i]] = cellToLatLng(h3[i])
  return { lng, lat }
}

/** 화면 안 칸 — 중심이 지도 여백(패널 · 시트 · 칩 줄에 가리지 않는 곳, viewPadding) 안에 그려지는 칸. 기울인 지도도 화면 좌표로 잰다 */
function seenCells(map: MLMap, c: { lng: Float64Array; lat: Float64Array }): number[] {
  const { top = 0, right = 0, bottom = 0, left = 0 } = map.getPadding()
  const { clientWidth: w, clientHeight: h } = map.getContainer()
  const b = map.getBounds() // 보이는 땅을 다 덮는 경위도 상자 — 이 밖은 그려 보지 않아도 된다
  const W = b.getWest(), E = b.getEast(), S = b.getSouth(), N = b.getNorth()
  const out: number[] = []
  for (let i = 0; i < c.lng.length; i++) {
    const lng = c.lng[i], lat = c.lat[i]
    if (lng < W || lng > E || lat < S || lat > N) continue
    const p = map.project([lng, lat])
    if (p.x >= left && p.x <= w - right && p.y >= top && p.y <= h - bottom) out.push(i)
  }
  return out
}

export default function MapView({ data, classes, mode, hatch, theme, view, selected, onSelect, proto = PROTO_DEFAULT, goTo = null, fade = null, find = null, hl = null, picking = false, onPick, bottom = null, onView, panelW = 400, top = 12, onSeen = null, ring = null }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MLMap | null>(null)
  const camRef = useRef<Cam | null>(null) // 테마가 바뀌어 지도를 다시 만들 때 보던 자리를 잇는다
  const firstSel = useRef(true)
  const prevSel = useRef<number | null>(null)
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect
  const pickRef = useRef({ picking, onPick })
  pickRef.current = { picking, onPick }
  const sheetRef = useRef(bottom)
  sheetRef.current = bottom
  const [geo, setGeo] = useState<string | null>(null)
  const panelRef = useRef(panelW)
  panelRef.current = panelW
  const topRef = useRef(top)
  topRef.current = top
  const viewRef = useRef(view)
  viewRef.current = view
  const [gen, setGen] = useState(0) // 지도를 새로 만들 때마다 — 표시(마커)를 다시 붙인다
  const marks = useRef<{ cands: Marker[]; base: Marker | null }>({ cands: [], base: null })
  const look = useRef({ proto, classes, mode, hatch, selected, find, ring }) // 건물 층이 늦게 붙을 때 · 지도를 다시 만들 때 지금 설정을 읽는다
  look.current = { proto, classes, mode, hatch, selected, find, ring }
  // 이 화면 칸 목록 — 알릴 곳과 칸 중심(처음 셀 때 만든다)
  const seenRef = useRef(onSeen)
  seenRef.current = onSeen
  const centers = useRef<{ h3: readonly string[]; lng: Float64Array; lat: Float64Array } | null>(null)
  const tellSeen = useRef<() => void>(() => {})
  tellSeen.current = () => {
    const map = mapRef.current, f = seenRef.current
    if (!map || !f || !map.getSource('cells')) return
    if (centers.current?.h3 !== data.cells.h3) centers.current = { h3: data.cells.h3, ...lngLats(data.cells.h3) }
    f(seenCells(map, centers.current))
  }

  // 지도 만들기 — 테마가 바뀌면 다시 만든다
  useEffect(() => {
    if (!box.current) return
    const B = BASE_COLORS[theme]
    let alive = true // 건물 안내를 받기 전에 지도가 지워질 수 있다
    const cam = camRef.current ?? { center: SEOUL, zoom: firstZoom(box.current.clientHeight, topRef.current, sheetRef.current), ...camera(view) }
    const map = new MLMap({
      container: box.current,
      style: buildStyle(theme, proto.bg),
      ...cam,
      minZoom: 9,
      maxZoom: 17.5,
      attributionControl: { compact: true },
      canvasContextAttributes: { antialias: true },
      locale: MAP_LOCALE,
    })
    // 여백(위 찾기 칸 · 칩 줄, 아래 시트)을 먼저 주고 처음 자리로 간 뒤에 움직일 범위를 건다 — 여백 없이 범위부터 걸면
    // 지도 틀 전체(폰 839px)가 범위 안에 들도록 줌을 당겨, 시트 위에 서울이 다 보이지 않았다
    map.setPadding(viewPadding(sheetRef.current, box.current.clientHeight, panelRef.current, topRef.current))
    map.jumpTo({ center: cam.center, zoom: cam.zoom })
    map.setMaxBounds([[126.45, 37.25], [127.5, 37.85]])
    mapRef.current = map

    // 이 화면 칸 목록 — 지도가 멈추면(끌기 · 확대 · 시트 높이에 따른 여백 맞추기 모두) 다음 프레임에 한 번 센다
    let seenRaf = 0
    map.on('moveend', () => {
      const c = map.getCenter()
      camRef.current = { center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() }
      if (seenRef.current && !seenRaf) seenRaf = requestAnimationFrame(() => { seenRaf = 0; tellSeen.current() })
    })

    map.on('load', () => {
      map.addImage('hatch', hatchImage(B.hatch), { pixelRatio: 2 })
      map.addSource('bounds', { type: 'geojson', data: data.bounds as unknown as FeatureCollection })
      map.addSource('cells', {
        type: 'geojson',
        data: cellFeatures(data.cells.h3) as FeatureCollection,
        attribution: '자료: 소상공인 상가정보 · 서울시 상권분석서비스 · 수도권 생활이동 · SGIS · 칸 H3',
      })
      map.addLayer({
        id: 'cells-fill', type: 'fill', source: 'cells',
        paint: {
          'fill-color': fillColor(mode, theme),
          // 추정하지 않는 칸은 칠하지 않고(0) 아래 빗금 층이 보이게 · 후보 찾기에서 조건 밖인 칸은 옅게
          'fill-opacity': ['case', NONE, 0, FADED, 0.22, FILL_OP],
        },
      })
      map.addLayer({
        id: 'cells-none', type: 'fill', source: 'cells',
        paint: { 'fill-pattern': 'hatch', 'fill-opacity': ['case', NONE, look.current.hatch ? 1 : 0, 0] },
      })
      map.addLayer({
        id: 'cells-line', type: 'line', source: 'cells', minzoom: 13,
        paint: { 'line-color': theme === 'dark' ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.14)', 'line-width': 0.6 },
      })
      map.addLayer({
        id: 'gu-line', type: 'line', source: 'bounds', filter: ['==', ['get', 'kind'], 'gu'],
        paint: { 'line-color': B.gu, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.5, 13, 1.2], 'line-opacity': 0.75 },
      })
      map.addLayer({
        id: 'seoul-line', type: 'line', source: 'bounds', filter: ['==', ['get', 'kind'], 'seoul'],
        paint: { 'line-color': B.seoul, 'line-width': 1.4 },
      })
      // 후보 찾기 — 정한 시간 경계선. 이동 시간은 OpenStreetMap 길로 냈다(ODbL) — 이 층이 보일 때만 출처에 나온다
      map.addSource('iso', { type: 'geojson', data: look.current.find?.iso ?? EMPTY_FC, attribution: '길 © OpenStreetMap contributors' })
      map.addLayer({
        id: 'iso-line', type: 'line', source: 'iso',
        layout: { visibility: look.current.find?.iso ? 'visible' : 'none', 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': B.iso, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.4, 14, 2.6], 'line-opacity': 0.9 },
      })
      // 후보 번호 기둥 (W7.5 — 높이 같음, 번호는 지도 위 표시로)
      map.addSource('cand', { type: 'geojson', data: candFeatures(data.cells.h3, look.current.find?.cands ?? []) })
      map.addLayer({
        id: 'cand-pillar', type: 'fill-extrusion', source: 'cand',
        paint: { 'fill-extrusion-color': B.cand, 'fill-extrusion-height': PILLAR_HEIGHT * 0.6, 'fill-extrusion-base': 0, 'fill-extrusion-opacity': 0.42 },
      })
      // 이름 층 — 구 · 동은 바로, 역은 역 자료(28KB, 찾기 목록 · 자리 카드와 같은 파일)가 오면 더한다.
      // 역 이름 · 자리는 OpenStreetMap에서 왔다(ODbL) — 따로 된 자료에 출처를 달아 역 이름이 보일 때(줌 12.5부터) 출처 줄에 나온다
      map.addSource('names', { type: 'geojson', data: placeNames(data.cells.h3, data.cells.dong, data.dongs) })
      map.addSource('names-st', { type: 'geojson', data: EMPTY_FC, attribution: '역 © OpenStreetMap contributors' })
      addNameLayers(map, theme, look.current.selected != null ? data.cells.dong[look.current.selected] : -1)
      void loadJSON<StationData>(data.ver, 'places/stations.json')
        .then((st) => {
          if (alive) (map.getSource('names-st') as GeoJSONSource | undefined)?.setData(stationNames(st))
        })
        .catch(() => {})
      // 기둥 — 고른 칸을 세운다 (W7.5). 고른 칸 하나만 든 따로 된 자료에 그린다:
      // 모든 칸에 높이 0으로 두면 납작한 면이 서울 전체를 기둥 색(0.4)으로 덮어 칸 색이 틀어진다(11-03 동네 보기 칩 점검에서 찾음)
      map.addSource('sel', { type: 'geojson', data: selFeature(data.cells.h3, look.current.selected) })
      map.addLayer({
        id: 'cells-pillar', type: 'fill-extrusion', source: 'sel',
        paint: {
          'fill-extrusion-color': B.pillar,
          'fill-extrusion-height': PILLAR_HEIGHT,
          'fill-extrusion-base': 0,
          'fill-extrusion-opacity': 0.4,
        },
      })
      map.addLayer({
        id: 'cells-sel', type: 'line', source: 'cells',
        paint: {
          'line-color': B.select,
          'line-width': ['case', ['boolean', ['feature-state', 'sel'], false], 3, 0],
        },
      })
      // 마우스를 올린 칸 테두리(데스크톱) — 먹 2px + 바깥 흰 테(화면 다시 잡기 W01 ⑥). 칸 하나만 든 따로 된 자료에 그린다(고른 칸 기둥과 같은 까닭)
      map.addSource('hov', { type: 'geojson', data: EMPTY_FC })
      map.addLayer({ id: 'cells-hov-halo', type: 'line', source: 'hov', layout: { 'line-join': 'round' }, paint: { 'line-color': theme === 'dark' ? '#1b1d21' : '#ffffff', 'line-width': 6 } })
      map.addLayer({ id: 'cells-hov', type: 'line', source: 'hov', layout: { 'line-join': 'round' }, paint: { 'line-color': B.select, 'line-width': 2 } })
      // 이 화면 칸 목록에서 마우스 · 초점이 간 칸 — 마우스를 올린 칸과 같은 테두리. 폰 · 키보드에서도 그린다
      map.addSource('ring', { type: 'geojson', data: selFeature(data.cells.h3, look.current.ring) })
      map.addLayer({ id: 'cells-ring-halo', type: 'line', source: 'ring', layout: { 'line-join': 'round' }, paint: { 'line-color': theme === 'dark' ? '#1b1d21' : '#ffffff', 'line-width': 6 } })
      map.addLayer({ id: 'cells-ring', type: 'line', source: 'ring', layout: { 'line-join': 'round' }, paint: { 'line-color': B.select, 'line-width': 2 } })
      // 3D 건물 — 줌 14부터(폰 15), 반투명, 고른 칸 테두리 아래 (W7.5). 기본은 바닥 칸 색으로 물들인다(11-02 정함 — PROTO_DEFAULT). 높이 h(m)는 pipeline/bldg_tiles.py가 넣었다
      void loadBldgMeta().then((m) => {
        if (!m || !alive) return
        map.addSource('bldg', {
          type: 'vector',
          // 절대 주소로 — new URL()은 {z}/{x}/{y}의 중괄호를 %7B로 바꿔 버려 쓰지 않는다
          tiles: [`${window.location.origin}${import.meta.env.BASE_URL}${m.path}`],
          minzoom: m.minzoom,
          maxzoom: m.maxzoom,
          attribution: `건물: 국토교통부 GIS건물통합정보(${m.as_of})`,
        })
        map.addLayer({
          id: 'bldg', type: 'fill-extrusion', source: 'bldg', 'source-layer': m.layer, minzoom: narrow() ? 15 : 14,
          paint: {
            'fill-extrusion-color': B.bldg,
            'fill-extrusion-height': ['get', 'h'],
            'fill-extrusion-base': 0,
            'fill-extrusion-opacity': B.bldgOpacity,
          },
        }, map.getLayer(NAME_LAYERS[0]) ? NAME_LAYERS[0] : 'cells-pillar') // 건물은 이름 층 아래(겹 순서: 칸 · 건물 → 이름)
        styleBldg(map, look.current.proto, look.current.classes, look.current.mode, theme)
      })
      map.on('click', 'cells-fill', (e: MapLayerMouseEvent) => {
        const f = e.features?.[0]
        const { picking: pk, onPick: op } = pickRef.current
        if (pk && op && f) op(Number(f.id))
        else onSelectRef.current(f ? Number(f.id) : null)
      })
      map.on('mouseenter', 'cells-fill', () => { map.getCanvas().style.cursor = pickRef.current.picking ? 'crosshair' : 'pointer' })
      map.on('mouseleave', 'cells-fill', () => { map.getCanvas().style.cursor = pickRef.current.picking ? 'crosshair' : '' })
      // 칸에 마우스를 올리면 — 테두리 · 말풍선(ui/CellTip) · 범례의 '이 칸'(ui/MapLegend). 데스크톱(마우스)만, 지도가 움직이는 동안은 쉰다
      let hovI = -1
      const clearHov = () => {
        if (hovI < 0) return
        hovI = -1
        ;(map.getSource('hov') as GeoJSONSource | undefined)?.setData(EMPTY_FC)
        for (const m of marks.current.cands) m.getElement().classList.remove('hv')
        setHover(null)
      }
      map.on('mousemove', 'cells-fill', (e: MapLayerMouseEvent) => {
        if (narrow() || !canHover() || map.isMoving()) return
        const f = e.features?.[0]
        if (!f) return
        const i = Number(f.id)
        if (i === hovI) return
        hovI = i
        const h = data.cells.h3[i]
        ;(map.getSource('hov') as GeoJSONSource).setData(selFeature(data.cells.h3, i))
        // 후보 찾기의 점은 손을 올리면 번호 핀으로 (목록에서 손을 올렸을 때와 같다)
        for (const m of marks.current.cands) m.getElement().classList.toggle('hv', Number(m.getElement().dataset.i) === i)
        const [lat, lng] = cellToLatLng(h)
        const c = map.project([lng, lat]), v = map.project(cellToBoundary(h, true)[0] as [number, number])
        setHover({ i, x: c.x, y: c.y, r: Math.hypot(v.x - c.x, v.y - c.y) })
      })
      map.on('mouseleave', 'cells-fill', clearHov)
      map.on('mouseout', clearHov)
      map.on('movestart', clearHov)
      map.once('idle', () => {
        // 폰에서는 출처 상자를 접어 둔다 (ⓘ를 누르면 펼쳐진다)
        if (narrow()) map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show')
      })
      // 시험(Playwright)이 칸 위치를 화면 좌표로 바꿀 때 쓴다
      window.__jeomji = { map, cellCount: data.cells.h3.length }
      setGen((g) => g + 1)
    })
    return () => {
      alive = false
      cancelAnimationFrame(seenRaf)
      prevSel.current = null
      setHover(null)
      map.remove()
      mapRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, theme, proto.bg])

  // 건물 표현·진하기 (시안 비교)와 물들이기 색
  useEffect(() => {
    const map = mapRef.current
    if (map) styleBldg(map, proto, classes, mode, theme)
  }, [proto, classes, mode, theme])

  // 정한 곳으로 날아가기 (시안 비교의 '가 보기')
  useEffect(() => {
    const map = mapRef.current
    if (!map || !goTo) return
    map.flyTo({ center: goTo.at, zoom: 15.6, pitch: narrow() ? 40 : 55, bearing: -20, duration: reducedMotion() ? 0 : 1600 })
  }, [goTo])

  // 색 단계 → feature-state
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const apply = () => {
      if (!map.getSource('cells')) return
      map.setPaintProperty('cells-fill', 'fill-color', fillColor(mode, theme))
      map.setPaintProperty('cells-none', 'fill-opacity', ['case', NONE, hatch ? 1 : 0, 0])
      const n = data.cells.h3.length
      for (let i = 0; i < n; i++) map.setFeatureState({ source: 'cells', id: i }, { c: classes ? classes[i] : -1, f: fade ? fade[i] : 0 })
    }
    if (map.getSource('cells')) apply()
    else map.once('load', apply)
  }, [classes, fade, mode, hatch, theme, data])

  // 후보 찾기 — 경계선 · 번호 기둥 · 번호 표시 · 기준점 (지도를 다시 만들면 gen이 바뀌어 다시 붙인다)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.getSource('iso')) return
    const B = BASE_COLORS[theme]
    ;(map.getSource('iso') as GeoJSONSource).setData(find?.iso ?? EMPTY_FC)
    map.setLayoutProperty('iso-line', 'visibility', find?.iso ? 'visible' : 'none')
    ;(map.getSource('cand') as GeoJSONSource).setData(candFeatures(data.cells.h3, find?.cands ?? []))
    for (const m of marks.current.cands) m.remove()
    marks.current.cands = []
    marks.current.base?.remove()
    marks.current.base = null
    if (!find) return
    // 후보 찾기(이름 없음)는 점 — 고르거나 목록에서 손을 올린 후보만 번호 핀. 키보드는 목록으로 고른다(지도 표시는 Tab에서 뺀다).
    // 비교함은 다섯 곳까지라 번호 그대로
    const dots = !find.label
    find.cands.forEach((i, n) => {
      const el = document.createElement('button')
      el.type = 'button'
      el.className = dots ? 'cand-no cand-dot' : 'cand-no'
      if (dots) el.tabIndex = -1
      el.textContent = String(n + 1)
      el.dataset.i = String(i)
      el.setAttribute('aria-label', `${find.label ?? '후보'} ${n + 1}`)
      el.style.setProperty('--cand', B.cand)
      el.addEventListener('click', (e) => {
        e.stopPropagation()
        onSelectRef.current(i)
      })
      const [lat, lng] = cellToLatLng(data.cells.h3[i])
      marks.current.cands.push(new Marker({ element: el }).setLngLat([lng, lat]).addTo(map))
    })
    if (find.base != null) {
      // 마름모는 안쪽 요소를 돌린다 — 표시 요소 자체의 transform은 MapLibre가 자리 잡는 데 쓴다
      const el = document.createElement('div')
      el.className = 'base-pt'
      el.title = '기준점'
      el.appendChild(document.createElement('i'))
      if (find.baseLabel) {
        const lb = document.createElement('span')
        lb.className = 'bp-label'
        lb.textContent = `기준점 ${find.baseLabel}`
        el.appendChild(lb)
      }
      const [lat, lng] = cellToLatLng(data.cells.h3[find.base])
      marks.current.base = new Marker({ element: el }).setLngLat([lng, lat]).addTo(map)
    }
  }, [find, gen, theme, data])

  // 고른 후보 번호를 진하게 · 목록에서 손을 올린 후보도 번호 핀으로
  useEffect(() => {
    for (const m of marks.current.cands) {
      const e = m.getElement(), i = Number(e.dataset.i)
      e.classList.toggle('on', i === selected)
      e.classList.toggle('hl', i === hl)
    }
  }, [selected, hl, find, gen])

  // 이 화면 칸 목록 — 줄에 마우스 · 초점이 간 칸의 테두리
  useEffect(() => {
    ;(mapRef.current?.getSource('ring') as GeoJSONSource | undefined)?.setData(selFeature(data.cells.h3, ring))
  }, [ring, gen, data])

  // 이 화면 칸 목록을 열 때(또는 폰 시트를 크게 폈다가 내릴 때) — 지도가 움직이기를 기다리지 않고 한 번 센다.
  // 다음 프레임에 — 같은 때 바뀐 지도 여백(아래 효과)이 먼저 들어간 화면으로 세게. 폰에서 시트 높이가 다 바뀔 때까지는 App이 onSeen을 주지 않는다
  const seenOn = !!onSeen
  useEffect(() => {
    if (!seenOn) return
    const r = requestAnimationFrame(() => tellSeen.current())
    return () => cancelAnimationFrame(r)
  }, [seenOn, gen])

  // 폰 아래 시트 높이 · 위 칩 줄 높이 · 데스크톱 패널 너비가 바뀌면 지도 여백도
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    return padWhenStill(map, () => viewPadding(bottom, map.getContainer().clientHeight, panelW, top))
  }, [bottom, panelW, top, gen])

  // 지도 단추의 알림(내 위치)은 잠깐만
  useEffect(() => {
    if (!geo) return
    const t = setTimeout(() => setGeo(null), 4000)
    return () => clearTimeout(t)
  }, [geo])

  // 지도에서 찍기 — 십자 모양 손끝
  useEffect(() => {
    const map = mapRef.current
    if (map) map.getCanvas().style.cursor = picking ? 'crosshair' : ''
  }, [picking, gen])

  // 고른 칸 테두리와 위치
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const apply = () => {
      if (!map.getSource('cells')) return
      if (prevSel.current != null) map.setFeatureState({ source: 'cells', id: prevSel.current }, { sel: false })
      ;(map.getSource('sel') as GeoJSONSource | undefined)?.setData(selFeature(data.cells.h3, selected))
      setNameSel(map, selected != null ? data.cells.dong[selected] : -1)
      if (selected != null) {
        map.setFeatureState({ source: 'cells', id: selected }, { sel: true })
        if (selected !== prevSel.current) focusCell(map, data.cells.h3[selected], firstSel.current)
      }
      prevSel.current = selected
      firstSel.current = false
    }
    if (map.getSource('cells')) apply()
    else map.once('load', apply)
  }, [selected, theme, data])

  // 3D ↔ 위에서
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    map.easeTo({ ...camera(view), duration: reducedMotion() ? 0 : 800 })
  }, [view])

  // 창 크기가 바뀌면 지도 크기와 패널 여백을 다시 맞춘다
  useEffect(() => {
    const onResize = () => {
      const map = mapRef.current
      if (!map) return
      map.resize()
      map.setPadding(viewPadding(sheetRef.current, map.getContainer().clientHeight, panelRef.current, topRef.current))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // 기준점·가는 법·시간이 바뀌면 정한 시간 안이 다 보이게 (조건만 바뀌면 그대로) · 비교함은 담은 곳이 다 보이게.
  // 맨 끝에 둔다 — 같은 때 도는 여백 맞추기(setPadding = jumpTo)와 3D ↔ 위에서(easeTo)가 맞춰 보기 움직임을 멈추지 않게. 기울임도 함께 맞춘다
  useEffect(() => {
    const map = mapRef.current
    const b = find?.bounds
    if (!map || !b || !find) return
    map.fitBounds(b, { padding: 24, maxZoom: 14.5, duration: reducedMotion() ? 0 : 700, ...camera(viewRef.current) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [find?.fitKey, gen])

  // 내 위치 — 그 자리로 간다(칸은 고르지 않는다). 문구는 후보 찾기의 '지금 위치'와 같다
  const locate = () => {
    const map = mapRef.current
    if (!map || !navigator.geolocation) {
      setGeo('이 브라우저는 위치를 알려 주지 않아요')
      return
    }
    setGeo('위치를 찾는 중이에요…')
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const at: [number, number] = [p.coords.longitude, p.coords.latitude]
        const b = map.getMaxBounds()
        if (b && !b.contains(at)) {
          setGeo('지금 위치가 서울 밖이에요 — 동이나 역 이름으로 찾아 주세요')
          return
        }
        setGeo(null)
        map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 14), duration: reducedMotion() ? 0 : 900 })
      },
      () => setGeo('위치를 알 수 없어요 — 브라우저에서 위치 허용을 확인해 주세요'),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    )
  }

  return (
    <>
      <div ref={box} className="map" role="region" aria-label="서울 지도 — 칸을 누르면 그 자리 숫자가 나옵니다" />
      {/* 오른쪽 지도 단추 — 확대 · 축소 · 위에서 보기 · 내 위치 (화면 다시 잡기 11-25, 머리줄의 '위에서 보기'를 옮겼다) */}
      <div className="map-ctrl" role="group" aria-label="지도 단추">
        <div className="ctrl-stack">
          <button className="ctrl" onClick={() => mapRef.current?.zoomIn()} aria-label="지도 확대"><IcoPlus size={20} /></button>
          <button className="ctrl" onClick={() => mapRef.current?.zoomOut()} aria-label="지도 축소"><IcoMinus size={20} /></button>
        </div>
        <button className="ctrl" aria-pressed={view === 'top'} onClick={() => onView?.(view === 'top' ? '3d' : 'top')} aria-label="위에서 보기" title={view === 'top' ? '3D로 보기' : '위에서 보기'}>
          <IcoCube size={20} />
        </button>
        <button className="ctrl" onClick={locate} aria-label="내 위치"><IcoTarget size={20} /></button>
        {geo && <p className="ctrl-note" role="status">{geo}</p>}
      </div>
    </>
  )
}

// 시험용 고리 — 지도와 칸 수
declare global {
  interface Window {
    __jeomji?: { map: MLMap; cellCount: number }
  }
}
