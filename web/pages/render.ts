// 요약 쪽 — HTML. 스크립트 없이 읽히는 정적 쪽이고, 글자 · 색 토큰은 앱(안내 쪽 about.html)과 같다.
// 쪽만 읽어도 답이 되게(숫자 · 견줌 · 주의) 쓰고, [지도에서 보기]는 덧붙이는 길이다 — 검색용으로 찍어낸 문(doorway)이 되지 않게
import { cellToBoundary } from 'h3-js'
import { pyText, ratioText } from '../src/core/card'
import { won } from '../src/core/check'
import { comma, josa, rankText } from '../src/core/format'
import { LEVEL_LABELS, STORE_LABELS, levelText, storeClass, strength } from '../src/core/level'
import { survText } from '../src/core/kinds'
import { cardScore, spanText } from '../src/core/score'
import type { PlaceType } from '../src/core/site'
import { BASE_COLORS, LEVEL_COLORS, STORE_COLORS, rgbaCss } from '../src/map/palette'
import { type Ctx, type DongStat, type PairStat, headRec } from './stats'

export interface Site {
  /** 앱 · 글꼴 · 스타일 주소 앞에 붙일 것 — 실제 빌드는 ''(같은 사이트), 따로 여는 미리보기 파일은 실제 사이트 주소 */
  origin: string
  /** 쪽 주소의 정식 사이트 (canonical · og:url) */
  canon: string
  /** 요약 쪽 뿌리 경로 — '/동네' */
  root: string
  /** 만들어 둔 쪽 — 있는 쪽으로만 링크한다 */
  has(path: string): boolean
  /** 스타일 파일 주소 ('/assets/pages-<해시>.css') — 쪽마다 같은 파일이라 한 번만 받는다 */
  css: string
  /** 아직 검색에 내지 않는 쪽 — noindex를 단다 (pages/picks.json의 live가 false일 때) */
  noindex: boolean
  /** 방문 통계 비컨 주소(src/stats.ts statsSrc) — 실제 사이트에서 열 때만 싣는다. 없으면 null. 비컨은 type="module" 없이 싣는다(src/stats.ts) */
  beacon: string | null
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/')

/** 쪽 경로 — 동 '/동네/마포구/망원동/' · 동 × 업종 '/동네/마포구/망원동/카페/' (업종 이름의 가운뎃점 · 빗금 · 빈칸은 '-') */
export const dongPath = (s: Pick<Site, 'root'>, gu: string, dong: string) => `${s.root}/${gu}/${dong}/`
export const pairPath = (s: Pick<Site, 'root'>, gu: string, dong: string, ind: string) => `${s.root}/${gu}/${dong}/${ind.replace(/[·/\s]/g, '-')}/`

const TYPE_NM: Record<PlaceType, string> = { few: '가게가 거의 없는 곳', busy: '가게가 아주 많은 번화가', work: '회사·학교가 많은 업무 중심지', home: '사는 사람이 많은 주거지', mixed: '사는 곳과 가게가 섞인 곳' }

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** 두 색의 대비 (WCAG 2 — 1:1 ~ 21:1) */
export function contrast(x: string, y: string): number {
  const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p)
  return (hi + 0.05) / (lo + 0.05)
}
/** 색 위 글자 — 먹(--ink) · 흰 가운데 대비가 큰 쪽. 그래도 4.5:1에 못 미치면 순검정 (2026-12-18 접근성 재 보기: 밝기 문턱 하나로 고르면 가운데 색 넷이 3.1~4.2:1이었다) */
export function inkOn(hex: string): string {
  const best = contrast(hex, '#111418') >= contrast(hex, '#ffffff') ? '#111418' : '#ffffff'
  return contrast(hex, best) >= 4.5 || contrast(hex, '#000000') < contrast(hex, best) ? best : '#000000'
}

function paletteCss(prefix: string, pal: { light: string[]; dark: string[] }): string {
  const one = (cols: string[]) => cols.map((c, j) => `.${prefix}${j}{fill:${c}}.${prefix}${j}+text,.t-${prefix}${j}{fill:${inkOn(c)}}.sw.${prefix}${j}{background:${c}}`).join('')
  return `${one(pal.light)}@media (prefers-color-scheme: dark){${one(pal.dark)}}`
}

