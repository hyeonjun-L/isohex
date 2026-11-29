import type { CSSProperties, ReactNode } from 'react'
import { BASE_COLORS, rgbaCss, type Theme } from '../map/palette'
import { useHover } from './hover'
import { IcoDown } from './icons'

// 지도 위 범례 — 칠할 것을 고르는 단추(지표 칩) 바로 아래에 늘 떠 있다.
// 예전에는 패널 안에 있어서 폰에서는 8줄 중 3줄만 보였고, 자리 카드를 열면 카드 아래로 밀려 화면 밖이었다(2026-11-24 화면 점검).
// 접으면 한 줄 막대 — 숫자 지표는 단계 사이 경계에 눈금(12 · 15 · 20 · 25만 원), 매출 수준은 쉬운 말 세 마디(절반 이하 · 비슷 · 2배 넘음).
// 펴면 단계마다 쉬운 말 한 줄씩(예전 범례 그대로).
// 데스크톱의 처음 화면 · 동네 보기는 편 채로, 폰과 후보 찾기 · 비교함은 접은 채로 시작한다(App의 legendIsOpen).
// 접힌 범례는 어디를 눌러도 펴지고, 편 범례는 제목 줄을 누르면 접힌다.
// 제목은 '무엇 — 어떻게 쟀나' 꼴 — 보이는 머리는 진한 '무엇' + [추정] 꼬리표 + 흐린 '어떻게'로 나누고(화면 다시 잡기 S05),
// 화면 읽기에는 제목 한 문장 그대로 읽힌다(시험도 그 문장). 펴기 · 접기 단추는 오른쪽 위 44px
// '이 칸'(화면 다시 잡기 W01 ⑦) — 마우스를 올린 칸(데스크톱), 없으면 고른 칸이 어느 단계인지: 막대 위 ▼, 편 목록은 그 줄을 진하게.
// 데스크톱은 범례 바로 위에 꼬리표 '이 칸 — 10~40% 높음'도 (폰은 범례 위가 지도라 ▼만)

export interface MapLegendSpec {
  title: string
  sub: string | null
  /** 낮은 값 → 높은 값 */
  items: { label: string; color: string }[]
  /** 칠하지 않는 칸 — 빗금(추정하지 않음) 또는 빈칸(자료 밖) */
  none: { label: string; short: string; look: 'hatch' | 'empty' } | null
  /** 단계 사이 경계 눈금 (단계 수 − 1개, 없으면 빈 배열) */
  ticks: string[]
  /** 막대 두 끝에 적는 글자 — 시간 띠의 0 · 30분, 매출 수준의 절반 이하 · 2배 넘음. 없으면 눈금만 */
  ends: [string, string] | null
  /** 가운데 단계 아래에 적는 글자 — 매출 수준의 '비슷' (at = 단계 차례) */
  mid: { at: number; label: string } | null
  /** 단계마다 칸 색 번호(items와 같은 차례) — '이 칸' 표시가 칸의 색 번호로 단계를 찾는다. 없으면 표시하지 않는다 */
  codes?: number[]
}

interface Props {
  spec: MapLegendSpec
  theme: Theme
  open: boolean
  onToggle: () => void
  /** 편 목록 끝에 덧붙일 줄 — 후보 찾기의 경계선 · 후보 번호 · 기준점 */
  extra?: ReactNode
  /** 폰 — 범례 위 끝에서 아래 시트까지 남은 높이(px, ui/useSheetRoom). 데스크톱은 null */
  room?: number | null
  /** 접은 막대 아래 한 줄 — 후보 찾기의 '● 후보 — 번호는 목록에' */
  foot?: ReactNode
  /** 칸마다 색 번호(지도와 같은 것) · 고른 칸 — '이 칸' 표시 */
  classes?: Int8Array | null
  sel?: number | null
  /** 범례 위 꼬리표 '이 칸 — …'를 단다 (데스크톱) */
  here?: boolean
}

/** 칸 i가 범례 몇째 단계인가 — 칠하지 않는 칸(−1)은 'none'(범례에 그 칸이 있을 때만) */
function stepOf(spec: MapLegendSpec, classes: Int8Array | null | undefined, i: number | null | undefined): number | 'none' | null {
  if (i == null || !classes || !spec.codes || i < 0 || i >= classes.length) return null
  const c = classes[i], k = spec.codes.indexOf(c)
  if (k >= 0) return k
  return c < 0 && spec.none ? 'none' : null
}

/** 접힌 범례(한 줄 막대)의 높이 74px이 서려면 있어야 하는 높이 */
const ROOM_MIN = 72

