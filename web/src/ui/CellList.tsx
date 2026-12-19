import { useEffect, useMemo, useState } from 'react'
import { LIST_MAX, ORDER_NM, type ListOrder, listCells, listHead, noneText, rowSub } from '../core/cellList'
import type { BaseData } from '../core/data'
import { comma } from '../core/format'
import { cellCenters } from '../core/grid'
import type { Layer } from '../core/layers'
import { type PlaceIndex, stationFrom } from '../core/places'
import { MAP_COLORS, type Theme } from '../map/palette'
import { canHover } from './hover'
import { IcoClose } from './icons'
import { loadPlaces } from './loadPlaces'

// 이 화면 칸 목록 (2026-12-19, core/cellList) — 동네 보기 시트 안내 칸의 [이 화면 칸 목록]으로 연다.
// 지금 지도에 보이는 칸(MapView onSeen)을 칠한 값 순으로: 줄마다 색 조각 · 동 · 값 · 가까운 역(방향 · 거리)과 반경 300m 가게 수.
// 줄을 누르면 그 자리 카드(카드의 ← 목록으로 돌아온다), 줄에 마우스나 초점이 가면 지도의 그 칸에 테두리(onRing).
// 마우스는 올릴 수 있는 기기에서만 — 폰에서는 [이 화면 칸 목록]을 누른 손가락 자리에 새로 선 줄이 '올린' 것으로 잡혀 엉뚱한 칸에 테두리가 섰다
// 지도를 옮기면 목록도 바뀐다 — 폰에서 시트를 크게 펴 읽는 동안은 지도가 가려 그대로 둔다(App)

interface Props {
  data: BaseData
  /** 지금 지도에 칠한 지표 — 지도와 같은 것 */
  layer: Layer | null
  /** 고른 업종 이름 — 목록 머리 '카페 · 매출 수준(추정) 높은 순' */
  kindNm: string | null
  /** 지도 화면 안 칸 — 아직 세지 않았으면 null */
  seen: number[] | null
  theme: Theme
  onPick: (i: number) => void
  /** 줄에 마우스 · 초점이 간 칸 — 지도에 테두리 */
  onRing: (i: number | null) => void
  onClose: () => void
}

export default function CellList({ data, layer, kindNm, seen, theme, onPick, onRing, onClose }: Props) {
  const [order, setOrder] = useState<ListOrder>('hi')
  // 가까운 역 — 찾기 칸과 같은 목록(판마다 한 번 받는다). 받기 전에는 줄 둘째 줄에 가게 수만
  const [places, setPlaces] = useState<PlaceIndex | null>(null)
  useEffect(() => {
    let live = true
    loadPlaces(data).then((ix) => live && setPlaces(ix)).catch(() => {})
    return () => { live = false }
  }, [data])
  const xy = useMemo(() => cellCenters(data.cells.h3), [data])
  const pick = useMemo(() => (seen && layer ? listCells(seen, layer.value, order) : null), [seen, layer, order])
  // 줄 글 — 마우스를 올릴 때마다 다시 그려도 역 찾기는 다시 하지 않게
  const rows = useMemo(() => {
    if (!pick || !layer) return []
    const cols = MAP_COLORS[layer.show][theme]
    return pick.ids.map((i) => {
      const [dong, gu] = data.dongs[data.cells.dong[i]].split('|')
      const st = places ? stationFrom(places, xy.x[i], xy.y[i], 1000) : null
      return { i, dong, gu, color: cols[layer.classes[i]], value: layer.valueText(i), sub: rowSub(st, data.cells.n300[i], layer.show) }
    })
  }, [pick, layer, theme, data, places, xy])

  return (
    <section className="cell-list" aria-label="이 화면 칸 목록" data-testid="cell-list">
      <div className="card-head">
        <div>
          {/* 목록을 열면 초점이 여기로 온다(App focusPanel) — 화면 낭독기가 몇 칸인지부터 읽게 */}
          <h2 tabIndex={-1} data-focus="list">{seen ? `이 화면의 칸 ${comma(seen.length)}개` : '이 화면의 칸'}</h2>
          {layer && <div className="sub" data-testid="list-head">{listHead(layer.show, kindNm, order)}</div>}
        </div>
        <button className="icon-btn close-btn" onClick={onClose} aria-label="목록 닫기" data-testid="list-close">
          <IcoClose size={20} />
        </button>
      </div>
      {layer && (
        <div className="seg" role="group" aria-label="줄 세우는 차례">
          {(['hi', 'lo'] as const).map((o) => (
            <button key={o} aria-pressed={order === o} onClick={() => setOrder(o)} data-testid={`list-${o}`}>
              {ORDER_NM[layer.show][o === 'hi' ? 0 : 1]}
            </button>
          ))}
        </div>
      )}
      <p className="hint">지도를 옮기면 목록도 바뀌어요. 줄을 누르면 그 자리 카드가 열려요.</p>
      {!pick || !layer ? (
        <p className="hint" aria-busy="true">화면 안 칸을 세는 중이에요…</p>
      ) : !seen?.length ? (
        <p className="note" data-testid="list-empty">이 화면에는 칸이 없어요 — 지도를 서울 쪽으로 옮겨 보세요.</p>
      ) : (
        <>
          {rows.length > 0 && (
            <ol className="cand-list" aria-label="이 화면의 칸" data-testid="list-rows">
              {rows.map((r) => (
                <li key={r.i}>
                  <button
                    className="cand-row"
                    data-cell={r.i}
                    onClick={() => { onRing(null); onPick(r.i) }}
                    onMouseEnter={() => canHover() && onRing(r.i)}
                    onMouseLeave={() => canHover() && onRing(null)}
                    onFocus={() => onRing(r.i)}
                    onBlur={() => onRing(null)}
                  >
                    <span className="cl-sw" style={{ background: r.color }} aria-hidden="true" />
                    <span className="cr-main">
                      <span className="cr-top">
                        <span className="pl"><b>{r.dong}</b> <span className="pl-gu">{r.gu}</span></span>
                        <span className="tm">{r.value}</span>
                      </span>
                      <span className="cr-sub">{r.sub}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          )}
          {pick.valued > pick.ids.length && (
            <p className="note" data-testid="list-cut">칸이 많아 앞 {LIST_MAX}개만 보여요 — 지도를 확대하면 다 보여요.</p>
          )}
          {pick.none > 0 && layer.legend.none && <p className="note" data-testid="list-none">{noneText(pick.none, layer.legend.none.short)}</p>}
        </>
      )}
    </section>
  )
}