/** 요약 쪽 스타일 — build가 파일 하나로 쓴다 */
export const PAGES_CSS = `
:root{--bg:#f4f3ef;--surface:#fff;--surface-2:#f3f4f6;--ink:#111418;--ink-2:#454b53;--ink-3:#5f656d;--line:#e3e5e8;--accent:#1b4f8f;--hatch:${rgbaCss(BASE_COLORS.light.hatch)};--ring:0 0 0 2px var(--surface),0 0 0 4px var(--ink);
font-family:'Pretendard Variable',Pretendard,-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',system-ui,sans-serif}
@media (prefers-color-scheme: dark){:root{--bg:#141416;--surface:#1b1d21;--surface-2:#2c3036;--ink:#eef0f3;--ink-2:#c3c8cf;--ink-3:#9ca3ac;--line:#33373e;--accent:#86bdf2;--hatch:${rgbaCss(BASE_COLORS.dark.hatch)}}}
*{box-sizing:border-box}
body{margin:0;background:var(--surface);color:var(--ink);word-break:keep-all;overflow-wrap:anywhere;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}
a{color:var(--ink);text-underline-offset:3px}
:focus-visible{outline:none;box-shadow:var(--ring);border-radius:6px}
.top{position:sticky;top:0;z-index:1;height:56px;display:flex;align-items:center;gap:8px;padding:0 8px 0 12px;background:var(--surface);box-shadow:0 1px 0 var(--line)}
.brand{display:inline-flex;align-items:center;gap:6px;min-height:44px;color:var(--ink);text-decoration:none;font-size:17px;font-weight:700}
.top .sp{flex:1}
.back{display:inline-flex;align-items:center;min-height:44px;padding:0 8px;color:var(--ink);text-decoration:none;font-size:15px;font-weight:700}
main{max-width:680px;margin:0 auto;padding:16px 20px 60px;display:flex;flex-direction:column;gap:16px}
main>*{margin:0}
.crumbs{font-size:13px;line-height:19px;color:var(--ink-3)}
.crumbs a{color:var(--ink-3)}
h1{font-size:30px;line-height:36px;letter-spacing:-.02em}
h1 small{display:block;margin-top:4px;font-size:15px;line-height:22px;font-weight:500;letter-spacing:0;color:var(--ink-2)}
h2{margin-top:16px;font-size:22px;line-height:28px;letter-spacing:-.01em}
p{font-size:15px;line-height:24px;color:var(--ink-2)}
.lead{font-size:17px;line-height:28px;color:var(--ink)}
.lead b{font-weight:700}
.hint{font-size:13px;line-height:19px;color:var(--ink-3)}
.facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:0}
.fact{padding:12px 14px;border-radius:14px;background:var(--surface-2)}
.fact.wide{grid-column:1/-1}
.fact dt{font-size:13px;line-height:19px;color:var(--ink-2)}
.fact dd{margin:2px 0 0;font-size:24px;line-height:30px;font-weight:700;letter-spacing:-.01em}
.fact .tag{display:inline-block;margin-left:6px;padding:0 6px;border-radius:6px;border:1px solid var(--line);font-size:12px;line-height:18px;font-weight:600;color:var(--ink-2);vertical-align:2px}
.fact .sub{display:block;margin-top:2px;font-size:13px;line-height:19px;font-weight:400;letter-spacing:0;color:var(--ink-3)}
figure{margin:0}
.map svg{display:block;width:100%;height:auto;max-height:560px}
.map a:hover .hx,.map a:focus .hx{stroke:var(--ink);stroke-width:2.5}
.hx{stroke:var(--surface);stroke-width:1.5}
.ringc{fill:none;stroke:var(--line);stroke-width:1}
.lvn{fill:url(#hatch)}
.lvn+text{fill:var(--ink-2)}
.map text{font-size:var(--fs);font-weight:700;text-anchor:middle;dominant-baseline:central;pointer-events:none}
.map .stn{font-size:var(--fs2);font-weight:700;fill:var(--ink);stroke:var(--surface);stroke-width:3px;paint-order:stroke;dominant-baseline:auto}
.map .dot{fill:var(--surface);stroke:var(--ink);stroke-width:2}
figcaption{margin-top:8px;font-size:13px;line-height:19px;color:var(--ink-3)}
.legend{display:flex;flex-wrap:wrap;gap:4px 12px;margin:8px 0 0;padding:0;list-style:none;font-size:13px;line-height:19px;color:var(--ink-2)}
.legend li{display:inline-flex;align-items:center;gap:6px}
.sw{width:14px;height:14px;border-radius:3px;flex:none}
.sw.lvn{background:repeating-linear-gradient(45deg,var(--hatch) 0 2px,transparent 2px 5px);border:1px solid var(--line)}
.tbl{width:100%;border-collapse:collapse;font-size:15px;line-height:22px}
.tbl th,.tbl td{padding:10px 8px;border-top:1px solid var(--line);text-align:right;vertical-align:top}
.tbl th:first-child,.tbl td:first-child{padding-left:0;text-align:left}
.tbl th:last-child,.tbl td:last-child{padding-right:0}
.tbl thead th{border-top:0;font-size:13px;line-height:19px;font-weight:600;color:var(--ink-3)}
.tbl tbody tr:last-child td{border-bottom:1px solid var(--line)}
.tbl td small{display:block;font-size:13px;line-height:19px;color:var(--ink-3)}
.scroll{overflow-x:auto}
.kv{list-style:none;margin:0;padding:0}
.kv li{display:grid;grid-template-columns:112px 1fr;gap:2px 12px;padding:10px 0;border-top:1px solid var(--line)}
.kv li:last-child{border-bottom:1px solid var(--line)}
.kv .k{font-size:13px;line-height:22px;color:var(--ink-3)}
.kv .v{font-size:15px;line-height:22px;font-weight:700}
.kv .n{grid-column:2;font-size:13px;line-height:19px;color:var(--ink-3)}
.box{padding:16px;border-radius:16px;background:var(--surface-2)}
.box h2{margin:0 0 6px;font-size:17px;line-height:24px;letter-spacing:0}
.box ul{margin:0;padding-left:18px}
.box li{margin-top:6px;font-size:15px;line-height:23px;color:var(--ink)}
.cta{display:flex;align-items:center;justify-content:center;min-height:52px;padding:0 20px;border-radius:14px;background:var(--ink);color:var(--surface);font-size:17px;font-weight:700;text-decoration:none}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:0;padding:0;list-style:none}
.chips a,.chips span{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border-radius:22px;border:1px solid var(--line);font-size:15px;text-decoration:none;color:var(--ink)}
.chips span{color:var(--ink-3)}
.chips small{margin-left:6px;font-size:13px;color:var(--ink-3)}
.srcline{padding-top:12px;border-top:1px solid var(--line);font-size:13px;line-height:19px;color:var(--ink-3)}
.srcline a{color:var(--ink-3)}
${paletteCss('lv', LEVEL_COLORS)}${paletteCss('st', STORE_COLORS)}
`

