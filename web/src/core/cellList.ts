// 이 화면 칸 목록 (2026-12-19 — 4번 '화면 남은 것'의 목록 보기. 시안을 보고 이현준님이 A '이 화면 칸 목록'으로 정함, 인수인계/목록보기_시안_1219).
// 지금 지도에 보이는 칸을 칠한 값 순으로 줄 세운다 — 마스터플랜 W7.3 '지도 값은 표로도': 화면 낭독기 · 키보드만 쓰는 사람 ·
// 색을 가리기 어려운 사람도 지도와 같은 값을 글로 읽고, '이 근처에서 가장 높은 칸'을 색으로 짐작하지 않게.
// 값이 없는 칸(칠하지 않음 — 추정 안 함 · 조사 상권 밖)은 차례를 매길 수 없어 줄에서 빼고 몇 칸인지만 말한다
import { distText } from './card'
import { comma } from './format'
import { SHOW_NM, type Show } from './layers'

export type ListOrder = 'hi' | 'lo'

/** 한 번에 세우는 줄 — 지도를 멀리서 보면 화면 안 칸이 수천 개다 */
export const LIST_MAX = 50

/** 지표마다 차례 이름 — [높은 쪽부터, 낮은 쪽부터] */
export const ORDER_NM: Record<Show, readonly [string, string]> = {
  pot: ['높은 순', '낮은 순'],
  rent: ['비싼 순', '싼 순'],
  store: ['많은 순', '적은 순'],
  same: ['많은 순', '적은 순'],
  entry: ['많은 순', '적은 순'],
  unm: ['많은 순', '적은 순'],
}

export interface ListPick {
  /** 줄에 설 칸 — 차례대로, max개까지 */
  ids: number[]
  /** 값이 있는 칸 수 — ids보다 많으면 잘렸다 */
  valued: number
  /** 값이 없는 칸 수 — 줄에서 뺐다 */
  none: number
}

/** 화면 안 칸(seen) → 줄. 값이 같으면 칸 번호 순(지도를 다시 그려도 같은 차례) */
export function listCells(seen: readonly number[], value: (i: number) => number | null, order: ListOrder, max = LIST_MAX): ListPick {
  const vals: [number, number][] = []
  let none = 0
  for (const i of seen) {
    const v = value(i)
    if (v == null || Number.isNaN(v)) none++
    else vals.push([v, i])
  }
  const s = order === 'hi' ? -1 : 1
  vals.sort((a, b) => (a[0] - b[0]) * s || a[1] - b[1])
  return { ids: vals.slice(0, Math.max(0, max)).map((x) => x[1]), valued: vals.length, none }
}

/** 업종에 딸린 지표인가 — 목록 머리에 업종 이름을 붙인다('카페 · 매출 수준'). 가게 수 · 1층 임대료는 업종과 상관없다 */
const BY_KIND: Readonly<Record<Show, boolean>> = { pot: true, same: true, entry: true, unm: true, store: false, rent: false }

/** 목록 머리 — '카페 · 매출 수준(추정) 높은 순' · '가게 수 많은 순'. 매출 수준은 범례 제목처럼 추정이라고 밝힌다 */
export function listHead(show: Show, kindNm: string | null, order: ListOrder): string {
  const nm = show === 'pot' ? `${SHOW_NM.pot}(추정)` : SHOW_NM[show]
  const what = BY_KIND[show] && kindNm ? `${kindNm} · ${nm}` : nm
  return `${what} ${ORDER_NM[show][order === 'hi' ? 0 : 1]}`
}

/** 줄 둘째 줄 — 가까운 역(방향 · 거리)과 반경 300m 가게 수(자리 카드 · 후보 찾기 목록과 같은 말).
 *  가게 수 지도는 줄 오른쪽 값이 그 수라 빼고, 1km 안에 역이 없으면 가게 수만 */
export function rowSub(st: { name: string; m: number; dir: string } | null, n300: number, show: Show): string {
  const parts: string[] = []
  if (st) parts.push(`${st.name}역 ${st.dir} ${distText(st.m)}`)
  if (show !== 'store') parts.push(`반경 300m 가게 ${comma(n300)}곳`)
  return parts.join(' · ')
}

/** 줄에서 뺀 칸 한 줄 — '추정 안 함 칸 3개는 줄에 넣지 않았어요' (빗금 · 빈칸은 지도에서 보인다) */
export function noneText(none: number, short: string): string {
  return `${short} 칸 ${comma(none)}개는 차례를 매길 값이 없어 줄에 넣지 않았어요`
}