export default function MapLegend({ spec, theme, open, onToggle, extra = null, room = null, foot = null, classes = null, sel = null, here = false }: Props) {
  const B = BASE_COLORS[theme]
  const hov = useHover()
  const at = stepOf(spec, classes, hov ? hov.i : sel)
  const atLabel = at === 'none' ? spec.none?.short : at != null ? spec.items[at]?.label : null
  const noneSw: CSSProperties | undefined = spec.none
    ? {
        backgroundColor: B.land,
        backgroundImage: spec.none.look === 'hatch' ? `repeating-linear-gradient(135deg, ${rgbaCss(B.hatch)} 0 1px, transparent 1px 4px)` : undefined,
      }
    : undefined
  const n = spec.items.length
  const cut = spec.title.indexOf(' — ')
  const head = cut < 0 ? spec.title : spec.title.slice(0, cut)
  const est = head.endsWith('(추정)')
  const what = est ? head.slice(0, -4) : head
  const how = cut < 0 ? null : spec.title.slice(cut + 3)
  const all = [...spec.items.map((it) => it.label), ...(spec.none ? [spec.none.label] : [])].join(', ')
  // 폰에서 시트를 크게 펴 한 줄 막대도 설 자리가 없으면 감춘다(자리는 그대로 둔다 — 지도가 48px만 남는 때라 읽을 지도도 없다).
  // 편 범례는 시트 위 끝까지만 보이고 안에서 넘겨 본다(키 작은 폰)
  const tight = room != null && room < ROOM_MIN
  const mark = <i className="ml-mark" aria-hidden="true" data-testid="legend-mark" />
  return (
    <>
    {here && atLabel && !tight && <div className="ml-here" data-testid="legend-here">이 칸 — {atLabel}</div>}
    <section
      className={`map-legend${open ? ' open' : ''}${tight ? ' ml-hidden' : ''}`}
      style={room != null && open && !tight ? { maxHeight: room } : undefined}
      aria-label="범례"
      data-testid="legend"
      onClick={open ? undefined : onToggle}
    >
      <span className="sr" data-testid="legend-title">{spec.title}</span>
      <div className="ml-head" aria-hidden="true">
        <b className="ml-what">{what}</b>
        {est && <span className="ktag ktag-est ml-tag">추정</span>}
        {how && <span className="ml-how">{how}</span>}
      </div>
      {/* 접혔을 때는 상자 전체가 누르는 곳이다(단추를 눌러도 상자의 onClick으로 한 번만 바뀐다) */}
      <button type="button" className="ml-tog" aria-expanded={open} aria-label={open ? '범례 접기' : '범례 펴기'} onClick={open ? onToggle : undefined} data-testid="legend-toggle">
        <IcoDown size={20} />
      </button>
      {open ? (
        <>
          {spec.sub && <div className="ml-sub">{spec.sub}</div>}
          <ul className="ml-list" data-testid="legend-list">
            {spec.items.map((it, k) => (
              <li key={it.label} className={k === at ? 'on' : undefined}>
                <span className="sw" style={{ background: it.color }} aria-hidden="true" />
                {it.label}
              </li>
            ))}
            {spec.none && (
              <li className={at === 'none' ? 'on' : undefined}>
                <span className="sw sw-none" style={noneSw} aria-hidden="true" />
                {spec.none.label}
              </li>
            )}
            {extra}
          </ul>
        </>
      ) : (
        <div className="ml-row" data-testid="legend-bar">
          <div className="ml-scale" style={{ '--n': n } as CSSProperties} role="img" aria-label={all}>
            {typeof at === 'number' && <i className="ml-mark" style={{ left: `${((at + 0.5) / n) * 100}%` }} aria-hidden="true" data-testid="legend-mark" />}
            <div className="ml-bar">
              {spec.items.map((it) => <i key={it.label} style={{ background: it.color }} />)}
            </div>
            <div className="ml-ticks" aria-hidden="true">
              {spec.ends && <span className="ml-end ml-lo">{spec.ends[0]}</span>}
              {spec.ticks.map((t, j) => (
                <span key={`${j}${t}`} className="ml-tick" style={{ left: `${((j + 1) / n) * 100}%` }}>{t}</span>
              ))}
              {spec.mid && <span className="ml-tick" style={{ left: `${((spec.mid.at + 0.5) / n) * 100}%` }}>{spec.mid.label}</span>}
              {spec.ends && <span className="ml-end ml-hi">{spec.ends[1]}</span>}
            </div>
          </div>
          {spec.none && (
            <div className="ml-none">
              {at === 'none' && mark}
              <i className="ml-none-sw" style={noneSw} aria-hidden="true" />
              <span>{spec.none.short}</span>
            </div>
          )}
        </div>
      )}
      {!open && foot && <div className="ml-foot">{foot}</div>}
    </section>
    </>
  )
}