const HEX_ICON = '<svg class="ico" aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l8.66 5v10L12 22l-8.66-5V7z"/></svg>'

interface Head {
  title: string
  desc: string
  path: string
  crumbs: { nm: string; path: string | null }[]
}

function page(s: Site, h: Head, body: string): string {
  const url = `${s.canon}${enc(h.path)}`
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: h.crumbs.map((c, j) => ({ '@type': 'ListItem', position: j + 1, name: c.nm, ...(c.path ? { item: `${s.canon}${enc(c.path)}` } : {}) })),
  }
  const crumbs = h.crumbs.map((c, j) => (c.path && j < h.crumbs.length - 1 && (c.path === '/' || s.has(c.path)) ? `<a href="${s.origin}${esc(enc(c.path))}">${esc(c.nm)}</a>` : `<span>${esc(c.nm)}</span>`)).join(' › ')
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(h.title)}</title>
<meta name="description" content="${esc(h.desc)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="점지">
<meta property="og:title" content="${esc(h.title)}">
<meta property="og:description" content="${esc(h.desc)}">
<meta property="og:image" content="${s.canon}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:url" content="${esc(url)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="color-scheme" content="light dark">
${s.noindex ? '<meta name="robots" content="noindex">\n' : ''}<link rel="stylesheet" href="${s.origin}/fonts/pretendard-1.3.9/pretendardvariable-dynamic-subset.css">
<link rel="stylesheet" href="${s.origin}${s.css}">
<link rel="icon" href="${s.origin}/favicon.svg" type="image/svg+xml">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>${s.beacon ? `
<script type="module">if (location.hostname === ${JSON.stringify(new URL(s.canon).hostname)}) { const s = document.createElement('script'); s.src = ${JSON.stringify(s.beacon)}; document.head.append(s) }</script>` : ''}
</head>
<body>
<header class="top"><a class="brand" href="${s.origin}/">${HEX_ICON}점지</a><span class="sp"></span><a class="back" href="${s.origin}/">지도 열기 →</a></header>
<main>
<nav class="crumbs" aria-label="위치">${crumbs}</nav>
${body}
</main>
</body>
</html>
`
}

interface HexCell {
  h3: string
  /** 색 단계 클래스 ('lv3' · 'st2' · 'lvn') */
  cls: string
  label: string
  href: string | null
  title: string
  /** 링크 이름(화면 낭독기 · 음성 조작) — 칸에 보이는 숫자가 낱말 하나로 들어 있어야 '29 누르기'처럼 말로 고를 수 있다(WCAG 2.5.3).
   *  그래서 '29곳'(붙여 씀) · '1,160'(쉼표)이 아니라 '가게 수 29' 꼴 */
  name: string
}

/** 육각 칸 작은 지도 — 칸 모양은 h3로 우리가 그린다(배경지도 없음). 동 밖 둘레 칸은 테두리만 */
function hexMap(c: Ctx, cells: HexCell[], dongCells: readonly number[], d: number, aria: string): string {
  const a = c.a
  const inside = new Set(dongCells)
  const ring = new Set<number>()
  for (const i of dongCells) for (let j = 0; j < 6; j++) {
    const q = a.nb[i * 6 + j]
    if (q >= 0 && !inside.has(q)) ring.add(q)
  }
  const bounds = (h: string) => cellToBoundary(h) as [number, number][]
  const all = [...dongCells, ...ring].map((i) => bounds(a.cells.h3[i]))
  let la0 = Infinity, la1 = -Infinity, ln0 = Infinity, ln1 = -Infinity
  for (const b of all) for (const [la, ln] of b) {
    la0 = Math.min(la0, la); la1 = Math.max(la1, la); ln0 = Math.min(ln0, ln); ln1 = Math.max(ln1, ln)
  }
  const k = Math.cos(((la0 + la1) / 2) * Math.PI / 180)
  const W = 360, sc = W / ((ln1 - ln0) * k), H = Math.round((la1 - la0) * sc)
  const X = (ln: number) => +(((ln - ln0) * k) * sc).toFixed(1), Y = (la: number) => +((la1 - la) * sc).toFixed(1)
  const path = (b: [number, number][]) => `M${b.map(([la, ln]) => `${X(ln)} ${Y(la)}`).join('L')}Z`
  const mid = (b: [number, number][]) => [b.reduce((t, p) => t + X(p[1]), 0) / b.length, b.reduce((t, p) => t + Y(p[0]), 0) / b.length]
  const hexW = 0.3009 / ((ln1 - ln0) * k * 111.32) * W // 칸 너비(약 301m)를 그림 단위로
  const fs = Math.max(7, Math.min(15, hexW * 0.3)).toFixed(1)
  const out: string[] = []
  for (const i of ring) out.push(`<path class="ringc" d="${path(bounds(a.cells.h3[i]))}"/>`)
  for (const x of cells) {
    const b = bounds(x.h3), [mx, my] = mid(b)
    const inner = `<path class="hx ${x.cls}" d="${path(b)}"><title>${esc(x.title)}</title></path>${x.label && hexW >= 22 ? `<text x="${mx.toFixed(1)}" y="${my.toFixed(1)}">${esc(x.label)}</text>` : ''}`
    // 링크 이름 — <title>은 마우스 풍선말이고, 화면 낭독기에는 aria-label로 읽힌다
    out.push(x.href ? `<a href="${esc(x.href)}" rel="nofollow" aria-label="${esc(x.name)} — 지도에서 이 칸 보기">${inner}</a>` : `<g>${inner}</g>`)
  }
  const R = 6378137
  for (const st of c.stations[d]) {
    const ln = (st.x / R) * 180 / Math.PI, la = (2 * Math.atan(Math.exp(st.y / R)) - Math.PI / 2) * 180 / Math.PI
    out.push(`<circle class="dot" cx="${X(ln)}" cy="${Y(la)}" r="4"/><text class="stn" x="${(X(ln) + 7).toFixed(1)}" y="${(Y(la) + 4).toFixed(1)}" style="text-anchor:start">${esc(st.nm)}역</text>`)
  }
  // role="img"로 두면 안의 칸 링크가 화면 낭독기에 읽히지 않는다(axe nested-interactive) — 이름 붙은 묶음(group)으로
  return `<svg viewBox="-4 -4 ${W + 8} ${H + 8}" role="group" aria-label="${esc(aria)}" style="--fs:${fs}px;--fs2:${Math.max(9, Math.min(13, hexW * 0.26)).toFixed(1)}px"><defs><pattern id="hatch" width="5" height="5" patternTransform="rotate(45)" patternUnits="userSpaceOnUse"><rect width="2" height="5" fill="var(--hatch)"/></pattern></defs>${out.join('')}</svg>`
}

const legend = (prefix: string, labels: readonly string[], none?: string) =>
  `<ul class="legend">${labels.map((l, j) => `<li><i class="sw ${prefix}${j}"></i>${esc(l)}</li>`).join('')}${none ? `<li><i class="sw lvn"></i>${esc(none)}</li>` : ''}</ul>`

function srcLine(c: Ctx, s: Site, extra: string[] = []): string {
  const m = c.a.manifest
  const parts = [
    `소상공인시장진흥공단 상가(상권)정보(${m.snapshot})`,
    `서울시 상권분석서비스(추정매출 ${c.a.be.meta.year}년 · 매출 수준 학습 ${m.sales ?? ''}, 공공누리 1유형)`,
    '수도권 생활이동',
    '국가데이터처 SGIS 격자 통계(가공한 값만)',
    ...extra,
    '역 자리 © OpenStreetMap contributors',
  ]
  return `<p class="srcline">자료: ${parts.map(esc).join(' · ')} — 조건과 기준일은 <a href="${s.origin}/about.html">안내 · 자료 출처</a>에 있어요. 자료 판 ${esc(m.ver)} · 시험판</p>`
}

const lvCls = (cls: number) => (cls < 0 ? 'lvn' : `lv${cls}`)

/** 동 × 업종 쪽 */
export function pairPage(c: Ctx, s: Site, st: PairStat, ds: DongStat, pairOf: (d: number) => PairStat): { path: string; html: string } {
  const { dong, p } = st, a = c.a, nm = p.m.nm
  const path = pairPath(s, dong.gu, dong.nm, nm)
  const kind = a.kinds.kinds.find((k) => k.c === p.kind)!
  const base = p.m.base ? won(p.m.base / 10) : null
  const med = p.be ? won(p.be.q[Math.max(0, a.be.meta.qs.indexOf(0.5))] / 10) : null
  const top = headRec(st)
  const year = a.be.meta.year
  const app = (cell: number) => `${s.origin}/?kind=${p.kind}&cell=${a.cells.h3[cell]}`

  // ── 답 문장 — 기록(가게 수 · 가게당 월매출) 먼저, 추정은 그다음. 견주는 잣대는 둘 다 '서울 평균 상권'
  const vsBase = (v: number): string => {
    if (!p.m.base) return ''
    const t = levelText((v / (p.m.base / 10) - 1) * 100), head = `서울 평균 상권(가게당 월 ${base}쯤)`
    return t.endsWith('배') ? `${head}의 ${t}예요` : t === '비슷함' ? `${head}과 비슷해요` : `${head}보다 ${t.replace(/높음$/, '높아요').replace(/낮음$/, '낮아요')}`
  }
  const lead: string[] = [`<b>${esc(dong.nm)}</b> 일대(가게가 있는 육각 칸 ${dong.cells.length}개)에는 ${esc(josa(nm, '이', '가'))} <b>${comma(st.n)}곳</b> 있어요 — 서울 ${c.dongs.length}개 동 가운데 ${st.rank}번째로 많아요.`]
  if (top) {
    const cmpTxt = vsBase(top.v)
    lead.push(`${top.level === '상권' && st.rec.length > 1 ? `${esc(nm)} 가게가 가장 많은 상권 ` : `${top.level} `}${esc(top.where)}에서는 가게당 <b>월 ${won(top.v)}</b>쯤 팔아요(${comma(top.n)}곳 평균 · 카드 결제 기준 · ${year}년)${cmpTxt ? ` — ${cmpTxt}` : ''}.`)
  }
  const shown = [...st.rec, ...st.recDong].slice(0, 8)
  const inRange = st.rec.filter((r) => !r.out).map((r) => r.v)
  const recIntro = inRange.length >= 2
    ? `이 동네 칸이 걸친 상권 ${st.rec.length}곳의 가게당 월매출은 ${won(Math.min(...inRange))}에서 ${won(Math.max(...inRange))}까지 갈려요${inRange.length < st.rec.length ? '(끝값은 빼고)' : ''}.`
    : ''
  let potIntro: string
  if (st.painted) {
    const [a1, n1, a2, n2] = st.lo > st.hi ? ['낮고', st.lo, '높아요', st.hi] : ['높고', st.hi, '낮아요', st.lo]
    potIntro = `추정한 칸 ${st.painted}개 가운데 <b>${n1}개가 서울 평균 상권${base ? `(가게당 월 ${base}쯤)` : ''}보다 10% 넘게 ${a1}</b>, ${n2}개가 10% 넘게 ${a2}.`
  } else potIntro = `가게가 드물어 이 동네 칸에서는 ${esc(nm)} 매출 수준을 추정하지 않아요.`
  // 기록과 추정을 같은 잣대로 — 앱 자리 카드의 '서울 평균 상권을 1로 보면'과 같은 말
  let cmp = ''
  if (top && p.m.base && st.headEst != null) {
    const rr = top.v / (p.m.base / 10), er = 1 + st.headEst / 100
    cmp = `서울 평균 상권(가게당 월 ${base})을 1로 보면 ${top.where} 기록 ${ratioText(rr)} · 같은 ${top.level} 칸들의 추정(가운데 값) ${ratioText(er)}.`
      + ((rr >= 1.1 && er <= 0.9) || (rr <= 0.9 && er >= 1.1) ? ' 기록과 추정이 반대로 말해요 — 기록은 지금 있는 가게들의 평균이고 추정은 둘레의 사람과 가게로 본 자리 수준이에요. 다르면 기록을 먼저 보세요.' : '')
  }

  // ── 숫자
  const facts: string[] = []
  const fact = (label: string, value: string, sub: string, tag = '', wide = false) =>
    facts.push(`<div class="fact${wide ? ' wide' : ''}"><dt>${esc(label)}${tag ? `<span class="tag">${esc(tag)}</span>` : ''}</dt><dd>${esc(value)}<span class="sub">${esc(sub)}</span></dd></div>`)
  if (top) fact(`${nm} 가게당 월매출`, won(top.v), `${top.level} ${top.where} ${comma(top.n)}곳 평균 · 카드 결제 기준 · ${year}년${med ? ` · 서울 가운데 값 ${med}` : ''}`, '기록', true)
  fact(`${nm} 가게`, `${comma(st.n)}곳`, `상가정보 ${a.manifest.snapshot} · 서울 동 가운데 ${st.rank}번째`, '기록')
  fact('매출 수준', st.medPct == null ? '추정하지 않음' : levelText(st.medPct), st.medPct == null ? '가게가 드문 칸이에요' : `칸 ${st.painted}개의 가운데 값 · 서울 평균 상권 대비`, '추정')
  if (st.entry) {
    // entry/index.json meta.period는 '2025Q1~Q2' 꼴 — 앱의 기간 말(spanText)로 '2025년 상반기'
    const per = /^(\d{4})Q(\d)~Q(\d)$/.exec(a.entry.meta.period)
    fact(`새 가게 (${per ? spanText(`${per[1]}Q${per[2]}~${per[1]}Q${per[3]}`) : a.entry.meta.period})`, `${comma(st.entry.o)}곳`, `${a.entry.meta.stock.slice(0, 4)}년 말 가게 ${comma(st.entry.k)}곳`, '기록')
  }
  fact(`새 가게 1년 생존`, survText(kind), `서울 ${kind.nm} 전체 값 — 이 동네 값이 아니에요`, '업종 값')
  if (ds.reb[0]) fact('1층 임대료 (3.3㎡당)', pyText(ds.reb[0].v), `${ds.reb[0].name} · 한국부동산원 조사 상권`, '기록')

  // ── 칸 지도
  const cells = st.perCell.map((x) => ({
    h3: a.cells.h3[x.i], cls: lvCls(x.cls), label: x.n ? String(x.n) : '', href: app(x.i),
    title: `${nm} ${x.n}곳 · 매출 수준 ${levelText(x.pct)}`,
    name: `${nm} 가게 수 ${x.n} · 매출 수준 ${levelText(x.pct)}`,
  }))
  const map = hexMap(c, cells, dong.cells, st.d, `${dong.nm} ${nm} 매출 수준 칸 지도 — 칸 ${dong.cells.length}개`)

  // ── 상권 · 행정동별
  const recRows = shown.map((r) => `<tr><td>${esc(r.where)}<small>${r.level} · 이 동네 칸 ${r.cells}개</small></td><td>${won(r.v)}${r.out ? '<small>끝값 — 조심해서 보세요</small>' : ''}</td><td>${comma(r.n)}곳</td></tr>`).join('')

  // ── 이웃 동
  const nbs = c.nbDongs[st.d].map((d) => ({ d, dong: c.dongs[d], n: p.byDong[d], rank: p.rank[d] })).filter((x) => x.n > 0).sort((x, y) => y.n - x.n).slice(0, 8)
  const nbRows = [{ d: st.d, dong, n: st.n, rank: st.rank }, ...nbs].map((x) => {
    const o = x.d === st.d ? st : pairOf(x.d)
    const rtop = headRec(o)
    const pp = pairPath(s, x.dong.gu, x.dong.nm, nm)
    const name = `${esc(x.dong.nm)}${x.dong.gu !== dong.gu ? ` <small>${esc(x.dong.gu)}</small>` : ''}`
    return `<tr><td>${x.d === st.d ? `<b>${name}</b>` : s.has(pp) ? `<a href="${s.origin}${esc(enc(pp))}">${name}</a>` : name}</td><td>${comma(x.n)}곳<small>${x.rank}번째</small></td><td>${rtop ? `${won(rtop.v)}<small>${esc(rtop.where)}</small>` : '—'}</td><td>${o.medPct == null ? '—' : esc(levelText(o.medPct))}</td></tr>`
  }).join('')

  // ── 이 동네 다른 업종
  const others = ds.inds.filter((o) => o.p.m.k !== p.m.k).slice(0, 12).map((o) => {
    const pp = pairPath(s, dong.gu, dong.nm, o.p.m.nm)
    const inner = `${esc(o.p.m.nm)}<small>${comma(o.n)}곳</small>`
    return `<li>${s.has(pp) ? `<a href="${s.origin}${esc(enc(pp))}">${inner}</a>` : `<span>${inner}</span>`}</li>`
  }).join('')

  const capNote = p.be && p.be.cap === 'low' ? ` ${p.be.capnote}` : ''
  const body = `
