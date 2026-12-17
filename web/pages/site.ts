/// <reference types="node" />
// 요약 쪽 — 고른 동 · 업종(pages/picks.json)으로 쪽 묶음을 만든다. 파일은 쓰지 않는다(build.ts가 쓴다 · 시험은 이 함수를 바로 부른다)
import { createHash } from 'node:crypto'
import { type All, buildDongs } from './data'
import { type Site, PAGES_CSS, dongPage, dongPath, indexPage, pairPage, pairPath } from './render'
import { type Ctx, type DongStat, type PairStat, buildCtx, dongStat, pairStat } from './stats'

/** pages/picks.json */
export interface Picks {
  /** false — 조용히: 쪽은 만들되 noindex · sitemap에 넣지 않음(폰에서 확인하는 동안). true — 검색에 낸다 */
  live: boolean
  /** [구, 동, 업종 이름…] — 업종은 칠하는 업종(ind/index.json)의 이름 */
  dongs: [string, string, string[]][]
}

export const CANON = 'https://isohex.leehyeonjun.com'
export const ROOT = '/동네'
/** 쪽을 만드는 문턱 — 고른 짝이 이보다 얇아지면(자료를 갈았을 때) 빌드를 멈춘다. 주소가 조용히 사라지거나 빈 쪽이 나가지 않게 */
export const MIN_CELLS = 3
export const MIN_SHOPS = 10

export interface Built {
  /** 쪽 경로('/동네/마포구/망원동/카페/') → HTML */
  pages: Map<string, string>
  css: { path: string; text: string }
  /** sitemap에 넣을 주소(퍼센트 인코딩) — live가 아니면 빈 배열 */
  urls: string[]
  ctx: Ctx
  jobs: { ds: DongStat; pairs: PairStat[] }[]
}

export const encPath = (p: string) => p.split('/').map(encodeURIComponent).join('/')

export function buildSite(a: All, picks: Picks, opt: { origin?: string; beacon?: string | null; links?: boolean } = {}): Built {
  const { list: dongs, ofCell } = buildDongs(a)
  const ctx = buildCtx(a, dongs, ofCell)
  const css = { path: `/assets/pages-${createHash('sha256').update(PAGES_CSS).digest('hex').slice(0, 8)}.css`, text: PAGES_CSS }
  const made = new Set<string>([`${ROOT}/`])
  const site: Site = {
    origin: opt.origin ?? '', canon: CANON, root: ROOT, css: css.path, noindex: !picks.live, beacon: opt.beacon ?? null,
    has: (p) => opt.links !== false && made.has(p),
  }
  const jobs: Built['jobs'] = []
  for (const [gu, nm, inds] of picks.dongs) {
    const d = dongs.findIndex((x) => x.gu === gu && x.nm === nm)
    if (d < 0) throw new Error(`요약 쪽: 동을 찾지 못함 — ${gu} ${nm} (pages/picks.json)`)
    if (dongs[d].cells.length < MIN_CELLS) throw new Error(`요약 쪽: ${gu} ${nm}은 가게가 있는 칸이 ${dongs[d].cells.length}개뿐 (문턱 ${MIN_CELLS})`)
    const ds = dongStat(ctx, d)
    const pairs = inds.map((n) => {
      const k = [...ctx.ind.values()].find((p) => p.m.nm === n)?.m.k
      if (!k) throw new Error(`요약 쪽: 칠하는 업종이 아님 — ${n} (${gu} ${nm})`)
      const s = pairStat(ctx, d, k)
      if (s.n < MIN_SHOPS) throw new Error(`요약 쪽: ${gu} ${nm} ${n} 가게가 ${s.n}곳뿐 (문턱 ${MIN_SHOPS})`)
      return s
    })
    made.add(dongPath(site, gu, nm))
    for (const p of pairs) made.add(pairPath(site, gu, nm, p.p.m.nm))
    jobs.push({ ds, pairs })
  }
  const pages = new Map<string, string>()
  const put = (p: { path: string; html: string }) => {
    if (pages.has(p.path)) throw new Error(`요약 쪽: 주소가 겹침 — ${p.path}`)
    pages.set(p.path, p.html)
  }
  for (const j of jobs) {
    put(dongPage(ctx, site, j.ds))
    for (const p of j.pairs) put(pairPage(ctx, site, p, j.ds, (d) => pairStat(ctx, d, p.p.m.k)))
  }
  put(indexPage(ctx, site, jobs))
  return { pages, css, urls: picks.live ? [...pages.keys()].sort().map((p) => `${CANON}${encPath(p)}`) : [], ctx, jobs }
}
