import { useLayoutEffect, useRef } from 'react'
import { useHover } from './hover'

// 칸 말풍선 — 데스크톱 지도에서 칸에 마우스를 올리면 그 칸 이름과 지금 칠한 값을 한 마디로 (화면 다시 잡기 W01 ⑥ · W02).
// 칸 오른쪽에 띄우고, 자리가 모자라면 왼쪽에. 말풍선은 마우스를 가로막지 않는다(pointer-events: none).
// 누르면 그 칸의 자리 카드가 열리므로 고른 칸에는 띄우지 않는다. 폰에서는 마우스가 없어 뜨지 않는다(ui/hover)

export interface TipText {
  /** '서교동 · 마포구', 번호가 있는 칸은 '8 진관동 · 은평구' */
  title: string
  /** '카페 매출 수준 20% 높음 (추정) · 누르면 자리 카드' */
  sub: string
  /** 번호 핀이 선 칸(후보 · 비교함) — 핀(지름 36px)을 비켜 띄운다 */
  pin?: boolean
}

interface Props {
  text: (i: number) => TipText | null
  /** 고른 칸 — 말풍선을 띄우지 않는다 */
  selected: number | null
  /** 말풍선이 들어가면 안 되는 왼쪽(패널 너비 + 12)과 위쪽(칩 줄 아래) */
  left: number
  top: number
}

const W = 260
const GAP = 10

export default function CellTip({ text, selected, left, top }: Props) {
  const h = useHover()
  const ref = useRef<HTMLDivElement>(null)
  const t = h && h.i !== selected ? text(h.i) : null

  // 자리 잡기 — 말풍선 높이를 잰 뒤에. 칸 가운데보다 34px 위(제목 줄이 칸 높이에 온다), 지도 틀 안으로
  useLayoutEffect(() => {
    // 무대(.stage) 크기 안으로 — 바로 위 부모는 상자 없는 묶음(.stage-bg, display: contents)이라 크기가 0이다 (2026-12-18)
    const el = ref.current, box = el?.closest<HTMLElement>('.stage')
    if (!el || !box || !h || !t) return
    const off = Math.max(h.r + GAP, t.pin ? 26 : 0)
    const right = h.x + off, room = box.clientWidth - 12
    let x = right + W <= room ? right : h.x - off - W
    x = Math.max(left, Math.min(x, room - W))
    const y = Math.max(top, Math.min(h.y - 34, box.clientHeight - el.offsetHeight - 12))
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
  })

  if (!h || !t) return null
  return (
    <div ref={ref} className="cell-tip" role="tooltip" data-testid="cell-tip">
      <div className="ct-t">{t.title}</div>
      <div className="ct-s">{t.sub}</div>
    </div>
  )
}