<h1>${esc(dong.nm)} ${esc(nm)} 상권<small>서울 ${esc(dong.gu)} · 가게 수 · 가게당 월매출 · 자리별 매출 수준</small></h1>
<p class="lead">${lead.join(' ')}</p>
<dl class="facts">${facts.join('')}</dl>
${cmp ? `<p class="hint">${esc(cmp)}</p>` : ''}

<h2>칸마다 다른 ${esc(nm)} 매출 수준</h2>
<p>${potIntro}</p>
<figure class="map">${map}
<figcaption>숫자는 그 칸의 ${esc(nm)} 가게 수, 색은 매출 수준(추정)이에요. 테두리만 있는 칸은 이웃 동네예요. <b>칸을 누르면</b> 점지 지도에서 그 자리의 카드(왜 이 값인지 · 손익 따져보기)가 열려요.</figcaption>
${legend('lv', LEVEL_LABELS, '추정하지 않음 (가게가 드문 칸)')}</figure>
${recRows ? `
<h2>상권 · 행정동별 가게당 월매출</h2>
${recIntro ? `<p>${esc(recIntro)}</p>` : ''}
<div class="scroll"><table class="tbl"><thead><tr><th>지역</th><th>가게당 월매출</th><th>가게 수</th></tr></thead><tbody>${recRows}</tbody></table></div>
<p class="hint">서울시 상권분석서비스의 '${esc(p.be?.nm ?? nm)}' 추정매출(${year}년)을 그 지역 가게 수로 나눈 평균이에요. 상권은 서울시가 정한 구역이라 동 경계와 다르고, 이 동네 칸이 걸친 곳만 실었어요.${med ? ` 서울 가운데 값은 ${med}이에요.` : ''}${shown.some((r) => r.out) || inRange.length < st.rec.length ? " '끝값'은 서울 가게 분포의 아래 5%보다 낮거나 위 5%보다 높은 값이에요 — 가게 수와 카드 결제 집계가 어긋났을 수 있어 맨 위 숫자로 쓰지 않았어요." : ''}</p>` : ''}
${st.mix ? `
<h2>손님은 언제, 누가 오나요</h2>
<ul class="kv">${st.mix.lines.map((l) => `<li><span class="k">${esc(l.label)}</span><span class="v">${esc(l.value)}</span>${l.note ? `<span class="n">${esc(l.note)}</span>` : ''}</li>`).join('')}</ul>
<p class="hint">${esc(st.mix.where)} 값이에요. ${esc(st.mix.caveat)}</p>` : ''}

