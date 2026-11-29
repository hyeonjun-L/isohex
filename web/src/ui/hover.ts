import { useSyncExternalStore } from 'react'

// 데스크톱 지도에서 마우스를 올린 칸 (화면 다시 잡기 W01 ⑥ · ⑦).
// 지도(MapView)가 쓰고, 칸 말풍선(ui/CellTip)과 범례의 '이 칸' 표시(ui/MapLegend)가 읽는다.
// App 상태에 두지 않는다 — 칸을 옮길 때마다 화면 전체를 다시 그리지 않고, 읽는 두 조각만 다시 그린다.
// 폰(손가락)에서는 쓰지 않는다 — 말풍선 대신 칸을 누르면 자리 카드가 바로 뜬다

/** i = 칸 번호, x · y = 칸 가운데의 화면 자리(지도 틀 왼쪽 위 기준 px), r = 칸 반지름(px) */
export interface Hover {
  i: number
  x: number
  y: number
  r: number
}

let cur: Hover | null = null
const subs = new Set<() => void>()

export function setHover(h: Hover | null) {
  if (h === cur || (h && cur && h.i === cur.i && h.x === cur.x && h.y === cur.y && h.r === cur.r)) return
  cur = h
  for (const f of subs) f()
}

const sub = (f: () => void) => {
  subs.add(f)
  return () => {
    subs.delete(f)
  }
}
const get = () => cur

export function useHover(): Hover | null {
  return useSyncExternalStore(sub, get, () => null)
}

/** 마우스를 올릴 수 있는 화면인가 — 정밀한 포인터(마우스 · 터치패드)가 있고 올려 둘 수 있을 때 */
export function canHover(): boolean {
  return window.matchMedia?.('(hover: hover) and (pointer: fine)').matches ?? false
}
