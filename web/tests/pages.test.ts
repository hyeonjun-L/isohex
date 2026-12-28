/// <reference types="node" />
// 요약 쪽(검색에서 들어오는 문, pages/) — 쪽에 적힌 숫자를 자료 파일에서 따로 셈해 맞춰 본다 (2026-12-18).
// 만들개(pages/stats.ts)의 함수를 쓰지 않고 여기서 다시 센다 — 규칙을 바꾸면 여기와 어긋나 알게 된다
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { won } from '../src/core/check'
import { comma, josa } from '../src/core/format'
import { levelClass, levelText } from '../src/core/level'
import { quantile, siteCuts } from '../src/core/site'
import { LEVEL_COLORS, STORE_COLORS } from '../src/map/palette'
import { FEW, buildDongs, dongName, loadAll } from '../pages/data'
import { PAGES_CSS, contrast, inkOn, pairPath } from '../pages/render'
import { type Picks, CANON, MIN_CELLS, MIN_SHOPS, ROOT, buildSite, encPath } from '../pages/site'
import { statsSrc } from '../src/stats'
import { type RecRow, headRec } from '../pages/stats'

const a = loadAll(fileURLToPath(new URL('../public/data', import.meta.url)))
const picks = JSON.parse(readFileSync(new URL('../pages/picks.json', import.meta.url), 'utf8')) as Picks
const quiet = buildSite(a, { ...picks, live: false })
const live = buildSite(a, { ...picks, live: true })
const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
const n = a.cells.h3.length

describe('요약 쪽 — 동 묶기', () => {
  it('법정동 이름 → 부르는 이름', () => {
    expect(dongName('망원동')).toBe('망원동')
    expect(dongName('성수동1가')).toBe('성수동')
    expect(dongName('을지로3가')).toBe('을지로')
    expect(dongName('명륜1가')).toBe('명륜동')
    expect(dongName('영등포동')).toBe('영등포동')
  })

  it("가게가 거의 없는 칸은 빼고, 남은 칸은 동 하나에만 든다 · 문턱은 앱의 '가게가 거의 없는 곳'과 같다", () => {
    expect(FEW).toBe(siteCuts(a.cells.n300, a.site.tilt).few)
    const { list, ofCell } = buildDongs(a)
    const seen = new Set<number>()
    for (const d of list) {
      expect(d.cells.length, d.key).toBeGreaterThan(0)
      expect(d.nm, d.key).not.toMatch(/\d가$/)
      for (const i of d.cells) {
        expect(a.cells.n300[i]).toBeGreaterThanOrEqual(FEW)
        expect(seen.has(i)).toBe(false)
        seen.add(i)
      }
    }
    expect(new Set(list.map((d) => d.key)).size).toBe(list.length)
    let lived = 0
    for (let i = 0; i < n; i++) if (a.cells.n300[i] >= FEW && a.bdong.bd[a.bdong.c[i]]) lived++
    expect(seen.size).toBe(lived)
    expect([...ofCell].filter((d) => d >= 0).length).toBe(lived)
  })
})

describe('요약 쪽 — 머리에 쓰는 가게당 월매출', () => {
  const row = (p: Partial<RecRow>): RecRow => ({ level: '상권', where: 'x', v: 500, n: 20, cells: 3, idx: 0, out: false, ...p })
  it('끝값(서울 분포 5~95% 밖)과 가게 5곳 미만은 건너뛴다 · 상권이 없으면 행정동', () => {
    expect(headRec({ rec: [row({ where: 'a', out: true }), row({ where: 'b', n: 4 }), row({ where: 'c' })], recDong: [] })?.where).toBe('c')
    expect(headRec({ rec: [row({ out: true })], recDong: [row({ level: '행정동', where: 'd' })] })?.where).toBe('d')
    expect(headRec({ rec: [row({ out: true })], recDong: [] })).toBeNull()
  })
})