<h2>이웃 동네와 견주면</h2>
<div class="scroll"><table class="tbl"><thead><tr><th>동네</th><th>${esc(nm)} 가게</th><th>가게당 월매출</th><th>매출 수준 (추정)</th></tr></thead><tbody>${nbRows}</tbody></table></div>
<p class="hint">가게 수 아래 숫자는 서울 ${c.dongs.length}개 동 가운데 순위예요. 가게당 월매출은 그 동네에 걸친 상권 가운데 이 업종 가게가 가장 많은 곳(없으면 행정동) 값, 매출 수준은 칸들의 가운데 값이에요.</p>

<a class="cta" href="${esc(app(st.topCell))}">지도에서 ${esc(dong.nm)} ${esc(nm)} 자리 보기 →</a>
<p class="hint">${esc(nm)} 가게가 가장 많은 칸부터 열려요. 매물의 면적 · 월세를 넣으면 본전 매출을 이 동네 가게 매출과 견줘 볼 수 있어요.</p>

<section class="box"><h2>이 숫자를 읽을 때</h2><ul>
<li><b>가게당 월매출</b>은 서울시가 카드 결제로 만든 추정매출이에요 — 현금 · 계좌이체 · 배달앱 결제는 빠졌을 수 있어요.${esc(capNote)}</li>
<li><b>매출 수준</b>은 상권 단위로 배운 관계를 칸에 옮긴 추정이에요 — 실제 매출이 아니에요. 모형의 힘은 '${strength(p.m.rho)}': ${esc(cardScore(nm, p.m.rho, p.m.hit))}</li>
<li><b>가게 수</b>는 육각 칸(한 변 약 170m)으로 센 값이라 동 경계와 조금 어긋나요 — 칸 안 가게가 가장 많은 법정동으로 묶었어요${dong.parts.length > 1 ? `(${esc(dong.parts.join(' · '))})` : ''}.</li>
<li>같은 칸 안에서도 골목 · 층 · 간판에 따라 크게 달라요. 계약이나 투자 판단의 근거로 쓰지 마세요 — 현장과 전문가 확인이 먼저예요.</li>
</ul></section>
${others ? `
<h2>${esc(dong.nm)}의 다른 업종</h2>
<ul class="chips">${others}</ul>` : ''}
${srcLine(c, s, ds.reb[0] ? ['한국부동산원 상업용부동산 임대동향조사'] : [])}`
  const title = `${dong.nm} ${nm} 상권 — 가게 ${comma(st.n)}곳${top ? ` · 가게당 월 ${won(top.v)}` : ''} | 점지`
  const desc = `서울 ${dong.gu} ${dong.nm} ${nm} ${comma(st.n)}곳.${top ? ` ${top.where} 가게당 월매출 ${won(top.v)}(카드 결제 기준 · ${year}년).` : ''}${st.painted ? ` 추정한 칸 ${st.painted}개 중 ${Math.max(st.hi, st.lo)}개는 매출 수준이 서울 평균 상권보다 ${st.lo > st.hi ? '낮게' : '높게'} 추정돼요.` : ''} 공공데이터로 본 요약 — 점지`
  return {
    path,
    html: page(s, { title, desc, path, crumbs: [{ nm: '점지', path: '/' }, { nm: '동네 요약', path: `${s.root}/` }, { nm: dong.gu, path: null }, { nm: dong.nm, path: dongPath(s, dong.gu, dong.nm) }, { nm, path }] }, body),
  }
}

/** 동 쪽 */
export function dongPage(c: Ctx, s: Site, ds: DongStat): { path: string; html: string } {
  const { dong } = ds, a = c.a
  const path = dongPath(s, dong.gu, dong.nm)
  const total = ds.inds.reduce((t, x) => t + x.n, 0)
  const tt = ds.types.slice(0, 2).map(([t, n]) => `${TYPE_NM[t]} ${n}칸`).join(', ')
  const lead = [
    `<b>${esc(dong.nm)}</b> 일대는 가게가 있는 육각 칸이 ${dong.cells.length}개예요. 칸 둘레 300m 안 가게 수의 가운데 값은 <b>${comma(Math.round(ds.n300Med))}곳</b>으로, 서울 칸 가운데 ${rankText(ds.n300Up)}예요.`,
    `자리 성격은 ${esc(tt)}이에요.`,
    ds.sang.length ? `서울시가 정한 상권으로는 ${esc(ds.sang.slice(0, 4).map((x) => x.nm).join(' · '))}${ds.sang.length > 4 ? ` 등 ${ds.sang.length}곳` : ''}이 걸쳐 있어요.` : '서울시가 정한 상권은 걸쳐 있지 않아요.',
  ]
  const rows = ds.inds.slice(0, 20).map((x) => {
    const pp = pairPath(s, dong.gu, dong.nm, x.p.m.nm)
    const top = headRec(x)
    const name = s.has(pp) ? `<a href="${s.origin}${esc(enc(pp))}">${esc(x.p.m.nm)}</a>` : esc(x.p.m.nm)
    return `<tr><td>${name}</td><td>${comma(x.n)}곳</td><td>${top ? `${won(top.v)}<small>${esc(top.where)}</small>` : '—'}</td><td>${x.medPct == null ? '—' : esc(levelText(x.medPct))}</td></tr>`
  }).join('')
  const cells = dong.cells.map((i) => ({
    h3: a.cells.h3[i], cls: `st${storeClass(a.cells.n300[i])}`, label: String(a.cells.n300[i]), href: `${s.origin}/?cell=${a.cells.h3[i]}`,
    title: `둘레 300m 가게 ${comma(a.cells.n300[i])}곳`,
    name: `둘레 300m 가게 수 ${a.cells.n300[i]}`,
  }))
  const map = hexMap(c, cells, dong.cells, ds.d, `${dong.nm} 가게가 모인 정도 칸 지도 — 칸 ${dong.cells.length}개`)
  const nbs = c.nbDongs[ds.d].map((d) => c.dongs[d]).sort((x, y) => y.cells.length - x.cells.length).slice(0, 10).map((x) => {
    const pp = dongPath(s, x.gu, x.nm)
    return `<li>${s.has(pp) ? `<a href="${s.origin}${esc(enc(pp))}">${esc(x.nm)}</a>` : `<span>${esc(x.nm)}</span>`}</li>`
  }).join('')
  const facts = [
    `<div class="fact"><dt>둘레 300m 가게 수<span class="tag">기록</span></dt><dd>${comma(Math.round(ds.n300Med))}곳<span class="sub">칸 ${dong.cells.length}개의 가운데 값 · 서울 칸 ${esc(rankText(ds.n300Up))}</span></dd></div>`,
    `<div class="fact"><dt>아래 업종 가게<span class="tag">기록</span></dt><dd>${comma(total)}곳<span class="sub">매출 수준을 추정하는 업종 ${ds.inds.length}개 합 · 상가정보 ${esc(a.manifest.snapshot)}</span></dd></div>`,
    ...(ds.reb[0] ? [`<div class="fact"><dt>1층 임대료 (3.3㎡당)<span class="tag">기록</span></dt><dd>${esc(pyText(ds.reb[0].v))}<span class="sub">${esc(ds.reb[0].name)} · 한국부동산원 조사 상권</span></dd></div>`] : []),
    ...(c.stations[ds.d].length ? [`<div class="fact"><dt>역</dt><dd>${esc(c.stations[ds.d].slice(0, 3).map((x) => `${x.nm}역`).join(' · '))}<span class="sub">이 동네 칸 안에 있는 역</span></dd></div>`] : []),
  ]
  const body = `
