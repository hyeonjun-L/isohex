import { type CSSProperties, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SORT_NM, defaultSort, sortKeys, type SortKey } from './core/candidates'
import { BE_SKIP, CHECK_DEFAULT, type CheckOver, applyInputs, beFor, isExample, readCheck, rowOf, writeCheck } from './core/check'
import { makeSide, readCmp } from './core/compare'
import { BOX_MAX, type BoxSales, boxRows, readBox, writeBox } from './core/box'
import type { CardInput } from './core/card'
import { dataUrl, loadBase, loadJSON, type BaseData } from './core/data'
import { type FitData, type FitRaw, decodeFit, fitLine, fitRows } from './core/fit'
import { FIND_DEFAULT, MODE_NM, PER_NM, compText, findHead, findWhy, readFind, timeLegend, timeTicks, writeFind, type FindState } from './core/find'
import { type KindIndex, type KindsData, kindIndex } from './core/kinds'
import { type Show, chipsFor, parseShow, pickShow } from './core/layers'
import { type UnmData, UN_GROUP, isUn, unDefaults, unInside, unIntro, unSide, unDoor } from './core/unm'
import type { TravelClient } from './core/travel/client'
import { PROTO_DEFAULT, type Proto, type View } from './map/proto'

// 지도(라이브러리 1MB)는 첫 화면 글자가 뜬 뒤에 받는다
const MapView = lazy(() => import('./map/MapView'))
import Panel from './ui/Panel'
import KindPicker, { type PickMode } from './ui/KindPicker'
import ComparePanel from './ui/ComparePanel'
import UnComparePanel from './ui/UnComparePanel'
import KindSeg from './ui/KindSeg'
import MapBoundary from './ui/MapBoundary'
import { LoadingView, type LoadProg, type StateKind, StatePage } from './ui/StateViews'
import BoxPanel from './ui/BoxPanel'
import ProtoPanel from './ui/ProtoPanel'
import ShowBar from './ui/ShowBar'
import MapLegend, { type MapLegendSpec } from './ui/MapLegend'
import FindPanel, { FindKeys, candTipText } from './ui/FindPanel'
import CellTip, { type TipText } from './ui/CellTip'
import CheckPanel from './ui/CheckPanel'
import CellList from './ui/CellList'
import FitPanel from './ui/FitPanel'
import Home from './ui/Home'
import Tour, { TOUR_STEPS } from './ui/Tour'
import SearchBar from './ui/SearchBar'
import FindStrip, { PickBanner } from './ui/FindStrip'
import { IcoCheck, IcoDown } from './ui/icons'
import { type Sheet, type Tab } from './ui/Panel'
import { ADDR_ON } from './ui/useAddress'
import { cellToLatLng } from 'h3-js'
import { cardInput, useCard, useCardData } from './ui/useCard'
import { useBe, useCheckBase, useCheckRows } from './ui/useCheck'
import { useFind } from './ui/useFind'
import { useLayer } from './ui/useLayer'
import { useNarrow } from './ui/useNarrow'
import { useSheetSize } from './ui/useSheetSize'
import { focusPanel, focusSoon } from './ui/focus'
import { timeText } from './core/travel/times'
import { MAP_COLORS, type Theme } from './map/palette'

// 주소(URL)에 상태를 둔다 — 새로고침·공유해도 같은 화면 (마스터플랜 W7.4)
function readURL() {
  const q = new URLSearchParams(location.search)
  const bop = Number(q.get('bop'))
  const proto: Proto = {
    bldg: (['gray', 'tint', 'off'] as const).find((b) => b === q.get('bldg')) ?? PROTO_DEFAULT.bldg,
    bop: bop > 0 && bop <= 1 ? bop : PROTO_DEFAULT.bop,
    bg: q.get('bg') === 'none' ? 'none' : 'vworld',
  }
  // kind = 상가정보 소분류 코드(업종 247). 예전 주소의 ind(매출 수준 업종)는 그 업종의 첫 코드로 바꿔 읽는다
  // show = 지도에 칠할 지표 — 그 업종의 기본(매출 수준 → 새 가게 → 같은 업종)과 다를 때만 남는다
  // mode=find = 후보 찾기 (기준점 · 가는 법 · 시간 · 조건은 core/find.ts readFind)
  // chk=1 = 고른 칸의 손익 점검 (매물 숫자 in · inx는 core/check.ts readCheck, 견줄 업종을 바꿨으면 bei)
  // cmp=A_B = 업종 둘 견주기(고른 순서), kind는 지금 지도에 칠하는 쪽 — 둘 중 하나여야 한다. 무인 유형(UN-…)은 무인끼리만
  // box=h3_h3… = 비교함에 담은 자리(5곳까지, 모든 화면에서 남는다) · mode=box = 비교함 화면
  // 처음 화면 — 주소에 아무것도 없을 때(또는 mode=home). 동네 보기는 다른 것이 없으면 mode=map을 남긴다
  const m = q.get('mode')
  // unm=1 = 무인매장 묶음으로 바로 들어오는 문(처음 화면 + 업종 고르기 '무인매장') — 열고 나면 pick=two&grp=unm으로 바뀐다
  const unm = q.get('unm') === '1'
  const tab: Tab = m === 'find' ? 'find' : m === 'box' ? 'box' : m === 'home' || (!m && (!q.toString() || unm)) ? 'home' : 'map'
  // pick = 업종 고르기 창(one 하나 · two 둘 골라 견주기 · vs 견줄 업종), grp=unm이면 묶음 '무인매장'을 펼친다
  const pk = q.get('pick')
  const pick: PickMode | null = unm ? 'two' : pk === 'one' || pk === 'two' || pk === 'vs' ? pk : null
  const grp = unm || q.get('grp') === 'unm' ? UN_GROUP : null
  let cmp = readCmp(q.get('cmp'))
  let kind = q.get('kind')
  if (cmp && kind && !cmp.includes(kind)) cmp = null
  if (cmp && !kind) kind = cmp[0]
  // list=1 = 동네 보기의 이 화면 칸 목록 (ui/CellList) — 업종 견주기 중에는 없다
  const list = tab === 'map' && !cmp && q.get('list') === '1'
  return { kind, cmp, ind: q.get('ind'), show: parseShow(q.get('show')), cell: q.get('cell'), view: (q.get('view') === 'top' ? 'top' : '3d') as View, protoOn: q.get('proto') === '1', proto, tab, q, pick: pick === 'vs' && !kind ? null : pick, grp, list }
}

/** 폰 시트가 쉬는 높이 — 비교함 · 손익 점검 · 맞는 업종은 크게, 동네 보기(칸을 고르기 전 · 업종 견주기 아님)는 지도를 크게 보는
 *  '살짝'(화면 다시 잡기 S05 — 지도 625px), 나머지(처음 화면 · 자리 카드 · 후보 찾기)는 반.
 *  무인 유형의 동네 보기는 반 — 안내(명단 · 가맹점 매출 · 창업비)가 네 줄이라 살짝에서는 단추가 잘린다.
 *  이 화면 칸 목록을 열어 둔 동네 보기도 반 — 위 반은 지도, 아래 반은 그 지도의 칸 줄 */