describe('요약 쪽 — 쪽에 적힌 숫자 = 자료에서 따로 센 값', () => {
  const { list: dongs } = buildDongs(a)
  const qs = a.be.meta.qs
  const cntOf = new Map<string, Int32Array>()
  const count = (codes: string[]) => {
    const key = codes.join()
    if (!cntOf.has(key)) {
      const c = new Int32Array(n)
      for (const code of codes) {
        const f = a.read<number[]>(`kinds/cnt/${code}.json`)
        for (let t = 0; t < f.length; t += 2) c[f[t]] += f[t + 1]
      }
      cntOf.set(key, c)
    }
    return cntOf.get(key)!
  }

  it('고른 묶음이 문턱을 넘는다 (자료를 갈아 얇아지면 빌드가 멈춘다)', () => {
    expect(MIN_CELLS).toBeGreaterThanOrEqual(3)
    expect(MIN_SHOPS).toBeGreaterThanOrEqual(10)
    expect(quiet.pages.size).toBe(1 + picks.dongs.length + picks.dongs.reduce((t, d) => t + d[2].length, 0))
  })

  for (const [gu, nm, inds] of picks.dongs) {
    it(`${gu} ${nm} — ${inds.join(' · ')}`, () => {
      const dong = dongs.find((d) => d.gu === gu && d.nm === nm)!
      const cs = dong.cells
      for (const ind of inds) {
        const m = a.inds.find((x) => x.paint && x.nm === ind)!
        const html = quiet.pages.get(pairPath({ root: ROOT }, gu, nm, ind))!
        expect(html, `${nm} ${ind} 쪽 없음`).toBeTruthy()
        const t = text(html)
        // 가게 수 — 칸 가게 수의 합
        const cnt = count(m.codes)
        const total = cs.reduce((s, i) => s + cnt[i], 0)
        expect(t).toContain(`${josa(ind, '이', '가')} ${comma(total)}곳 있어요`)
        expect(t).toContain(`가게가 있는 육각 칸 ${cs.length}개`)
        // 매출 수준 — 칠한 칸 · 높은 칸 · 낮은 칸 · 가운데 값
        const v = a.read<{ v: (number | null)[] }>(`ind/${m.k}.json`).v
        const pcts = cs.map((i) => v[i]).filter((x): x is number => x != null).map((x) => x / 10)
        const hi = pcts.filter((p) => levelClass(p) >= 4).length, lo = pcts.filter((p) => levelClass(p) <= 2).length
        expect(pcts.length).toBeGreaterThan(0)
        expect(t).toContain(`추정한 칸 ${pcts.length}개 가운데 ${lo > hi ? lo : hi}개가`)
        expect(t).toContain(`10% 넘게 ${lo > hi ? '낮고' : '높고'}, ${lo > hi ? hi : lo}개가`)
        expect(t).toContain(`${levelText(quantile(Float64Array.from(pcts).sort(), 0.5))}칸 ${pcts.length}개의 가운데 값`)
        // 가게당 월매출 — 이 동 칸을 2개 이상 덮는 상권 가운데 가게가 가장 많은 곳, 끝값 · 5곳 미만은 건너뜀. 없으면 한 칸 걸친 상권 · 행정동
        const be = a.be.ind.find((b) => b.k === m.k)!
        const rows = a.read<{ S: number[][]; D: number[][] }>(`be/ind/${m.k}.json`)
        const q05 = be.q[qs.indexOf(0.05)] / 10, q95 = be.q[qs.indexOf(0.95)] / 10
        const tally = (ix: number[], R: number[][], names: string[], min: number) => {
          const c = new Map<number, number>()
          for (const i of cs) if (ix[i] >= 0) c.set(ix[i], (c.get(ix[i]) ?? 0) + 1)
          return [...c].flatMap(([s, k]) => {
            const r = R.find((x) => x[0] === s)
            return r && k >= min ? [{ k, n: r[2], v: r[1] / 10, where: names[s] }] : []
          }).sort((x, y) => Number(x.k < 2) - Number(y.k < 2) || y.n - x.n || y.k - x.k)
        }
        const all = [
          ...tally(a.beCells.c2s, rows.S, a.bePlaces.sang.nm, 0),
          ...tally(a.beCells.c2d, rows.D, a.bePlaces.dong.nm, cs.length < 4 ? 0 : Math.max(2, Math.ceil(cs.length * 0.15))),
        ]
        const head = all.find((r) => r.v >= q05 && r.v <= q95 && r.n >= 5)
        if (head) {
          expect(t).toContain(`${head.where}에서는 가게당 월 ${won(head.v)}쯤 팔아요(${comma(head.n)}곳 평균`)
          expect(html).toContain(`<title>${nm} ${ind} 상권 — 가게 ${comma(total)}곳 · 가게당 월 ${won(head.v)} | 점지</title>`)
        } else expect(html).toContain(`<title>${nm} ${ind} 상권 — 가게 ${comma(total)}곳 | 점지</title>`)
        expect(t).toContain(`서울 가운데 값 ${won(be.q[qs.indexOf(0.5)] / 10)}`)
        // 새 가게 — 한 코드짜리 업종만
        if (m.codes.length === 1 && a.entry.ind.some((e) => e.k === m.codes[0])) {
          const e = a.read<{ O: number[]; K: number[] }>(`entry/${m.codes[0]}.json`), set = new Set(cs)
          let o = 0, k = 0
          for (let x = 0; x < e.O.length; x += 3) if (set.has(e.O[x])) o += e.O[x + 1]
          for (let x = 0; x < e.K.length; x += 2) if (set.has(e.K[x])) k += e.K[x + 1]
          expect(t).toContain(`${comma(o)}곳${a.entry.meta.stock.slice(0, 4)}년 말 가게 ${comma(k)}곳`)
        }
        // 칸 지도 — 칸마다 앱 주소(이 업종 코드 · 이 동의 칸), 칸 수만큼
        const hrefs = [...html.matchAll(/<a href="\/\?kind=([A-Z0-9]+)&amp;cell=([0-9a-f]{15})" rel="nofollow" aria-label="[^"]+">/g)]
        expect(hrefs.length).toBe(cs.length)
        const h3 = new Set(cs.map((i) => a.cells.h3[i]))
        for (const h of hrefs) {
          expect(m.codes).toContain(h[1])
          expect(h3.has(h[2])).toBe(true)
        }
      }
    })
  }
})

describe('요약 쪽 — 쪽 모양 · 검색에 내기', () => {
  it('쪽마다: 제목 하나 · 정식 주소 · 주의 문장 · 출처 줄 · 빈 값 없음 · 쪽끼리 링크는 있는 쪽으로만', () => {
    for (const [p, html] of quiet.pages) {
      expect(html.match(/<h1>/g)?.length, p).toBe(1)
      expect(html, p).toContain(`<link rel="canonical" href="${CANON}${encPath(p)}">`)
      // 링크 미리보기 — 카카오는 og:url 주소를 다시 읽으므로 정식 주소와 같게 · 그림 크기까지(처음 쪽과 같게, 2026-12-19)
      expect(html, p).toContain(`<meta property="og:url" content="${CANON}${encPath(p)}">`)
      expect(html, p).toContain(`<meta property="og:image" content="${CANON}/og.png">\n<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">`)
      expect(html, p).not.toMatch(/undefined|NaN|\[object|null곳/)
      expect(html, p).toContain(quiet.css.path)
      expect(html, p).toContain('© OpenStreetMap contributors')
      expect(html, p).toContain('/about.html')
      if (p !== `${ROOT}/`) {
        expect(html, p).toContain('계약이나 투자 판단의 근거로 쓰지 마세요')
        expect(html, p).toContain('실제 매출이 아니에요')
      }
      for (const m of html.matchAll(/href="(\/[^"?]*)"/g)) {
        const to = decodeURIComponent(m[1])
        if (to.startsWith(`${ROOT}/`)) expect(quiet.pages.has(to), `${p} → ${to}`).toBe(true)
      }
      // 행정동 임대시세 · 가게 이름은 싣지 않는다(W7.8) — 임대료는 한국부동산원 조사 상권 값만
      if (html.includes('1층 임대료')) expect(html, p).toContain('한국부동산원 조사 상권')
    }
    expect(quiet.css.text).toBe(PAGES_CSS)
    expect(quiet.css.path).toMatch(/^\/assets\/pages-[0-9a-f]{8}\.css$/)
  })

  it('조용히 낼 때는 noindex · sitemap에 없음, 검색에 낼 때는 noindex 없이 sitemap에 모두', () => {
    expect(quiet.urls).toEqual([])
    for (const html of quiet.pages.values()) expect(html).toContain('<meta name="robots" content="noindex">')
    for (const html of live.pages.values()) expect(html).not.toContain('noindex')
    expect(live.urls.length).toBe(live.pages.size)
    for (const u of live.urls) expect(u).toMatch(/^https:\/\/isohex\.leehyeonjun\.com\/%EB%8F%99%EB%84%A4\/[%0-9A-F/-]*$/)
    expect(new Set(live.urls).size).toBe(live.urls.length)
  })

  it('검색에 내는 묶음이면 앱 처음 화면 · 안내 쪽에서 목차로 가는 링크가 있다 (링크 없이 sitemap에만 있으면 외딴 쪽이 된다)', () => {
    if (!picks.live) return
    expect(readFileSync(new URL('../src/ui/Home.tsx', import.meta.url), 'utf8')).toContain(`href="${ROOT}/"`)
    expect(readFileSync(new URL('../public/about.html', import.meta.url), 'utf8')).toContain(`href="${ROOT}/"`)
    expect(live.pages.has(`${ROOT}/`)).toBe(true)
  })

  // 2026-12-28 — module로 실으면 비컨이 자기 토큰을 찾지 못해 아무것도 보내지 않는다 (tests/stats.test.ts · e2e/stats.spec.ts)
  it('방문 통계 비컨 — 넘겨받았을 때만, 실제 주소에서만, module이 아닌 보통 스크립트로', () => {
    const src = statsSrc(new URL(CANON).hostname, '')!
    const on = buildSite(a, picks, { beacon: src })
    for (const [p, html] of on.pages) {
      expect(html, p).toContain(`if (location.hostname === "isohex.leehyeonjun.com") { const s = document.createElement('script'); s.src = ${JSON.stringify(src)}; document.head.append(s) }`)
      expect(html.match(/cloudflareinsights/g)?.length, p).toBe(1)
    }
    for (const html of quiet.pages.values()) expect(html).not.toContain('cloudflareinsights')
  })

  it('주소는 NFC — 자모를 풀어 쓴 이름이면 실제 사이트에서 404가 난다', () => {
    for (const p of quiet.pages.keys()) expect(p).toBe(p.normalize('NFC'))
  })
})

// 2026-12-18 접근성 재 보기에서 찾은 것 — 칸 지도를 role="img"로 두어 화면 낭독기가 칸 링크를 못 읽었고, 칸 숫자 가운데 넷이 대비 3.1~4.2:1이었다
describe('요약 쪽 — 접근성', () => {
  it('칸 지도는 이름 붙은 묶음이고(그림 하나로 뭉치지 않는다) 칸 링크마다 이름이 있다', () => {
    let maps = 0
    for (const [p, html] of live.pages) {
      for (const svg of html.match(/<svg viewBox[\s\S]*?<\/svg>/g) ?? []) {
        maps++
        const head = svg.slice(0, svg.indexOf('>') + 1)
        expect(head, p).toContain('role="group"')
        expect(head, p).not.toContain('role="img"')
        expect(head, p).toMatch(/aria-label="[^"]+ 칸 지도 — 칸 \d+개"/)
        const links = [...svg.matchAll(/<a [^>]*aria-label="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)]
        expect(links.length, p).toBe((svg.match(/<a /g) ?? []).length) // 칸 링크마다 이름
        expect(links.length, p).toBeGreaterThan(0)
        for (const [, name, inner] of links) {
          expect(name, p).toMatch(/^.+ 가게 수 \d+.* — 지도에서 이 칸 보기$/)
          // 칸에 보이는 숫자는 이름 안에 낱말 하나로 (WCAG 2.5.3 — 말로 '29 누르기')
          const shown = /<text[^>]*>([^<]*)<\/text>/.exec(inner)?.[1]
          if (shown) expect(name.split(/[\s·—]+/), `${p} ${name}`).toContain(shown)
        }
      }
    }
    expect(maps).toBe(live.pages.size - 1) // 목차 말고는 쪽마다 칸 지도 하나
  })

  it('칸 색 위 숫자 — 색 단계마다 대비 4.5:1 이상 (밝은 · 어두운 화면)', () => {
    for (const pal of [LEVEL_COLORS, STORE_COLORS]) {
      for (const th of ['light', 'dark'] as const) {
        pal[th].forEach((c, j) => {
          const ink = inkOn(c)
          expect(contrast(c, ink), `${th} ${j} ${c} 위 ${ink}`).toBeGreaterThanOrEqual(4.5)
          // 스타일 파일이 실제로 그 색을 쓴다
          expect(PAGES_CSS, `${th} ${j}`).toContain(`${pal === LEVEL_COLORS ? 'lv' : 'st'}${j}+text,.t-${pal === LEVEL_COLORS ? 'lv' : 'st'}${j}{fill:${ink}}`)
        })
      }
    }
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5)
    expect(contrast('#777777', '#777777')).toBe(1)
  })
})