<h1>${esc(dong.nm)} 상권 한눈에<small>서울 ${esc(dong.gu)} · 업종별 가게 수 · 가게당 월매출 · 매출 수준</small></h1>
<p class="lead">${lead.join(' ')}</p>
<dl class="facts">${facts.join('')}</dl>

<h2>업종별로 보면</h2>
<div class="scroll"><table class="tbl"><thead><tr><th>업종</th><th>가게</th><th>가게당 월매출</th><th>매출 수준 (추정)</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="hint">가게당 월매출은 이 동네에 걸친 상권 가운데 그 업종 가게가 가장 많은 곳(없으면 행정동)의 값이에요(카드 결제 기준 · ${a.be.meta.year}년). 매출 수준은 칸들의 가운데 값을 서울 평균 상권과 견준 추정이에요. 가게 10곳 이상인 업종만 실었어요.</p>

<h2>가게가 모인 정도</h2>
<figure class="map">${map}
<figcaption>숫자는 그 칸 둘레 300m 안의 가게 수(모든 업종)예요. 테두리만 있는 칸은 이웃 동네예요. <b>칸을 누르면</b> 점지 지도에서 그 자리가 열려요.</figcaption>
${legend('st', STORE_LABELS)}</figure>

<a class="cta" href="${s.origin}/?cell=${a.cells.h3[[...dong.cells].sort((x, y) => a.cells.n300[y] - a.cells.n300[x])[0]]}">지도에서 ${esc(dong.nm)} 보기 →</a>
<p class="hint">업종을 고르면 칸마다 매출 수준 · 같은 업종 가게 · 새 가게가 칠해져요.</p>

