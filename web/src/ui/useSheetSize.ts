import { type RefObject, useEffect, useState } from 'react'

/** 폰 — 아래 시트가 지도 아래쪽을 지금 얼마나 덮나(px)와 지도 틀 높이. 데스크톱(패널이 옆에 선다)은 null.
 *  끄는 동안 · 높이가 바뀌는 동안에는 CSS 변수 --sheet-h만 따라가고(범례 · 출처 자리가 시트 위에 붙어 움직인다), 멈추면 값을 낸다
 *  — 지도 여백(setPadding은 화면을 옮긴다)과 범례를 감출지 · 이 화면 칸 목록을 셀지는 멈춘 뒤 한 번만 바뀐다. ready = 두 틀이 그려졌나 */
export function useSheetSize(on: boolean, sheet: RefObject<HTMLElement | null>, stage: RefObject<HTMLElement | null>, ready: boolean): { sheet: number; stage: number } | null {
  const [size, setSize] = useState<{ sheet: number; stage: number } | null>(null)
  useEffect(() => {
    const p = sheet.current, s = stage.current
    if (!on || !ready || !p || !s || typeof ResizeObserver === 'undefined') {
      setSize(null)
      s?.style.removeProperty('--sheet-h')
      return
    }
    let t = 0
    let first = true
    let waited = 0
    const measure = () => {
      const r = s.getBoundingClientRect()
      return { sheet: Math.max(0, Math.round(r.bottom - p.getBoundingClientRect().top)), stage: Math.round(r.height) }
    }
    // 멈췄나 — 마지막 크기 알림 뒤 140ms가 조용하다고 멈춘 것은 아니다. 화면이 드문드문 그려지는 기기(느린 폰 · CI의 시험 브라우저)는
    // 높이가 바뀌는 0.2초 동안 알림 사이가 140ms를 넘는다 — 예전에는 그 알림 때 잰 '오르다 만 높이'를 그대로 냈고, 다 오른 뒤에 또 냈다.
    // 지도 여백이 두 번 바뀌어 지도가 두 번 옮겨 가고, 이 화면 칸 목록은 시트에 가릴 칸까지 센 줄이 섰다가 곧 바뀌었다
    // (2026-12-28 CI #26 폰: 칸 16개 → 10개). 그래서 높이 바뀜(CSS transition)이 끝난 뒤에, 그때 다시 재서 낸다. 끝나지 않는 것에 묶이지 않게 2초까지만 기다린다
    const settle = () => {
      if (waited < 2000 && p.getAnimations?.().some((a) => a.playState === 'running')) {
        waited += 60
        t = window.setTimeout(settle, 60)
        return
      }
      const v = measure()
      s.style.setProperty('--sheet-h', `${v.sheet}px`)
      setSize((o) => (o && o.sheet === v.sheet && o.stage === v.stage ? o : v))
    }
    const check = () => {
      const v = measure()
      s.style.setProperty('--sheet-h', `${v.sheet}px`)
      window.clearTimeout(t)
      if (first) setSize(v)
      else {
        waited = 0
        t = window.setTimeout(settle, 140)
      }
      first = false
    }
    const ro = new ResizeObserver(check)
    ro.observe(p)
    ro.observe(s)
    check()
    return () => {
      ro.disconnect()
      window.clearTimeout(t)
      s.style.removeProperty('--sheet-h')
    }
  }, [on, ready, sheet, stage])
  return size
}