function restSheet(tab: Tab, cell: boolean, full: boolean, pair: boolean, kind: string | null, list = false): Sheet {
  return tab === 'box' || full ? 'full' : tab === 'map' && !cell && !pair && !isUn(kind) && !list ? 'peek' : 'half'
}

function useTheme(): Theme {
  const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
  const [dark, setDark] = useState(mq?.matches ?? false)
  useEffect(() => {
    if (!mq) return
    const f = (e: MediaQueryListEvent) => setDark(e.matches)
    mq.addEventListener('change', f)
    return () => mq.removeEventListener('change', f)
  }, [mq])
  return dark ? 'dark' : 'light'
}

const EMPTY: BaseData = { ver: '', manifest: { ver: '', made: '', snapshot: '', cells: 0, sources: [], excluded: [] }, cells: { h3: [], dong: [], n300: [] }, dongs: [], industries: [], bounds: { type: 'FeatureCollection', features: [] } }

/** WebGL2를 열 수 있나 — 지도(maplibre)는 WebGL2가 있어야 그린다. 못 열면 지도를 만들지 않고 안내(StatePage nogl) */
function hasGL2(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (!gl) return false
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return true
  } catch {
    return false
  }
}

export default function App() {
  const theme = useTheme()
  const init = useMemo(readURL, [])
  const [data, setData] = useState<BaseData | null>(null)
  const [err, setErr] = useState<string | null>(null)
  // 처음 받는 것 넷 — 받는 중 화면(LoadingView)의 목록 · 막대
  const [prog, setProg] = useState<LoadProg>({ base: 'load', kinds: 'wait', entry: 'wait', unm: 'wait' })
  // 지도를 못 그림 — WebGL2가 없거나(먼저 잰다) 지도를 만들다 오류(MapBoundary)
  const [mapFail, setMapFail] = useState<{ kind: StateKind; msg: string } | null>(() => (hasGL2() ? null : { kind: 'nogl', msg: '' }))
  const [kind, setKind] = useState<string | null>(init.kind)
  const [kinds, setKinds] = useState<{ d: KindsData; ix: KindIndex; period: string; fresh: Map<string, number>; unm: UnmData['meta'] | null } | null>(null)
  const [picking, setPicking] = useState<PickMode | null>(init.pick)
  const [pickGroup, setPickGroup] = useState<string | null>(init.pick ? init.grp : null)
  const [pair, setPair] = useState<[string, string] | null>(init.cmp)
  const [box, setBox] = useState<number[]>([])
  const [want, setWant] = useState<Show | null>(init.show)
  const [view, setView] = useState<View>(init.view)
  const [selected, setSelected] = useState<number | null>(null)
  const [proto, setProto] = useState<Proto>(init.proto)
  const [goTo, setGoTo] = useState<{ at: [number, number]; n: number } | null>(null)
  const [tab, setTab] = useState<Tab>(init.tab)
  // 폰 시트 — 쉬는 높이는 restSheet (처음 화면도 반 — 지도를 반 넘게 보인다, 동네 보기는 살짝)
  const [sheet, setSheet] = useState<Sheet>(restSheet(init.tab, !!init.cell, !!init.cell && (init.q.get('chk') === '1' || init.q.get('fit') === '1'), !!init.cmp, init.kind, init.list))
  // 이 화면 칸 목록 — 열었나 · 지도 화면 안 칸(MapView onSeen) · 줄에 마우스나 초점이 간 칸(지도에 테두리)
  const [listing, setListing] = useState(init.list)
  const [seen, setSeen] = useState<number[] | null>(null)
  const [ring, setRing] = useState<number | null>(null)
  const onSeen = useCallback((ids: number[]) => setSeen((s) => (s && s.length === ids.length && s.every((v, k) => v === ids[k]) ? s : ids)), [])
  const [tour, setTour] = useState(0)
  // 지도 위 범례 — 데스크톱의 처음 화면 · 동네 보기는 편 채(단계마다 쉬운 말), 폰과 후보 찾기 · 비교함은 한 줄 막대로 시작한다.
  // 제목 줄을 누른 뒤로는 고른 대로(null = 아직 안 누름)
  const narrow = useNarrow()
  const [legendOpen, setLegendOpen] = useState<boolean | null>(null)
  // 폰 — 아래 시트가 지금 덮는 높이. 지도 여백과 시트 위에 붙는 범례 · 출처가 따른다(ui/useSheetSize)
  const stageRef = useRef<HTMLElement>(null)
  const sheetRef = useRef<HTMLElement>(null)
  // 시트 · 무대가 그려진 뒤에 잰다 — 처음 받는 것 넷이 다 와야 앱 틀이 선다(받는 중 화면 · 9단계)
  const sheetSize = useSheetSize(narrow, sheetRef, stageRef, !!data && !!kinds)
  // 폰 — 높이가 다 바뀌고 잰 값(지도 여백)까지 따라온 시트. 이 화면 칸 목록은 시트가 멈춘 뒤에 센다 —
  // 시트가 오르는 동안 세면 넓은 지도로 센 줄이 섰다가, 여백이 바뀌며 지도가 옮겨 가 곧 다른 줄로 바뀌었다(12-19 시험에서 찾음).
  // 잰 값이 바뀌지 않는 때(내용이 짧아 높이가 같다)를 위해 1.2초 뒤에는 — 높이 바뀜이 끝났으면 — 멈춘 것으로 본다
  const [sheetAt, setSheetAt] = useState<Sheet>(sheet)
  useEffect(() => { setSheetAt(sheet) }, [sheetSize]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const done = () => {
      if (sheetRef.current?.getAnimations?.().some((a) => a.playState === 'running')) t = window.setTimeout(done, 100)
      else setSheetAt(sheet)
    }
    let t = window.setTimeout(done, 1200)
    return () => window.clearTimeout(t)
  }, [sheet])
  // 찾기 칸 — 처음 화면 ③ '이 자리 괜찮을까'를 누르면 찾기 칸으로 가고, 찾은 곳을 고르면 손익 점검까지 연다
  const searchRef = useRef<HTMLInputElement>(null)
  const [q3, setQ3] = useState(false)
  const [fs, setFs] = useState<FindState>({ from: null, ...FIND_DEFAULT })
  const [fromLabel, setFromLabel] = useState<string | null>(null)
  const [pickBase, setPickBase] = useState(false)
  // 후보 찾기 — 조건 시트를 열었나(조건 띠의 [바꾸기] · 칩 줄의 같은 업종 · 순서 칩은 ③ 조건에서), 목록 줄에 손을 올린 후보(지도에 번호 핀)
  const [findEdit, setFindEdit] = useState(false)
  const [findEditAt, setFindEditAt] = useState<'opts' | null>(null)
  const [findHover, setFindHover] = useState<number | null>(null)
  // 손익 점검 — 매물 숫자는 칸을 옮겨도 그대로 둔다(같은 매물 조건으로 여러 자리를 견줘 보게)
  const [checking, setChecking] = useState(init.q.get('chk') === '1')
  const [ci, setCi] = useState<CheckOver>(() => readCheck(init.q))
  const [bei, setBei] = useState<string | null>(init.q.get('bei'))
  // 이 자리에 맞는 업종(거꾸로 찾기) — 고른 칸에서 연다. 자료(ind/all.json)는 처음 열 때 받는다
  const [fitting, setFitting] = useState(init.q.get('fit') === '1' && init.q.get('chk') !== '1')
  const [fitData, setFitData] = useState<FitData | null>(null)
  const [fitErr, setFitErr] = useState(false)
  // 뒤로 가기 — 화면이 바뀔 때(탭 · 자리 카드 · 손익 점검 · 맞는 업종)는 방문 기록을 남기고, 값만 바뀔 때는 덮어쓴다 (W7.16 쓰임새 1)
  const lastScreen = useRef<string | null>(null)
  const lastPick = useRef(false)
  const beforePick = useRef<string | null>(null)
  const waitBack = useRef(false)
  const [histTick, setHistTick] = useState(0)
  const popped = useRef(false)

  useEffect(() => {
    loadBase()
      .then((d) => {
        setData(d)
        const idx = new Map(d.cells.h3.map((h, i) => [h, i]))
        setFs(readFind(init.q, (h) => idx.get(h) ?? -1))
        const bx = readBox(init.q.get('box'), (h) => idx.get(h) ?? -1)
        setBox(bx)
        if (init.tab === 'box' && !bx.length) setTab('map')
        if (init.cell) {
          const i = d.cells.h3.indexOf(init.cell)
          if (i >= 0) setSelected(i)
        }
        setProg({ base: 'done', kinds: 'load', entry: 'load', unm: 'load' })
        const done = <T,>(k: keyof LoadProg) => (v: T) => {
          setProg((p) => ({ ...p, [k]: 'done' }))
          return v
        }
        return Promise.all([
          loadJSON<KindsData>(d.ver, 'kinds/index.json').then(done<KindsData>('kinds')),
          loadJSON<{ meta: { period: string }; ind: { k: string; n: number }[] }>(d.ver, 'entry/index.json').then(done<{ meta: { period: string }; ind: { k: string; n: number }[] }>('entry')),
          loadJSON<UnmData>(d.ver, 'unm/index.json').catch(() => null).then(done<UnmData | null>('unm')), // 무인매장 묶음 — 없는 판이면 업종 247만
        ]).then(([kd, en, unm]) => {
          const ix = kindIndex(kd, d.industries, en.ind, unm)
          setKinds({ d: kd, ix, period: en.meta.period, fresh: new Map(en.ind.map((e) => [e.k, e.n])), unm: unm?.meta ?? null })
          if (init.cmp && (!init.cmp.every((c) => ix.byCode.has(c)) || isUn(init.cmp[0]) !== isUn(init.cmp[1]))) setPair(null)
          if (init.ind && !init.kind) setKind(d.industries.find((x) => x.k === init.ind)?.codes[0] ?? null)
          else if (init.kind && !ix.byCode.has(init.kind)) setKind(null)
        })
      })
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)))
  }, [init])

  // 첫 화면 찾기 — 업종 247 + 무인 6종
  const kindsAll = useMemo(() => (kinds ? { meta: kinds.d.meta, kinds: kinds.ix.all } : null), [kinds])
  // 지도에 칠할 지표 — 업종마다 볼 수 있는 것이 다르다 (core/layers.ts)
  const kindRow = kind && kinds ? kinds.ix.byCode.get(kind) ?? null : null
  const depth = kindRow && kinds ? kinds.ix.depth(kindRow.c) : null
  const chips = useMemo(() => chipsFor(kindRow?.nm ?? null, depth), [kindRow, depth?.pot, depth?.entry]) // eslint-disable-line react-hooks/exhaustive-deps
  const show = pickShow(want, chips)
  const industry = data?.industries.find((x) => x.k === depth?.pot) ?? null
  const unType = kindRow && kinds ? kinds.ix.un.get(kindRow.c) ?? null : null
  const { layer, busy, err: layerErr } = useLayer(data, { show, kind: kindRow, un: unType, pot: industry, poi: kinds?.d.meta.poi ?? '', period: kinds?.period ?? '' })
  const cardData = useCardData(data ?? EMPTY, kinds?.ix ?? null, kind, !!data && (selected != null || tab === 'box'))
  const card = useCard(cardData, data ?? EMPTY, kinds?.ix ?? null, kind, data ? selected : null)

  // 비교함 — 담은 곳마다 카드와 같은 입력으로 줄을 만든다. 이 동네 가게당 월매출은 손익 자료(be/)에서
  const boxOn = tab === 'box' && box.length > 0
  const { base: beBase } = useCheckBase(data ?? EMPTY, !!data && boxOn && !!kindRow && !unType)
  const beInd = beBase && kindRow ? beFor(kindRow.c, beBase.inds) : null
  const { rows: beRows } = useCheckRows(data?.ver ?? '', boxOn && beInd ? beInd.k : null)
  const rows = useMemo(() => {
    if (!boxOn || !data) return null
    const ins = box.map((i) => cardInput(i, cardData, data, kinds?.ix ?? null, kind))
    if (ins.some((x) => !x)) return null
    let sales: (BoxSales | null)[] | null | 'none' = null
    if (kindRow && beBase && !unType) {
      if (!beInd) sales = 'none'
      else if (beRows) {
        sales = box.map((i) => {
          const si = beBase.c2s[i], di = beBase.c2d[i]
          const s = si >= 0 ? rowOf(beRows.S.get(si)) : null
          const d = di >= 0 ? rowOf(beRows.D.get(di)) : null
          return s ? { v: s.sales, where: `상권 ${beBase.sang.nm[si]}`, n: s.n } : d ? { v: d.sales, where: `행정동 ${beBase.dong.nm[di]}`, n: d.n } : null
        })
      }
    }
    return boxRows(ins as CardInput[], sales)
  }, [boxOn, box, data, cardData, kinds, kind, kindRow, unType, beBase, beInd, beRows])
  const boxLook = useMemo(() => {
    if (!boxOn || !data) return null
    const ll = box.map((i) => cellToLatLng(data.cells.h3[i]))
    const lat = ll.map((x) => x[0]), lng = ll.map((x) => x[1]), e = 0.006
    return {
      iso: null,
      base: null,
      cands: box,
      bounds: [[Math.min(...lng) - e, Math.min(...lat) - e], [Math.max(...lng) + e, Math.max(...lat) + e]] as [[number, number], [number, number]],
      fitKey: `box:${box.join('.')}`,
      label: '비교함',
    }
  }, [boxOn, box, data])
  // 데스크톱 패널 너비 — 400px, 비교함은 표 폭(셋이면 780px, 화면 다시 잡기 W03). 지도는 400px 넘게 남긴다
  const panelW = boxOn ? Math.max(400, Math.min(174 + box.length * 202, 780, window.innerWidth - 400)) : 400
  const toggleBox = (i: number) => setBox((b) => (b.includes(i) ? b.filter((x) => x !== i) : b.length < BOX_MAX ? [...b, i] : b))

  // 후보 찾기 — 순서는 고른 것이 이 업종에 있으면 그것, 아니면 기본(매출 수준이 있으면 그것, 없으면 주민 순)
  const sortDef = defaultSort(!!industry)
  const sort: SortKey = fs.sort && sortKeys(!!industry).includes(fs.sort) ? fs.sort : sortDef
  const find = useFind(data, tab === 'find', kindRow, unType, industry?.k ?? null, fs, sort, fromLabel)
  // 지도의 기준점 표시에 이름도('기준점 시청역') — 같은 것이면 같은 객체(MapView가 표시를 다시 만들지 않게)
  const findLook = useMemo(() => (find.look ? { ...find.look, baseLabel: find.fromLabel || null } : null), [find.look, find.fromLabel])
  const setFind = (p: Partial<FindState>) => setFs((s) => ({ ...s, ...p, ...(p.sort ? { sort: p.sort === sortDef ? null : p.sort } : {}) }))
  // 업종을 바꾸면 같은 업종 상한과 순서는 그 업종 기본으로 (단계가 업종마다 다르다)
  const prevKind = useRef(kind)
  useEffect(() => {
    if (prevKind.current === kind) return
    prevKind.current = kind
    setFs((s) => ({ ...s, comp: -1, sort: null }))
    setBei(null)
  }, [kind])
  // 업종 견주기 — 지도에 칠하는 업종이 둘 중 하나가 아니게 되면(머리줄에서 다른 업종을 고르면) 끝낸다
  useEffect(() => {
    if (pair && (!kind || !pair.includes(kind))) setPair(null)
  }, [kind, pair])
  const be = useBe(data?.ver ?? '', !!picking || !!pair)
  const beCodes = useMemo(() => (be ? new Set(be.ind.flatMap((d) => d.codes).filter((c) => !BE_SKIP.has(c))) : null), [be])
  const sides = useMemo(() => {
    if (!pair || !kinds || !be || !data) return null
    const [a, b] = pair.map((c) => kinds.ix.byCode.get(c))
    if (!a || !b || isUn(a.c)) return null
    return [a, b].map((k) => makeSide(k, kinds.ix.depth(k.c).pot, data.industries, be.ind, kinds.fresh))
  }, [pair, kinds, be, data])
  // 무인 둘 견주기 — 매출 · 창업비는 정보공개서 브랜드 값 (core/unm.ts)
  const unSides = useMemo(() => {
    if (!pair || !kinds || !be) return null
    const [a, b] = pair.map((c) => kinds.ix.un.get(c))
    if (!a || !b) return null
    return [a, b].map((u) => unSide(u, kinds.ix.byCode, be.ind))
  }, [pair, kinds, be])
  const pairKinds = pair && kinds ? pair.map((c) => kinds.ix.byCode.get(c)).filter((k) => !!k).map((k) => ({ c: k!.c, nm: k!.nm })) : null
  // 손익 점검 숫자 — 바꾼 것만 들고 있고, 나머지는 업종의 예시 값 (무인 유형은 면적 · 초기 투자 · 층이 브랜드 값)
  const chkDef = useMemo(() => (unType ? unDefaults(unType) : CHECK_DEFAULT), [unType])
  const inp = useMemo(() => ({ ...chkDef, ...ci }), [chkDef, ci])
  // 고른 칸이 풀리면 손익 점검도 닫는다 (처음 열 때 주소의 chk=1은 칸을 고를 때까지 기다린다)
  const prevSel = useRef(selected)
  useEffect(() => {
    if (prevSel.current != null && selected == null) {
      setChecking(false)
      setFitting(false)
    }
    prevSel.current = selected
  }, [selected])
  const ctx = useMemo(() => {
    if (tab !== 'find' || selected == null || !find.times) return null
    if (!find.result || !find.query || !find.base || !kindRow) return { head: `${MODE_NM[fs.by]} ${timeText(find.times[selected])}`, why: '' }
    return { head: findHead(selected, find.result, find.query.times, fs.by), why: findWhy(selected, find.base.grid, find.query, find.result, kindRow.nm, fs.by) }
  }, [tab, selected, find.times, find.result, find.query, find.base, kindRow, fs.by])

  // 지도 위 범례 — 지금 지도에 칠한 것의 색 단계. 후보 찾기는 시간 띠, 나머지는 고른 지표(처음 화면 · 비교함에서도 보인다)
  const legend = useMemo((): MapLegendSpec | null => {
    if (tab === 'find') {
      if (!find.look) return null
      const cols = MAP_COLORS.time[theme], tl = timeLegend(fs.min)
      return {
        title: `기준점에서 ${MODE_NM[fs.by]}로 걸리는 시간${fs.by !== 'walk' ? ` — ${PER_NM[fs.at]}` : ''}`,
        sub: null,
        items: tl.map((it) => ({ label: it.label, color: cols[it.c] })),
        codes: tl.map((it) => it.c),
        none: null,
        ...timeTicks(fs.min),
        mid: null,
      }
    }
    if (!layer) return null
    const cols = MAP_COLORS[layer.show][theme]
    const { words, ...lg } = layer.legend
    return { ...lg, items: lg.items.map((it) => ({ label: it.label, color: cols[it.c] })), codes: lg.items.map((it) => it.c), ends: words ? [words.lo, words.hi] : null, mid: words?.mid ?? null }
  }, [tab, find.look, fs.by, fs.at, fs.min, layer, theme])
  // 후보 찾기 · 비교함은 후보 · 담은 곳을 화면에 맞춰 보여 주므로 왼쪽 위 모서리에도 번호가 온다 — 범례를 접어 덜 가리게
  const legendIsOpen = legendOpen ?? (!narrow && (tab === 'map' || tab === 'home'))
  // 업종 둘 견주기 — 칠할 업종 바꾸기 [A 지도 | B 지도]. 8단계부터 시트 안(견주기 머리 아래 · 자리 카드 위)이라 지도를 가리지 않는다
  const segOn = tab === 'map' && !!(sides || unSides) && pairKinds?.length === 2
  const seg = segOn && pairKinds ? <KindSeg pair={pairKinds} active={kind} onActive={setKind} /> : null
  // 지도 위쪽을 덮는 것의 높이 — 폰은 찾기 칸(12 + 48) + 칩 줄(8 + 56) = 124, 데스크톱은 칩 줄(12 + 44 + 12) = 68.
  // 범례는 아래(폰은 시트 위, 데스크톱은 왼쪽 아래)로 옮겼다. 고른 칸 · 맞춰 보는 범위가 그 아래에 온다 (MapView viewPadding)
  // 지도에서 기준점을 찍는 동안(폰)은 칩 줄이 빠지고 맨 위 먹색 띠(12 + 56)만 — 72
  const picking1 = narrow && tab === 'find' && pickBase
  const mapTop = narrow ? (picking1 ? 72 : 124) : 68
  // 폰 범례가 설 높이 — 칩 줄 아래부터 시트 위 끝(12px 띄움)까지. 모자라면 범례를 감춘다(ui/MapLegend)
  const legendRoom = narrow && sheetSize ? sheetSize.stage - sheetSize.sheet - 12 - mapTop - 8 : null
  // 칸마다 색 번호 — 지도와 범례의 '이 칸' 표시가 함께 쓴다
  const mapClasses = tab === 'find' ? find.classes : layer?.classes ?? null
  // 칸 말풍선(데스크톱, W01 ⑥ · W02) — 칸 이름(번호 핀이 선 칸은 번호부터) · 지금 칠한 값 한 마디 · 누르면 무엇이 되나.
  // 후보는 목록 줄과 같은 말로 시간 · 값 · 가까운 역
  const tipText = (i: number): TipText | null => {
    if (!data) return null
    const [dong, gu] = data.dongs[data.cells.dong[i]].split('|')
    const look = tab === 'find' ? findLook : boxLook
    const no = look ? look.cands.indexOf(i) + 1 : 0
    const title = `${no ? `${no} ` : ''}${dong} · ${gu}`
    if (tab === 'find' && pickBase) return { title, sub: '누르면 여기가 기준점' }
    if (tab === 'find') {
      if (no && find.query && find.base) return { title, sub: candTipText(find, i, sort, fs.by, industry, kindRow), pin: true }
      const t = find.times?.[i]
      return { title, sub: t != null && find.look ? `기준점에서 ${MODE_NM[fs.by]} ${timeText(t)} · 누르면 자리\u00a0카드` : '누르면 자리\u00a0카드' }
    }
    return { title, sub: layer ? `${layer.cellText(i)} · 누르면 자리\u00a0카드` : '누르면 자리\u00a0카드', pin: no > 0 }
  }

  // 화면 옮기기 — 폰 시트는 그 화면이 쉬는 높이로(restSheet). 업종 둘을 고르고 오면 견주기라 반(sh)
  const go = (t: Tab, sh?: Sheet, k: string | null = kind) => {
    setTab(t)
    setSelected(null)
    setPickBase(false)
    setFindEdit(false)
    setFindHover(null)
    setChecking(false)
    setFitting(false)
    setQ3(false)
    setListing(false)
    setSeen(null)
    setRing(null)
    if (t === 'home') setPair(null)
    if (t === 'box') setView('top') // 비교함은 위에서 보기 + 번호 (W7.5 카메라)
    setSheet(sh ?? restSheet(t, false, false, !!pair, k))
  }
  // 후보 찾기 조건 시트 — 열면 폰 시트를 크게, 닫으면 반(목록)
  const openFindEdit = (at: 'opts' | null = null) => {
    setSelected(null)
    setPickBase(false)
    setFindHover(null)
    setFindEdit(true)
    setFindEditAt(at)
    setSheet('full')
  }
  const closeFindEdit = () => {
    setFindEdit(false)
    setSheet('half')
  }
  // 지도에서 기준점 찍기 — 조건 시트를 닫고 시트를 살짝, 맨 위에 먹색 띠. [취소]면 조건 시트로 돌아간다. 찍으면 목록(반)
  const pickOn = (on: boolean) => {
    setSelected(null)
    setFindHover(null)
    setPickBase(on)
    setFindEdit(!on)
    setSheet(on ? 'peek' : 'full')
  }
  const basePicked = (i: number) => {
    setFind({ from: i })
    setFromLabel(null)
    setPickBase(false)
    setFindEdit(false)
    setSelected(null)
    setSheet('half')
  }
  // 칸 누르기 — 처음 화면 지도도 동네 보기라, 칸을 누르면 동네 보기로 넘어가 그 자리 카드
  // 동네 보기는 살짝에서 쉬다가 칸을 고르면 반(자리 카드), 고른 칸을 지우면 다시 살짝
  const onCell = (i: number | null) => {
    if (i != null && tab === 'home') {
      setTab('map')
      setSheet('half')
      setTour(0)
    } else if (tab === 'map' && !pair) {
      if (i != null && sheet === 'peek') setSheet('half')
      if (i == null) setSheet(restSheet('map', false, false, false, kind, listing))
    }
    // 이 화면 칸 목록에서 연 카드를 '← 목록'으로 닫으면 — 그 칸 줄로 초점을 돌려준다(줄이 없으면 목록 제목)
    if (i == null && listing && selected != null) {
      const was = selected
      focusSoon(() => document.querySelector<HTMLElement>(`[data-cell="${was}"]`) ?? document.querySelector<HTMLElement>('[data-focus="list"]'))
    }
    setSelected(i)
  }
  // 이 화면 칸 목록 — 열면 폰 시트는 반(위는 지도, 아래는 줄)이고 초점은 목록 제목, 닫으면 [이 화면 칸 목록] 단추로
  const openList = () => {
    setListing(true)
    setRing(null)
    setSheet('half')
    focusPanel('list')
  }
  const closeList = () => {
    setListing(false)
    setSeen(null)
    setRing(null)
    setSheet(restSheet('map', false, false, !!pair, kind))
    focusSoon(() => document.querySelector<HTMLElement>('[data-testid="list-open"]'))
  }
  const pickFromList = (i: number) => {
    onCell(i)
    focusPanel('card')
  }
  // 업종 고르기 — 하나(머리줄 · 패널) · 둘(첫 화면 ①) · 견줄 업종(동네 보기 '다른 업종과 견주기')
  const onPickOne = (c: string | null) => {
    setPicking(null)
    setPickGroup(null)
    if (picking === 'vs') {
      if (c && kind) {
        setPair([kind, c])
        setSheet('half')
        setListing(false) // 업종 견주기는 안내 칸 자리에 선다 — 칸 목록은 닫는다
        setSeen(null)
        setRing(null)
      }
      return
    }
    setKind(c)
    if (tab === 'home') go('map', undefined, c)
    else if (tab === 'map' && selected == null && !pair) setSheet(restSheet('map', false, false, false, c, listing))
  }
  const onPickTwo = (a: string, b: string | null) => {
    setPicking(null)
    setPickGroup(null)
    setKind(a)
    setPair(b ? [a, b] : null)
    go('map', b ? 'half' : 'peek')
  }
  const openCheck = () => {
    setFitting(false)
    setChecking(true)
    setSheet('full')
    focusPanel('check')
  }
  const flyTo = (cell: number) => {
    const [lat, lng] = cellToLatLng(data!.cells.h3[cell])
    setGoTo((g) => ({ at: [lng, lat], n: (g?.n ?? 0) + 1 }))
  }
  // 예시로 보기 — 카페 · 후보 찾기(시청역 · 자동차 30분) → 1번 후보 카드 → 끝
  const startExample = () => {
    setKind('I21201')
    setFs({ from: null, ...FIND_DEFAULT })
    setFromLabel(null)
    go('find')
    setTour(1)
  }
  const tourNext = () => {
    if (tour === 1 && find.result?.list[0] != null) setSelected(find.result.list[0])
    if (tour === 2) setSelected(null)
    setTour(tour >= TOUR_STEPS.length ? 0 : tour + 1)
  }

  // 시안 비교판(?proto=1)에서만 — 이동 시간 일꾼을 시험(Playwright)이 부를 수 있게 둔다. 처음 부를 때 그래프(2.6MB)를 받는다
  useEffect(() => {
    if (!data || !init.protoOn) return
    let client: TravelClient | null = null
    window.__jeomjiTravel = async () => {
      const { TravelClient } = await import('./core/travel/client')
      client ??= new TravelClient(new URL(dataUrl(data.ver, 'graph/mv.json'), window.location.href).href)
      return client
    }
    return () => {
      client?.terminate()
      delete window.__jeomjiTravel
    }
  }, [data, init.protoOn])

  useEffect(() => {
    if (!data) return
    const q = new URLSearchParams()
    if (kind) q.set('kind', kind)
    if (tab === 'find') writeFind(q, fs, data.cells.h3)
    else if (tab === 'map' && kinds && show !== pickShow(null, chips)) q.set('show', show)
    if (tab === 'map' && pair) q.set('cmp', pair.join('_'))
    if (tab === 'map' && listing && !pair) q.set('list', '1')
    writeBox(q, box, data.cells.h3)
    if (tab === 'box') q.set('mode', 'box')
    if (selected != null) q.set('cell', data.cells.h3[selected])
    if (checking && selected != null) {
      q.set('chk', '1')
      writeCheck(q, ci)
      if (bei) q.set('bei', bei)
    }
    if (fitting && !checking && selected != null) q.set('fit', '1')
    if (picking) {
      q.set('pick', picking)
      if (pickGroup === UN_GROUP) q.set('grp', 'unm')
    }
    if (view === 'top') q.set('view', 'top')
    // 시안 비교 설정도 주소에 남긴다 — 고른 조합을 그대로 공유할 수 있게
    if (init.protoOn) q.set('proto', '1')
    if (proto.bldg !== PROTO_DEFAULT.bldg) q.set('bldg', proto.bldg)
    if (proto.bop !== PROTO_DEFAULT.bop && proto.bop != null) q.set('bop', String(proto.bop))
    if (proto.bg !== PROTO_DEFAULT.bg) q.set('bg', proto.bg)
    // 처음 화면은 주소가 비어 있을 때 — 다른 것이 남으면 mode=home, 동네 보기가 비면 mode=map
    if (tab === 'home' && q.toString()) q.set('mode', 'home')
    if (tab === 'map' && !q.toString()) q.set('mode', 'map')
    const s = q.toString()
    const url = s ? `?${s}` : location.pathname
    const screen = `${tab}|${selected != null ? 'cell' : ''}|${selected != null && checking ? 'chk' : ''}|${selected != null && fitting && !checking ? 'fit' : ''}|${picking ? 'pick' : ''}|${tab === 'map' && listing && !pair ? 'list' : ''}`
    if (waitBack.current) return // 창을 닫으며 뒤로 가는 중 — popstate가 오면 다시 쓴다
    // 업종 고르기 창은 열 때만 기록을 남긴다. 고르거나 닫으면 — 창을 열기 전 화면 그대로면 그 기록으로 돌아가 주소만 고치고,
    // 화면이 바뀌었으면(첫 화면에서 골라 동네 보기로) 창의 기록을 덮어쓴다. 어느 쪽이든 뒤로 가도 창이 다시 뜨지 않는다
    const closingPick = !popped.current && lastPick.current && !picking
    if (closingPick && screen === beforePick.current) {
      lastScreen.current = screen
      lastPick.current = false
      waitBack.current = true
      setTimeout(() => { if (waitBack.current) { waitBack.current = false; setHistTick((n) => n + 1) } }, 600) // popstate가 오지 않을 때
      history.back()
      return
    }
    const push = !popped.current && lastScreen.current != null && lastScreen.current !== screen && !closingPick
    if (picking && !lastPick.current) beforePick.current = lastScreen.current
    popped.current = false
    lastScreen.current = screen
    lastPick.current = !!picking
    if (push) history.pushState(null, '', url)
    else history.replaceState(null, '', url)
  }, [data, kind, kinds, show, chips, selected, view, proto, init.protoOn, tab, fs, checking, fitting, ci, bei, pair, box, picking, pickGroup, listing, histTick])

  // 뒤로 · 앞으로 — 주소에서 상태를 다시 읽는다 (업종 고르기 창 · 예시로 보기는 닫는다)
  useEffect(() => {
    if (!data) return
    const idx = new Map(data.cells.h3.map((h, i) => [h, i]))
    const look = (h: string) => idx.get(h) ?? -1
    const onPop = () => {
      if (waitBack.current) { // 업종 고르기 창을 닫으며 돌아온 것 — 상태는 그대로 두고 주소만 다시 쓴다
        waitBack.current = false
        setHistTick((n) => n + 1)
        return
      }
      const u = readURL()
      const c = u.cell ? look(u.cell) : -1
      const chk = u.q.get('chk') === '1' && c >= 0
      popped.current = true
      setPicking(u.pick)
      setPickGroup(u.pick ? u.grp : null)
      setTour(0)
      setPickBase(false)
      setFindEdit(false)
      setFindHover(null)
      setKind(u.kind && (!kinds || kinds.ix.byCode.has(u.kind)) ? u.kind : null)
      setPair(u.cmp)
      setWant(u.show)
      setView(u.view)
      setTab(u.tab)
      setSelected(c >= 0 ? c : null)
      setChecking(chk)
      setFitting(u.q.get('fit') === '1' && c >= 0 && !chk)
      setCi(readCheck(u.q))
      setBei(u.q.get('bei'))
      setFs(readFind(u.q, look))
      setBox(readBox(u.q.get('box'), look))
      setListing(u.list)
      setRing(null)
      if (!u.list) setSeen(null)
      setSheet(restSheet(u.tab, c >= 0, chk || (u.q.get('fit') === '1' && c >= 0), !!u.cmp, u.kind, u.list))
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [data, kinds])

  // 맞는 업종 자료 — 처음 열 때 한 번
  useEffect(() => {
    if (!data || !fitting || fitData) return
    let live = true
    setFitErr(false)
    loadJSON<FitRaw>(data.ver, 'ind/all.json').then((r) => live && setFitData(decodeFit(r))).catch(() => live && setFitErr(true))
    return () => { live = false }
  }, [data, fitting, fitData])
  const fitModel = useMemo(() => (data && fitData && fitting && selected != null ? fitRows(fitData, data.industries, selected) : null), [data, fitData, fitting, selected])

  // 상태 화면 (화면 다시 잡기 S15–S17) — 지도를 못 그림 · 자료를 못 받음 · 받는 중(처음 받는 것 넷이 다 올 때까지)
  if (mapFail) return <StatePage kind={mapFail.kind} detail={mapFail.msg || null} />
  if (err) return <StatePage kind="data" detail={err} />
  if (!data || !kinds) return <LoadingView prog={prog} cells={data?.cells.h3.length ?? null} narrow={narrow} placeholder={ADDR_ON ? '주소 · 동네 · 역 · 업종 찾기' : '동네 · 역 · 업종 찾기'} />

  const pickerOpen = !!picking && !!kinds
  // 이 화면 칸 목록이 보이는 동안만 지도가 화면 안 칸을 센다 — 폰에서 시트를 크게 펴 읽는 동안은 지도가 가려 줄을 그대로 두고,
  // 시트 높이가 바뀌는 중에도 기다린다(sheetAt)
  const listOn = tab === 'map' && listing && !pair
  const listShown = listOn && selected == null
  // 건너뛰기 단추 — 찾기 칸, 폰 후보 찾기라 찾기 칸 자리에 조건 띠가 섰으면 그 띠의 첫 단추
  const skipToSearch = () => {
    const to = searchRef.current ?? document.querySelector<HTMLElement>('.topbar button') ?? sheetRef.current?.querySelector<HTMLElement>('button, a[href], input')
    to?.focus()
  }

  // 찾기 칸 — 폰은 지도 위 맨 위, 데스크톱은 패널 맨 위. 후보 찾기는 폰에서 그 자리에 조건 띠가 선다
  const search = (
    <SearchBar
      data={data}
      kinds={kindsAll}
      onKind={(c) => { setKind(c); if (tab === 'home') go('map'); focusSoon(() => document.querySelector<HTMLElement>('[data-testid="kind-btn"]')) }}
      onPlace={(p) => { const chk = q3; go('map'); setSelected(p.cell); flyTo(p.cell); if (chk) openCheck(); else focusPanel('card') }}
      onHome={() => { go('home'); setTour(0) }}
      box={box.length > 0 && tab !== 'box' ? { n: box.length, onOpen: () => { go('box'); setTour(0) } } : null}
      hint={q3 ? (ADDR_ON ? '매물 주소(망원로 23)나 동 · 역 이름을 넣으면 그 자리 손익 점검이 열려요.' : '매물이 있는 동이나 역 이름을 넣으면 그 자리 손익 점검이 열려요.') : null}
      onHintEnd={() => setQ3(false)}
      inputRef={searchRef}
    />
  )
  const strip = tab !== 'find' ? null : pickBase ? (
    <PickBanner onCancel={() => pickOn(false)} />
  ) : (
    <FindStrip
      label={find.fromLabel ? `${find.fromLabel} · ${MODE_NM[fs.by]} ${fs.min}분${fs.by !== 'walk' ? ` · ${PER_NM[fs.at]}` : ''}` : '후보 찾기'}
      onEdit={() => openFindEdit()}
      onEnd={() => { go('map'); setTour(0) }}
    />
  )
  // 후보 찾기 칩 — 비슷한 자리만(켜고 끄기) · 같은 업종 · 순서(조건 시트 ③으로). 글자는 조건 요약(시험은 opts-sum)
  const findChips = tab === 'find' && kindRow ? (
    <span className="find-chips" data-testid="opts-sum">
      {find.kind?.band && (
        <button className="show-chip" aria-pressed={fs.like} onClick={() => setFind({ like: !fs.like })} data-testid="chip-like">
          {fs.like && <IcoCheck size={16} />}비슷한 자리만
        </button>
      )}
      <button className="show-chip" onClick={() => openFindEdit('opts')} data-testid="chip-comp">같은 업종 {compText(fs.comp)}</button>
      <button className="show-chip" onClick={() => openFindEdit('opts')} data-testid="chip-sort">{SORT_NM[sort]}</button>
    </span>
  ) : null
  // 업종 칩 — 칩 줄 맨 앞(머리줄의 업종 단추를 옮겼다)
  const kindChip = (
    <button className="kind-chip" onClick={() => setPicking('one')} disabled={!kinds} aria-haspopup="dialog" aria-label={`업종 ${kindRow?.nm ?? '고르기'}`} data-testid="kind-btn">
      <span className="kc-nm">{kindRow?.nm ?? '업종 고르기'}</span>
      <IcoDown size={16} />
    </button>
  )

  return (
    <div className="app">
      <main className="stage" ref={stageRef} style={{ '--pw': `${panelW}px`, '--map-top': `${mapTop}px` } as CSSProperties}>
        {/* 업종 고르기 창(aria-modal)이 열리면 뒤쪽을 통째로 inert — 창 뒤의 지도 · 패널에 초점이 가지 않게 (2026-12-18 접근성) */}
        <div className="stage-bg" inert={pickerOpen || undefined}>
        {/* 건너뛰기 — Tab을 처음 누르면 나타난다. 지도 · 지도 단추 · 칩(Tab 열한 번)을 건너 찾기 칸으로 */}
        <button className="skip" onClick={skipToSearch} data-testid="skip">{narrow && strip ? '위 조건 띠로 건너뛰기' : '찾기 칸으로 건너뛰기'}</button>
        <MapBoundary onFail={(e) => setMapFail({ kind: /webgl/i.test(e.message) ? 'nogl' : 'map', msg: e.message })}>
        <Suspense fallback={<div className="map map-wait" aria-busy="true" />}>
        <MapView
          data={data}
          classes={mapClasses}
          mode={tab === 'find' ? 'time' : layer?.show ?? 'store'}
          hatch={(tab === 'map' || tab === 'home') && layer?.legend.none?.look === 'hatch'}
          theme={theme}
          view={view}
          onView={setView}
          selected={selected}
          onSelect={onCell}
          proto={proto}
          goTo={goTo}
          fade={tab === 'find' ? find.fade : null}
          find={tab === 'find' ? findLook : boxLook}
          hl={tab === 'find' ? findHover : null}
          picking={tab === 'find' && pickBase}
          onPick={basePicked}
          bottom={sheetSize?.sheet ?? null}
          panelW={panelW}
          top={mapTop}
          onSeen={listShown && !(narrow && (sheet === 'full' || sheetAt !== sheet)) ? onSeen : null}
          ring={listShown ? ring : null}
        />
        </Suspense>
        </MapBoundary>
        {!narrow && <CellTip text={tipText} selected={selected} left={panelW + 12} top={mapTop} />}
        {/* 폰 — 지도 위 맨 위에 떠 있는 찾기 칸(후보 찾기면 조건 띠) */}
        {narrow && <div className="topbar">{strip ?? search}</div>}
        {/* 칩 줄 — 업종 칩 + 칠할 것(처음 화면 · 동네 보기), 그 아래 알림 · 예시 안내. 폰은 찾기 칸 아래, 데스크톱은 패널 오른쪽 위 */}
        <div className="map-top">
          {!picking1 && <ShowBar
            lead={<>{kindChip}{findChips}</>}
            chips={tab === 'map' || tab === 'home' ? chips : []}
            show={show}
            busy={busy}
            err={layerErr}
            onPick={setWant}
          />}
          {tour > 0 && tab === 'find' && (
            <Tour step={tour} ready={!!find.result} onNext={tourNext} onEnd={() => { setTour(0); setSelected(null) }} />
          )}
        </div>
        {/* 범례 — 폰은 시트 위에 붙어 함께 움직이고, 데스크톱은 지도 왼쪽 아래 */}
        {legend && !picking1 && (
          <div className="legend-dock">
            <MapLegend
              spec={legend}
              theme={theme}
              open={legendIsOpen}
              onToggle={() => setLegendOpen(!legendIsOpen)}
              room={legendRoom}
              extra={tab === 'find' ? <FindKeys min={fs.min} kind={!!kindRow} fade={MAP_COLORS.time[theme][1]} /> : null}
              foot={tab === 'find' && kindRow && find.result ? <><span className="sw-dot" aria-hidden="true" />후보 — 번호는 목록에</> : null}
              classes={mapClasses}
              sel={selected}
              here={!narrow}
            />
          </div>
        )}
        {init.protoOn && (
          <ProtoPanel proto={proto} onChange={setProto} onGo={(at) => setGoTo((g) => ({ at, n: (g?.n ?? 0) + 1 }))} />
        )}
        <Panel
          data={data}
          industry={industry}
          kind={kindRow}
          unIntro={unType && kindRow && kinds ? unIntro(unType, kindRow, kinds.ix.byCode) : null}
          card={card}
          show={layer?.show ?? null}
          selected={selected}
          onClear={() => onCell(null)}
          tab={tab}
          sheet={sheet}
          onSheet={setSheet}
          narrow={narrow}
          head={narrow ? null : <>{search}{strip}</>}
          asideRef={sheetRef}
          theme={theme}
          ctx={ctx}
          onVs={kindRow && kinds ? () => setPicking('vs') : null}
          list={listOn ? (
            <CellList data={data} layer={layer} kindNm={kindRow?.nm ?? null} seen={seen} theme={theme} onPick={pickFromList} onRing={setRing} onClose={closeList} />
          ) : null}
          onList={tab === 'map' && layer ? openList : null}
          cmp={tab !== 'map' || !pair ? null : sides && be && kinds ? (
            <ComparePanel
              a={sides[0]}
              b={sides[1]}
              meta={{ poi: kinds.d.meta.poi, period: kinds.period, year: be.meta.year }}
              inside={sides.flatMap((x) => unInside(x.k, [...kinds.ix.un.values()]).map((u) => ({ kind: x.k.nm, un: u.nm })))}
              seg={seg}
              onEnd={() => { setPair(null); setSheet(restSheet('map', false, false, false, kind)) }}
              onFind={(c) => { setKind(c); go('find') }}
            />
          ) : unSides && be && kinds?.unm ? (
            <UnComparePanel
              a={unSides[0]}
              b={unSides[1]}
              card={be.meta.card}
              meta={{ ftc: kinds.unm.ftc, list: kinds.unm.list }}
              seg={seg}
              onEnd={() => { setPair(null); setSheet(restSheet('map', false, false, false, kind)) }}
              onFind={(c) => { setKind(c); go('find') }}
            />
          ) : (
            <section className="kcmp" aria-busy="true"><p className="hint">두 업종을 견줄 자료를 받는 중이에요…</p></section>
          )}
          seg={seg}
          onCheck={openCheck}
          width={panelW}
          boxBtn={selected != null ? { boxed: box.includes(selected), full: box.length >= BOX_MAX, onBox: () => toggleBox(selected) } : null}
          box={
            <BoxPanel
              box={box}
              heads={box.map((i) => {
                const [dg, gu] = data.dongs[data.cells.dong[i]].split('|')
                return { title: dg, sub: gu }
              })}
              rows={rows}
              kindNm={kindRow?.nm ?? null}
              onCard={setSelected}
              onRemove={toggleBox}
              onClear={() => setBox([])}
              onPickKind={() => setPicking('one')}
              onMap={() => go('map')}
              narrow={narrow}
            />
          }
          check={checking && selected != null ? (
            <CheckPanel
              data={data}
              cell={selected}
              kind={kindRow}
              un={unType && kinds ? { u: unType, byCode: kinds.ix.byCode } : null}
              inp={inp}
              example={isExample(ci)}
              onInp={(p) => setCi((c) => applyInputs(c, p, chkDef))}
              onReset={() => setCi({})}
              bei={bei}
              onBei={setBei}
              onBack={() => { setChecking(false); focusPanel('card') }}
              onPickKind={() => setPicking('one')}
            />
          ) : null}
          onFit={selected != null ? () => { setChecking(false); setFitting(true); setSheet('full'); focusPanel('fit') } : null}
          fit={fitting && !checking && selected != null ? (
            <FitPanel
              title={data.dongs[data.cells.dong[selected]].split('|').join(' · ')}
              model={fitModel}
              err={fitErr}
              line={fitModel ? fitLine(data.dongs[data.cells.dong[selected]].split('|')[0], fitModel) : null}
              onBack={() => { setFitting(false); focusPanel('card') }}
              onKind={(c) => { setKind(c); setPair(null); setFitting(false); focusPanel('card') }}
            />
          ) : null}
          onFindHere={() => {
            if (selected == null) return
            setFind({ from: selected })
            setFromLabel(null)
            go('find')
          }}
          home={
            <Home
              data={data}
              kinds={kindsAll}
              onKind={(c) => { setKind(c); go('map') }}
              onPlaceQ={() => { setQ3(true); searchRef.current?.focus() }}
              onPickKind={() => setPicking('two')}
              onUnm={kinds?.ix.groups.has(UN_GROUP) ? () => { setPickGroup(UN_GROUP); setPicking('two') } : null}
              unDoor={kinds && kinds.ix.un.size ? unDoor([...kinds.ix.un.values()]) : null}
              onFind={() => go('find')}
              onExample={startExample}
            />
          }
          find={
            <FindPanel
              data={data}
              kind={kindRow}
              pot={industry}
              s={fs}
              sort={sort}
              f={find}
              picking={pickBase}
              onChange={setFind}
              onBase={(cell, label) => { setFind({ from: cell }); setFromLabel(label); setPickBase(false); setSelected(null) }}
              onPicking={pickOn}
              onPickKind={() => setPicking('one')}
              onSelect={setSelected}
              edit={findEdit}
              onEdit={(on) => (on ? openFindEdit() : closeFindEdit())}
              editAt={findEditAt}
              onHover={setFindHover}
            />
          }
        />
        </div>
        {picking && kinds && (
          <KindPicker
            ix={kinds.ix}
            current={kind}
            mode={picking}
            initGroup={pickGroup}
            beCodes={beCodes}
            onPick={onPickOne}
            onTwo={onPickTwo}
            onClose={() => { setPicking(null); setPickGroup(null) }}
          />
        )}
      </main>
    </div>
  )
}

declare global {
  interface Window {
    /** 시안 비교판에서만 — 이동 시간 일꾼 (시험용) */
    __jeomjiTravel?: () => Promise<TravelClient>
  }
}