<section class="box"><h2>이 숫자를 읽을 때</h2><ul>
<li><b>가게당 월매출</b>은 서울시가 카드 결제로 만든 추정매출이에요 — 현금 · 계좌이체 · 배달앱 결제는 빠졌을 수 있어요.</li>
<li><b>매출 수준</b>은 상권 단위로 배운 관계를 칸에 옮긴 추정이에요 — 실제 매출이 아니에요. 업종마다 얼마나 맞는지는 업종 쪽과 지도의 '이 지도, 얼마나 맞나요?'에 있어요.</li>
<li><b>가게 수</b>는 육각 칸(한 변 약 170m)으로 센 값이라 동 경계와 조금 어긋나요 — 칸 안 가게가 가장 많은 법정동으로 묶었어요${dong.parts.length > 1 ? `(${esc(dong.parts.join(' · '))})` : ''}.</li>
<li>같은 칸 안에서도 골목 · 층 · 간판에 따라 크게 달라요. 계약이나 투자 판단의 근거로 쓰지 마세요.</li>
</ul></section>
${nbs ? `
<h2>이웃 동네</h2>
<ul class="chips">${nbs}</ul>` : ''}
${srcLine(c, s, ds.reb[0] ? ['한국부동산원 상업용부동산 임대동향조사'] : [])}`
  const topInd = ds.inds.slice(0, 3).map((x) => `${x.p.m.nm} ${comma(x.n)}곳`).join(' · ')
  return {
    path,
    html: page(s, {
      title: `${dong.nm} 상권 한눈에 — ${topInd} | 점지`,
      desc: `서울 ${dong.gu} ${dong.nm} 상권 요약 — ${topInd}. 업종별 가게 수 · 가게당 월매출(카드 결제 기준) · 자리별 매출 수준(추정)을 공공데이터로 봐요 — 점지`,
      path,
      crumbs: [{ nm: '점지', path: '/' }, { nm: '동네 요약', path: `${s.root}/` }, { nm: dong.gu, path: null }, { nm: dong.nm, path }],
    }, body),
  }
}

/** 목차 쪽 — 구 → 동 → 업종 */
export function indexPage(c: Ctx, s: Site, items: { ds: DongStat; pairs: PairStat[] }[]): { path: string; html: string } {
  const path = `${s.root}/`
  const byGu = new Map<string, typeof items>()
  for (const it of items) byGu.set(it.ds.dong.gu, [...(byGu.get(it.ds.dong.gu) ?? []), it])
  const body = `
