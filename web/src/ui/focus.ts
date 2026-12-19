// 화면이 바뀐 뒤 초점 옮기기 (2026-12-18 접근성 재 보기) — 찾기에서 자리를 고르거나 자리 카드 ↔ 손익 점검을 오가면
// 누른 것이 사라지며 초점이 쪽 맨 앞(body)으로 갔다. 키보드로는 처음부터 다시 Tab을 눌러야 했고, 화면 낭독기는 바뀐 화면을 읽지 않았다

/** 새로 그려질 요소에 초점을 옮긴다. 자리 카드는 자료를 받는 동안 제목이 없어 wait ms(6초)까지 프레임마다 다시 찾는다.
 *  그 사이 초점이 다른 곳에 가 있으면(사람이 지도나 단추를 눌렀다) 건드리지 않는다 — 초점이 사라졌을 때만 옮긴다 */
export function focusSoon(find: () => HTMLElement | null, wait = 6000): void {
  const until = performance.now() + wait
  const step = () => {
    const a = document.activeElement
    if (a && a !== document.body) return
    const el = find()
    if (el) el.focus({ preventScroll: true })
    else if (performance.now() < until) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

/** 패널의 제목 — 자리 카드 · 손익 점검 · 이 자리에 맞는 업종 · 이 화면 칸 목록 (h2 data-focus) */
export const focusPanel = (k: 'card' | 'check' | 'fit' | 'list') => focusSoon(() => document.querySelector<HTMLElement>(`[data-focus="${k}"]`))