<h1>동네 요약<small>서울 동네 · 업종별 가게 수 · 가게당 월매출 · 매출 수준</small></h1>
<p class="lead">점지 지도의 숫자를 동네와 업종별로 한 쪽씩 정리했어요. 쪽마다 [지도에서 보기]로 그 자리를 바로 열 수 있어요.</p>
${[...byGu].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([gu, its]) => `
<h2>${esc(gu)}</h2>
<ul class="kv">${its.map((it) => `<li><span class="k"><a href="${s.origin}${esc(enc(dongPath(s, gu, it.ds.dong.nm)))}">${esc(it.ds.dong.nm)}</a></span><span class="v" style="font-weight:400">${it.pairs.map((p) => `<a href="${s.origin}${esc(enc(pairPath(s, gu, it.ds.dong.nm, p.p.m.nm)))}">${esc(p.p.m.nm)}</a>`).join(' · ')}</span></li>`).join('')}</ul>`).join('')}
${srcLine(c, s)}`
  return {
    path,
    html: page(s, { title: '동네 요약 — 서울 동네 · 업종별 상권 숫자 | 점지', desc: '서울 동네와 업종별로 가게 수 · 가게당 월매출(카드 결제 기준) · 자리별 매출 수준(추정)을 한 쪽씩 정리했어요 — 점지', path, crumbs: [{ nm: '점지', path: '/' }, { nm: '동네 요약', path }] }, body),
  }
}
