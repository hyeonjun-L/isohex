import { expect, test, type Page } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { cellToLatLng, latLngToCell } from 'h3-js'
import { buildPlaceIndex, findPlace, placeGrid, stationFrom, type StationData } from '../src/core/places'
import { LIST_MAX, rowSub } from '../src/core/cellList'
import { rowValue, type BeRow } from '../src/core/breakeven'
import { CHECK_DEFAULT, type BeInd, type BeMeta, type CheckInputs, beFor, runCheck, won } from '../src/core/check'
import { type KindsData, kindIndex } from '../src/core/kinds'
import { type UnmData, runUn, unDefaults, unSide } from '../src/core/unm'
import { type FitRaw, decodeFit, fitRows } from '../src/core/fit'
import { LEVEL_LABELS, levelClass, levelText, toPct } from '../src/core/level'

// 자료를 시험 쪽에서 따로 읽어 화면 값과 견준다
const ROOT = new URL('../public/data/', import.meta.url)
const { ver } = JSON.parse(readFileSync(new URL('latest.json', ROOT), 'utf8')) as { ver: string }
const read = <T,>(p: string) => JSON.parse(readFileSync(new URL(`${ver}/${p}`, ROOT), 'utf8')) as T
const cells = read<{ h3: string[]; dong: number[]; n300: number[] }>('cells.json')
const dongs = read<string[]>('dongs.json')
const index = read<{ k: string; nm: string; paint: boolean; rho: number; hit?: [number, number]; note?: string }[]>('ind/index.json')

// 지도를 여러 번 여는 긴 시험의 한도 — CI는 두 배 (playwright.config.ts의 timeout과 같은 까닭)
const LONG = process.env.CI ? 240_000 : 120_000

// 배경지도(브이월드)는 해외 CI에서 열리지 않는다 — 기다리지 않게 미리 끊는다
test.beforeEach(async ({ page }) => {
  await page.route('https://api.vworld.kr/**', (r) => r.abort())
})

async function mapReady(page: Page) {
  await page.waitForFunction(() => window.__jeomji?.map?.loaded() && !!window.__jeomji.map.getSource('cells'), null, { timeout: 45_000 })
  await page.waitForFunction(() => {
    const m = window.__jeomji!.map
    return m.querySourceFeatures('cells').length > 0
  })
}

/** 업종 칩을 누른다 — 폰에서 시트를 크게 펴 칩 줄이 가려 있으면 먼저 손잡이로 지도 크게(살짝) */
async function openKind(page: Page) {
  if (await page.locator('aside.panel').evaluate((el) => innerWidth < 640 && el.classList.contains('sheet-full'))) await page.getByTestId('sheet-handle').click()
  await page.getByTestId('kind-btn').click()
}

/** 칸 중심을 화면 좌표로 바꿔 누른다 — 그 자리가 지도 위 상자(범례 등)에 가려 있으면 지도를 올려 가리지 않는 자리에서
 *  (폰에서 시트가 반이고 업종 견주기 [A | B] 줄까지 서면 지도 띠가 좁아 범례가 가운데를 덮는다 — 8단계에서 견주기를 시트 안으로 옮긴다) */
async function clickCell(page: Page, h3: string) {
  const [lat, lng] = cellToLatLng(h3)
  await page.evaluate(([lng, lat]) => window.__jeomji!.map.jumpTo({ center: [lng, lat], zoom: 14 }), [lng, lat])
  await page.waitForFunction(() => window.__jeomji!.map.loaded())
  const { pt, moved } = await page.evaluate(([lng, lat]) => {
    const m = window.__jeomji!.map, c = m.getCanvas()
    const at = () => {
      const p = m.project([lng, lat]), r = c.getBoundingClientRect()
      return { x: r.left + p.x, y: r.top + p.y }
    }
    for (let k = 0; k < 6; k++) {
      const q = at()
      if (document.elementFromPoint(q.x, q.y) === c) return { pt: q, moved: k > 0 }
      m.panBy([0, 40], { animate: false })
    }
    return { pt: at(), moved: true }
  }, [lng, lat])
  if (moved) await page.evaluate(() => new Promise<void>((r) => { const m = window.__jeomji!.map; m.once('idle', () => r()); m.triggerRepaint() }))
  // 폰(터치) 설정에서는 눌러 보기로, 데스크톱은 마우스로
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await page.touchscreen.tap(pt.x, pt.y)
  else await page.mouse.click(pt.x, pt.y)
}

/** 칸 가운데에 마우스를 올린다(데스크톱 말풍선) — 지도가 멈춘 뒤 옆에서 다가간다(움직이는 동안 올린 칸은 지도가 쉰다) */
async function hoverAt(page: Page, x: number, y: number) {
  await page.waitForFunction(() => window.__jeomji!.map.loaded() && !window.__jeomji!.map.isMoving())
  await page.mouse.move(x - 24, y)
  await page.mouse.move(x, y, { steps: 3 })
}
async function hoverCell(page: Page, h3: string) {
  const [lat, lng] = cellToLatLng(h3)
  await page.evaluate(([lng, lat]) => window.__jeomji!.map.jumpTo({ center: [lng, lat], zoom: 14 }), [lng, lat])
  await page.waitForFunction(() => window.__jeomji!.map.loaded() && !window.__jeomji!.map.isMoving())
  const pt = await page.evaluate(([lng, lat]) => {
    const m = window.__jeomji!.map, r = m.getCanvas().getBoundingClientRect(), p = m.project([lng, lat])
    return { x: r.left + p.x, y: r.top + p.y }
  }, [lng, lat])
  await hoverAt(page, pt.x, pt.y)
}
/** 범례 막대 위 ▼가 막대의 어디쯤(0~1)에 섰나 */
async function markAt(page: Page) {
  const m = (await page.getByTestId('legend-mark').boundingBox())!, bar = (await page.locator('.ml-bar').boundingBox())!
  return (m.x + m.width / 2 - bar.x) / bar.width
}
/** 지도 위 번호 표시(후보 · 비교함) 중 다른 것에 가리지 않은 첫 표시 — 차례(1부터) · 칸 · 가운데 */
async function freeMark(page: Page) {
  return (await page.evaluate(() => {
    for (const [n, e] of [...document.querySelectorAll<HTMLElement>('.cand-no')].entries()) {
      const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2
      if (document.elementFromPoint(x, y) === e) return { n: n + 1, i: Number(e.dataset.i), x, y }
    }
    return null
  }))!
}

test('첫 화면 — 질문 셋 · 지도와 칸 8,322개 · 업종 목록, 칸을 누르면 동네 보기로', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto('/')
  await mapReady(page)
  expect(await page.evaluate(() => window.__jeomji!.cellCount)).toBe(cells.h3.length)
  await expect(page.getByTestId('home')).toBeVisible()
  await expect(page.getByTestId('home').locator('.questions .q-card')).toHaveCount(3)
  await expect(page.getByTestId('home').locator('.questions .q-card').first()).toContainText('내 주변 어디가 나을까?') // 대표 질문이 맨 앞
  await expect(page.getByTestId('home-unm')).toBeVisible() // 무인 · 소자본 문
  // 업종 고르기 — 상가정보 소분류 247개 + 무인매장 묶음 6종
  await openKind(page)
  await expect(page.getByTestId('kind-picker').locator('.kind-row')).toHaveCount(247 + 6)
  // 처음 목록은 볼 것이 많은 업종 먼저 — 매출 수준 지도가 있는 업종 중 가게가 가장 많은 백반/한정식 (가게 수만으로는 부동산 중개가 맨 위였다)
  await expect(page.getByTestId('kind-picker').locator('.kind-row').first()).toContainText('백반/한정식')
  await expect(page.getByTestId('kind-picker').locator('.kind-row').first()).toContainText('매출 수준')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('kind-picker')).toHaveCount(0)
  // 처음 화면 지도도 동네 보기 — 칸을 누르면 그 자리 카드, 카드를 닫으면 업종 없는 동네 보기 (탭은 없앴다, 화면 다시 잡기 11-25)
  await clickCell(page, cells.h3[cells.n300.indexOf(Math.max(...cells.n300))])
  await expect(page.getByTestId('home')).toHaveCount(0)
  await page.getByRole('button', { name: '고른 칸 지우기' }).click()
  await expect(page.getByTestId('legend-title')).toHaveText('가게가 모인 정도 — 반경 300m 가게 수')
  await expect(page).toHaveURL(/mode=map/)
  // 새로고침해도 동네 보기, ⬡를 누르면 처음 화면
  await page.reload()
  await mapReady(page)
  await expect(page.getByRole('heading', { name: '서울 칸 지도 (시험판)' })).toBeVisible()
  await expect(page.getByTestId('home')).toHaveCount(0)
  await page.getByTestId('brand').click()
  await expect(page.getByTestId('home')).toBeVisible()
  await expect(page).not.toHaveURL(/mode=/)
  expect(errors).toEqual([])
})

test('첫 화면 찾기 — 업종 이름이면 그 업종 지도, 동 이름이면 그 자리 카드', async ({ page }) => {
  await page.goto('/')
  await mapReady(page)
  await page.getByTestId('home-search').fill('카페')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/kind=I21201/)
  await expect(page.getByTestId('legend-title')).toHaveText('카페 매출 수준(추정) — 서울 이 업종 평균 상권 대비')
  await page.getByTestId('brand').click()
  await page.getByTestId('home-search').fill('망원1동')
  await page.getByRole('button', { name: /망원1동 \(마포구\)/ }).click()
  await expect(page.getByRole('heading', { name: '망원1동' })).toBeVisible()
  await expect(page.getByTestId('home')).toHaveCount(0) // 동네 보기로 넘어왔다
  await expect(page.getByTestId('search-hits')).toHaveCount(0) // 고르면 찾은 것 카드는 닫힌다
  // 바로 가기
  await page.getByTestId('brand').click()
  await page.getByTestId('home').getByRole('button', { name: '셀프 빨래방' }).click()
  await expect(page).toHaveURL(/kind=S20902/)
  await expect(page.getByTestId('legend-title')).toHaveText('같은 업종 — 이 칸과 둘레 6칸의 셀프 빨래방 가게 수')
})

test('예시로 보기 — 시청역 · 자동차 30분 · 카페 → 1번 후보 카드 → 끝', async ({ page }) => {
  test.setTimeout(LONG)
  await page.goto('/')
  await mapReady(page)
  await page.getByTestId('example').click()
  const tour = page.getByTestId('tour')
  await expect(tour).toContainText('예시로 보기 1/3')
  await expect(page.getByTestId('cand-list').locator('li')).toHaveCount(20, { timeout: 60_000 })
  await expect(tour).toContainText('20곳을 뽑았어요')
  await expect(page).toHaveURL(/kind=I21201/)
  await expect(page).toHaveURL(/mode=find/)
  await page.getByTestId('tour-next').click()
  await expect(tour).toContainText('예시로 보기 2/3')
  await expect(page.getByTestId('find-ctx')).toContainText('후보 1 · 자동차')
  await page.getByTestId('tour-next').click()
  await expect(tour).toContainText('예시로 보기 3/3')
  await expect(page.getByTestId('cand-list')).toBeVisible()
  await page.getByTestId('tour-next').click()
  await expect(tour).toHaveCount(0)
})

test('폰 아래 시트 — 처음 화면은 반, 손잡이를 누르면 크게 → 지도 크게(살짝) → 반, 끌어서도 바꾼다', async ({ page, isMobile }) => {
  test.skip(!isMobile, '폰에서만')
  await page.goto('/')
  await mapReady(page)
  const panel = page.locator('.panel')
  const handle = page.getByTestId('sheet-handle')
  await expect(panel).toHaveClass(/sheet-half/)
  /** 높이가 멈출 때까지 기다려 잰다 — 높이 바뀜 효과(0.2초)가 끝난 뒤, 두 번 잰 값이 같을 때.
   *  그림이 느린 CI에서는 효과가 늦게 흘러 '0.12초 뒤에도 같으면 멈춤'만으로는 시작 높이를 잰다(11-28) */
  const h = async () => {
    await page.waitForFunction(() => document.querySelector('.panel')!.getAnimations().length === 0)
    let a = -1, b = (await panel.boundingBox())!.height
    while (Math.abs(a - b) > 0.5) {
      await page.waitForTimeout(120)
      a = b
      b = (await panel.boundingBox())!.height
    }
    return b
  }
  const half = await h()
  await handle.click()
  await expect(panel).toHaveClass(/sheet-full/)
  const full = await h()
  await handle.click()
  await expect(panel).toHaveClass(/sheet-peek/)
  const peek = await h()
  expect(peek).toBeLessThanOrEqual(214)
  expect(peek).toBeLessThan(half)
  expect(half).toBeLessThan(full)
  expect(full).toBeLessThanOrEqual(page.viewportSize()!.height - 72)
  // 지도 여백이 시트를 따른다 (아래 여백 = 시트가 덮는 높이 + 8)
  await expect.poll(async () => Math.abs((await page.evaluate(() => window.__jeomji!.map.getPadding().bottom ?? 0)) - (peek + 8))).toBeLessThanOrEqual(1)
  // 손잡이를 위로 끌면 펴지고, 아래로 끌면 접힌다
  const box = (await handle.boundingBox())!
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y - 360, { steps: 8 })
  await page.mouse.up()
  await expect(panel).not.toHaveClass(/sheet-peek/)
  await h() // 펴지는 동안(0.2초) 손잡이도 움직인다 — 멈춘 뒤에 다시 잡는다
  const up = (await handle.boundingBox())!
  await page.mouse.move(x, up.y + up.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, page.viewportSize()!.height - 20, { steps: 8 })
  await page.mouse.up()
  await expect(panel).toHaveClass(/sheet-peek/)
  // 칸을 누르면 자리 카드는 반으로
  await clickCell(page, cells.h3[cells.n300.indexOf(Math.max(...cells.n300))])
  await expect(panel).toHaveClass(/sheet-half/)
})


test('칸을 누르면 행정동과 가게 수, 업종을 고르면 매출 수준', async ({ page }) => {
  // 가게가 많은 칸 하나 (카페가 칠해지는 칸)
  const cafe = index.find((d) => d.nm === '카페')!
  const v = read<{ v: (number | null)[] }>(`ind/${cafe.k}.json`).v
  let i = 0
  for (let j = 0; j < v.length; j++) if (v[j] != null && cells.n300[j] > cells.n300[i]) i = j
  const [dong, gu] = dongs[cells.dong[i]].split('|')

  await page.goto('/?kind=I21201') // 카페 (상가정보 소분류)
  await mapReady(page)
  // 성적표 — 동네 보기 안내 아래 '이 지도, 얼마나 맞나요?' 단추 (칸을 고르기 전): 이 업종 · 다음 해 · 칠하는 업종 전체 · 읽는 법
  const ten = (p: number) => `10곳 중 ${Math.round(p * 10)}곳`
  await page.getByTestId('score-open').click()
  await expect(page.getByTestId('score-ind')).toContainText(`카페 — 높다고 본 상권(위 20%)은 ${ten(cafe.hit![0])}, 낮다고 본 상권(아래 20%)은 ${ten(cafe.hit![1])}`)
  await expect(page.getByTestId('score-ny')).toContainText('2025년 자료만으로 배운 같은 모형은 2026년 상반기에')
  await expect(page.getByTestId('score-all')).toContainText(`칠하는 ${index.filter((d) => d.paint).length}개 업종`)
  await expect(page.getByTestId('score-how')).toContainText('운으로 찍으면 둘 다 10곳 중 5곳')
  await clickCell(page, cells.h3[i])
  await expect(page.getByTestId('score')).toHaveCount(0) // 칸을 고르면 카드의 '얼마나 믿을 수 있나'가 같은 말을 한다
  await expect(page.getByTestId('strength')).toContainText(`높다고 본 상권(위 20%)은 ${ten(cafe.hit![0])}`)
  await expect(page.getByRole('heading', { name: dong })).toBeVisible()
  await expect(page.getByTestId('card-sub')).toContainText(gu)
  await expect(page.getByTestId('n300')).toHaveText(`${cells.n300[i].toLocaleString('ko-KR')}곳`)
  const pct = v[i]! / 10
  const ratio = 1 + pct / 100
  const want = pct >= 95 ? `${(Math.round(ratio * 10) / 10).toFixed(1)}배` : pct >= 10 ? `${Math.round(pct / 10) * 10}% 높음` : pct <= -10 ? `${Math.round(-pct / 10) * 10}% 낮음` : '비슷함'
  await expect(page.getByTestId('level')).toHaveText(want)
  // 답 문장(한 줄 요약의 첫 마디 — 어떤 곳인가) · 공유하는 한 줄 요약 · 숫자 넷 더(접어 두고, 접은 줄에도 값)
  const answer = (await page.getByTestId('oneline').textContent())!
  expect(answer).toMatch(/요\.$/)
  const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  await expect(page.getByTestId('card-share')).toHaveAttribute('data-share', new RegExp(`^${esc(dong)} — ${esc(answer)} .*카페 매출 수준은 서울 평균 상권`))
  await expect(page.getByTestId('fact-pot')).toBeVisible()
  await expect(page.getByTestId('fact-rent')).toBeHidden()
  await expect(page.getByTestId('more4')).toContainText(`반경 300m 가게 ${cells.n300[i].toLocaleString('ko-KR')}곳`)
  await page.getByTestId('more4').locator('summary').click()
  for (const k of ['rent', 'same', 'surv']) await expect(page.getByTestId(`fact-${k}`)).toBeVisible()
  // 주소에 상태가 남는다
  await expect(page).toHaveURL(new RegExp(`cell=${cells.h3[i]}`))
  await expect(page).toHaveURL(/kind=I21201/)
  // 기둥은 고른 칸 하나에만 — 모든 칸에 높이 0으로 두면 납작한 면이 서울 전체를 기둥 색으로 덮는다 (11-03에 고침)
  const pillar = await page.evaluate(async () => {
    const m = window.__jeomji!.map
    const src = m.getSource('sel') as unknown as { getData: () => Promise<{ features: { id?: number | string }[] }> }
    return { src: m.getLayer('cells-pillar')!.source, ids: (await src.getData()).features.map((f) => Number(f.id)) }
  })
  expect(pillar).toEqual({ src: 'sel', ids: [i] })
})

test('동네 보기 지표 칩 — 업종을 고르면 넷, 바꾸면 범례 · 칸 색 · 주소가 따라간다', async ({ page }) => {
  const reb = read<{ cell: number[] }>('reb/index.json')
  const cafe = read<{ v: (number | null)[] }>(`ind/${index.find((d) => d.nm === '카페')!.k}.json`).v
  const inside = reb.cell.findIndex((r) => r >= 0)
  const outside = reb.cell.findIndex((r, i) => r < 0 && cafe[i] != null) // 매출 수준으로는 칠하고 임대료로는 비우는 칸
  const state = (i: number) => page.evaluate((id) => window.__jeomji!.map.getFeatureState({ source: 'cells', id }).c as number, i)

  // 업종을 고르기 전 — 가게 수 · 1층 임대료 (처음 화면에는 칩이 없다 — 동네 보기에서)
  await page.goto('/?mode=map')
  await mapReady(page)
  await expect(page.locator('.show-chip')).toHaveCount(2)
  await expect(page.getByTestId('show-store')).toHaveAttribute('aria-pressed', 'true')

  await page.goto('/?kind=I21201') // 카페
  await mapReady(page)
  await expect(page.locator('.show-chip')).toHaveCount(4)
  await expect(page.getByTestId('show-pot')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('legend-title')).toHaveText('카페 매출 수준(추정) — 서울 이 업종 평균 상권 대비')
  await expect.poll(() => state(outside)).toBeGreaterThanOrEqual(0)
  // 1층 임대료 — 조사 상권 안 칸만 칠한다
  await page.getByTestId('show-rent').click()
  await expect(page.getByTestId('legend-title')).toHaveText('1층 임대료 — 3.3㎡(1평)당 한 달')
  await expect(page).toHaveURL(/show=rent/)
  await expect.poll(() => state(outside)).toBe(-1)
  expect(await state(inside)).toBeGreaterThanOrEqual(0)
  // 같은 업종 — 카페 둘레 단계
  await page.getByTestId('show-same').click()
  await expect(page.getByTestId('legend-title')).toHaveText('같은 업종 — 이 칸과 둘레 6칸의 카페 가게 수')
  await expect(page.getByTestId('legend')).toContainText('60곳') // 편 범례는 '60곳 이상', 접은 한 줄 막대(폰)는 눈금 '60곳'
  await expect(page).toHaveURL(/show=same/)
  await expect.poll(() => state(outside)).toBeGreaterThanOrEqual(0) // 0곳도 칠한다('없음')
  // 새로고침해도 같은 지표
  await page.reload()
  await mapReady(page)
  await expect(page.getByTestId('show-same')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('show-entry').click()
  await expect(page.getByTestId('legend-title')).toHaveText('새 가게 — 이 칸과 둘레 6칸에 새로 생긴 카페')
  // 기본(매출 수준)으로 돌아오면 주소에서 빠진다
  await page.getByTestId('show-pot').click()
  await expect(page.getByTestId('legend-title')).toHaveText('카페 매출 수준(추정) — 서울 이 업종 평균 상권 대비')
  await expect(page).not.toHaveURL(/show=/)
})

test('범례는 지도 위에 — 데스크톱은 편 채 · 폰은 한 줄 막대, 자리 카드를 열어도 보이고, 후보 찾기는 시간 띠', async ({ page }) => {
  test.setTimeout(LONG) // 지도를 세 번 연다 — CI에서는 60초 가까이 걸린다(11-28 한 번 넘음)
  const narrow = page.viewportSize()!.width < 640
  const lg = page.getByTestId('legend')
  const panel = page.locator('aside.panel')
  /** 범례가 화면 안에서 패널에 가리지 않는다 — 폰은 아래 시트보다 위, 데스크톱은 패널 오른쪽.
   *  폰 범례는 시트 높이(--sheet-h, ResizeObserver)를 다음 그리기 때 따라간다 — 카드 내용이 막 들어온 순간 재면
   *  시트만 커지고 범례는 한 장면 늦을 수 있어(느린 CI, 11-28) 자리를 잡을 때까지 다시 잰다 */
  const clear = () => expect(async () => {
    const b = (await lg.boundingBox())!, p = (await panel.boundingBox())!
    expect(b.y).toBeGreaterThanOrEqual(56)
    expect(b.x + b.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    if (narrow) expect(b.y + b.height).toBeLessThanOrEqual(p.y)
    else expect(b.x).toBeGreaterThanOrEqual(p.x + p.width)
  }).toPass({ timeout: 10_000 })
  await page.goto('/?kind=I21201') // 카페
  await mapReady(page)
  await expect(lg).toBeVisible()
  await expect(page.locator('.legend-dock').getByTestId('legend')).toHaveCount(1) // 지도 위 범례 자리(폰은 시트 위, 데스크톱은 왼쪽 아래)
  await expect(panel.getByTestId('legend')).toHaveCount(0) // 패널 안에는 없다
  await clear()
  if (narrow) {
    // 한 줄 막대 — 일곱 단계 + 추정 안 함, 아래에 쉬운 말 세 마디
    await expect(page.getByTestId('legend-bar').locator('.ml-bar i')).toHaveCount(7)
    for (const t of ['절반 이하', '비슷', '2배 넘음', '추정 안 함']) await expect(lg).toContainText(t)
    await expect(page.getByTestId('legend-toggle')).toHaveAttribute('aria-expanded', 'false')
  } else {
    // 편 범례 — 단계마다 쉬운 말 일곱 줄 + 추정하지 않음
    await expect(page.getByTestId('legend-list').locator('li')).toHaveCount(8)
    await expect(lg).toContainText('평균의 절반 이하')
    await expect(lg).toContainText('추정하지 않음 (가게가 드문 곳)')
    await expect(page.getByTestId('legend-toggle')).toHaveAttribute('aria-expanded', 'true')
  }
  // 제목 줄을 누르면 접고 편다 — 지표를 바꿔도 고른 대로
  await page.getByTestId('legend-toggle').click()
  await expect(page.getByTestId(narrow ? 'legend-list' : 'legend-bar')).toBeVisible()
  await page.getByTestId('show-rent').click()
  await expect(page.getByTestId('legend-title')).toHaveText('1층 임대료 — 3.3㎡(1평)당 한 달')
  await expect(page.getByTestId(narrow ? 'legend-list' : 'legend-bar')).toBeVisible()
  await expect(lg).toContainText(narrow ? '칠하지 않은 곳 — 조사 상권 밖' : '25만 원')
  await page.getByTestId('legend-toggle').click()
  await page.getByTestId('show-pot').click()
  // 자리 카드를 열어도 범례는 그대로 보인다 (예전에는 카드 아래로 밀려 화면 밖이었다)
  const mang = latLngToCell(37.5556, 126.9048, 9) // 망리단길
  await clickCell(page, mang)
  await expect(page.getByTestId('oneline')).toBeVisible()
  await expect(lg).toBeVisible()
  await expect(page.getByTestId('legend-title')).toHaveText('카페 매출 수준(추정) — 서울 이 업종 평균 상권 대비')
  await clear()
  // 범례의 '이 칸' — 고른 칸의 단계: 폰은 막대 위 ▼만, 데스크톱은 편 목록의 그 줄을 진하게 + 범례 위 꼬리표 (W01 ⑦)
  const cafe = index.find((x) => x.nm === '카페')!
  const step = levelClass(toPct(read<{ v: (number | null)[] }>(`ind/${cafe.k}.json`).v[cells.h3.indexOf(mang)]))
  if (narrow) {
    await expect(page.getByTestId('legend-mark')).toBeVisible()
    expect(await markAt(page)).toBeCloseTo((step + 0.5) / 7, 1)
    await expect(page.getByTestId('legend-here')).toHaveCount(0)
  } else {
    await expect(page.getByTestId('legend-list').locator('li.on')).toHaveText(LEVEL_LABELS[step])
    await expect(page.getByTestId('legend-here')).toHaveText(`이 칸 — ${LEVEL_LABELS[step]}`)
  }
  if (narrow) {
    // 폰 — 시트를 크게 펴면(지도가 48px만 남는다) 범례를 감추고, 지도 크게(살짝)로 바꾸면 다시 보인다
    await page.getByTestId('sheet-handle').click()
    await expect(lg).toBeHidden()
    await page.getByTestId('sheet-handle').click()
    await expect(lg).toBeVisible()
    await clear()
  }
  // 후보 찾기 — 시간 띠(0 · 10 · 20 · 30분). 후보 번호를 덜 가리게 데스크톱도 한 줄 막대로 시작한다
  await page.goto('/?mode=find&kind=I21201')
  await mapReady(page)
  await expect(page.getByTestId('cand-list')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('legend-title')).toHaveText('기준점에서 자동차로 걸리는 시간 — 평일 낮')
  await expect(lg.locator('.ml-foot')).toHaveText('후보 — 번호는 목록에')
  await expect(page.getByTestId('legend-bar').locator('.ml-bar i')).toHaveCount(3)
  await expect(lg).toContainText('30분')
  await clear()
  // 펴면 띠마다 한 줄 + 경계선 · 후보 번호 · 기준점
  await page.getByTestId('legend-toggle').click()
  for (const t of ['10분 안', '20~30분', '30분 경계', '후보 — 번호는 목록에', '기준점']) await expect(lg).toContainText(t)
  // 처음 화면 — 업종을 고르기 전 지도(가게가 모인 정도)에도 범례가 있다. 처음 화면 시트도 반이라 폰에서도 보인다
  await page.goto('/')
  await mapReady(page)
  await expect(page.getByTestId('legend-title')).toHaveText('가게가 모인 정도 — 반경 300m 가게 수')
  await expect(lg).toBeVisible()
  await clear()
})

test('데스크톱 — 왼쪽에 붙은 패널 400px, 칸에 마우스를 올리면 테두리 · 말풍선 · 범례의 이 칸, 후보는 번호 핀, 비교함은 표 폭', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 640, '마우스를 올리는 말풍선은 데스크톱만 — 폰은 칸을 누르면 바로 자리 카드')
  test.setTimeout(LONG)
  const tip = page.getByRole('tooltip'), here = page.getByTestId('legend-here')
  const cafe = index.find((x) => x.nm === '카페')!
  const pot = read<{ v: (number | null)[] }>(`ind/${cafe.k}.json`).v
  await page.goto('/?kind=I21201') // 카페 — 매출 수준
  await mapReady(page)
  // 패널은 왼쪽 위 모서리에 붙은 400px, 칩 줄과 범례는 그 오른쪽 12px (W01)
  await expect(page.locator('aside.panel')).toHaveCSS('width', '400px')
  expect(await page.locator('aside.panel').boundingBox()).toMatchObject({ x: 0, y: 0, width: 400 })
  expect((await page.locator('.map-top').boundingBox())!.x).toBe(412)
  expect((await page.getByTestId('legend').boundingBox())!.x).toBe(412)
  // 매출 수준을 추정한 칸 하나(가게가 꽤 있는 곳) — 이름 · 값 한 마디 · 누르면 자리 카드
  const i = cells.h3.findIndex((_, j) => pot[j] != null && pot[j]! >= 150 && pot[j]! < 350 && cells.n300[j] > 300)
  const [dong, gu] = dongs[cells.dong[i]].split('|')
  const step = levelClass(toPct(pot[i]))
  await hoverCell(page, cells.h3[i])
  await expect(tip).toHaveText(`${dong} · ${gu}카페 매출 수준 ${levelText(toPct(pot[i]))} (추정) · 누르면 자리 카드`)
  await expect(tip.locator('.ct-t')).toHaveCSS('font-weight', '700')
  await expect.poll(() => page.evaluate(() => window.__jeomji!.map.querySourceFeatures('hov').length)).toBeGreaterThan(0) // 테두리
  await expect(here).toHaveText(`이 칸 — ${LEVEL_LABELS[step]}`)
  await expect(page.getByTestId('legend-list').locator('li.on')).toHaveText(LEVEL_LABELS[step])
  // 말풍선은 지도 안 · 패널 밖, 칸 옆
  const tb = (await tip.boundingBox())!
  expect(tb.x).toBeGreaterThanOrEqual(412)
  expect(tb.width).toBe(260)
  // 패널로 마우스를 옮기면 말풍선 · 테두리 · 이 칸이 사라진다(고른 칸이 없으니)
  await page.mouse.move(200, 400, { steps: 3 })
  await expect(tip).toHaveCount(0)
  await expect(here).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => window.__jeomji!.map.querySourceFeatures('hov').length)).toBe(0)
  // 누르면 자리 카드 — 고른 칸에는 말풍선을 띄우지 않고, 범례의 이 칸은 고른 칸을 가리킨다. 접은 막대에서는 ▼
  await clickCell(page, cells.h3[i])
  await expect(page.getByTestId('oneline')).toBeVisible()
  await hoverAt(page, 900, 300)
  await page.mouse.move(200, 400, { steps: 3 })
  await expect(here).toHaveText(`이 칸 — ${LEVEL_LABELS[step]}`)
  await hoverCell(page, cells.h3[i])
  await expect(tip).toHaveCount(0)
  await page.getByTestId('legend-toggle').click()
  await expect(page.getByTestId('legend-mark')).toBeVisible()
  expect(await markAt(page)).toBeCloseTo((step + 0.5) / 7, 1)
  // 후보 찾기 — 번호 점에 올리면 번호 핀 + 말풍선(번호 · 동 · 시간 · 값 · 가까운 역)
  await page.goto('/?mode=find&kind=I21201')
  await mapReady(page)
  await expect(page.getByTestId('cand-list')).toBeVisible({ timeout: 60_000 })
  await page.waitForFunction(() => !window.__jeomji!.map.isMoving())
  const c = await freeMark(page)
  const [cd, cg] = dongs[cells.dong[c.i]].split('|')
  await hoverAt(page, c.x, c.y)
  await expect(tip.locator('.ct-t')).toHaveText(`${c.n} ${cd} · ${cg}`)
  await expect(tip.locator('.ct-s')).toContainText('자동차 ')
  await expect(tip.locator('.ct-s')).toContainText('매출 수준 ')
  await expect(page.locator('.cand-no.hv')).toHaveAttribute('aria-label', `후보 ${c.n}`)
  await expect(here).toContainText('이 칸 — ')
  await page.mouse.move(200, 400, { steps: 3 })
  await expect(page.locator('.cand-no.hv')).toHaveCount(0)
  // 비교함 — 패널이 표 폭(셋이면 780px)으로 넓어지고, 곳마다 같은 생존은 표 아래 알림으로. 지도 번호에 올리면 번호 · 동
  const three = [latLngToCell(37.5556, 126.9048, 9), latLngToCell(37.5553, 126.9235, 9), latLngToCell(37.5627, 126.9236, 9)]
  await page.goto(`/?kind=I21201&mode=box&box=${three.join('_')}`)
  await mapReady(page)
  await expect(page.getByTestId('box-title')).toHaveText('비교함 — 카페 자리 3곳')
  await expect(page.locator('aside.panel')).toHaveCSS('width', '780px')
  await expect(page.locator('.box-tab tbody th').first()).toContainText('기록 · ')
  await expect(page.getByTestId('box-pot').locator('th')).toHaveText('카페 매출 수준추정 · 서울 이 업종 평균 상권 대비')
  await expect(page.locator('.box-tab').getByTestId('box-surv')).toHaveCount(0)
  await expect(page.locator('.box .knote').getByTestId('box-surv')).toContainText('업종 값이라 모든 곳이 같아요')
  await page.waitForFunction(() => !window.__jeomji!.map.isMoving())
  const b = await freeMark(page)
  const [bd, bg] = dongs[cells.dong[b.i]].split('|')
  await hoverAt(page, b.x, b.y)
  await expect(tip.locator('.ct-t')).toHaveText(`${b.n} ${bd} · ${bg}`)
  await expect(tip.locator('.ct-s')).toContainText('· 누르면 자리 카드')
})

test('지도 이름 층 — 멀리서는 구, 가까이서는 동 · 역(점과 함께), 고른 칸의 동은 크게 · 칸과 건물 위, 고른 칸 테두리 아래', async ({ page }) => {
  // 화면 다시 잡기 11 — 브이월드 Hybrid 대신 우리 자료로 이름만(core/names). 글자는 기기 글꼴로 그려 내려받기가 없다
  const names = (layer: string) =>
    page.evaluate((layer) => window.__jeomji!.map.queryRenderedFeatures({ layers: [layer] }).map((f) => String(f.properties!.nm)), layer)
  await page.goto('/?kind=I21201')
  await mapReady(page)
  await page.evaluate(() => window.__jeomji!.map.jumpTo({ center: [126.99, 37.56], zoom: 11 }))
  await expect.poll(() => names('names-gu'), { timeout: 15_000 }).toContain('종로구')
  expect(await names('names-dong')).toHaveLength(0) // 동 이름은 가까이서만
  const attrib = page.locator('.maplibregl-ctrl-attrib')
  await expect(attrib).not.toContainText('OpenStreetMap') // 역 이름(OpenStreetMap)이 없으면 그 출처도 없다
  // 망원1동 칸을 고르면 — 역 이름(역 자료가 오면) · 그 동 이름은 크게(보통 동 이름에서는 빠짐)
  await clickCell(page, latLngToCell(37.5556, 126.9048, 9))
  await expect(page.getByTestId('oneline')).toBeVisible()
  await expect.poll(() => names('names-st'), { timeout: 15_000 }).toContain('망원역')
  await expect(attrib).toContainText('역 © OpenStreetMap contributors') // 역 이름 · 자리는 OpenStreetMap(ODbL)
  await expect.poll(() => names('names-sel'), { timeout: 15_000 }).toEqual(['망원1동'])
  expect(await names('names-dong')).not.toContain('망원1동')
  expect(await names('names-gu')).toHaveLength(0)
  // 겹 순서 — 칸 · 건물 → 이름 → 고른 칸 기둥 · 테두리 (시안 '겹 순서')
  const order = await page.evaluate(() => window.__jeomji!.map.getStyle().layers.map((l) => l.id))
  for (const id of ['names-dong', 'names-st', 'names-gu', 'names-sel']) {
    expect(order.indexOf(id), id).toBeGreaterThan(order.indexOf('cells-fill'))
    expect(order.indexOf(id), id).toBeLessThan(order.indexOf('cells-pillar'))
  }
  if (order.includes('bldg')) expect(order.indexOf('bldg')).toBeLessThan(order.indexOf('names-dong'))
  // 카드를 닫으면 그 동도 보통 이름으로 돌아간다
  await page.getByRole('button', { name: '고른 칸 지우기' }).click()
  await expect.poll(() => names('names-sel')).toHaveLength(0)
})

test('동네 보기 — 폰은 시트 살짝(지도 크게)에서 쉬고, 칸을 고르면 반, 카드를 닫으면 다시 살짝 · 범례 한 장', async ({ page }) => {
  const narrow = page.viewportSize()!.width < 640
  const panel = page.locator('aside.panel')
  await page.goto('/?kind=I21201') // 카페
  await mapReady(page)
  // 이름 · 서울 가게 수 한 줄, 안내 두 줄, 단추 줄(견주기 · 이 지도, 얼마나 맞나요?)
  await expect(page.locator('.intro-head')).toContainText(/^카페서울 [\d,]+곳$/)
  await expect(page.locator('.intro p').first()).toHaveText(/^칸을 누르면 그 자리 카드가 나와요\. 새 가게 1년 생존은 \d+%예요\(서울 카페\)\.$/)
  await expect(page.getByTestId('score-open')).toHaveAttribute('aria-expanded', 'false')
  // 범례 머리 — 진한 이름 + [추정] + 흐린 잣대, 화면 읽기에는 제목 한 문장. 펴기 단추는 44px
  await expect(page.getByTestId('legend').locator('.ml-head')).toHaveText('카페 매출 수준추정서울 이 업종 평균 상권 대비')
  await expect(page.getByTestId('legend-toggle')).toHaveAttribute('aria-label', narrow ? '범례 펴기' : '범례 접기')
  expect((await page.getByTestId('legend-toggle').boundingBox())!.height).toBeGreaterThanOrEqual(44)
  if (!narrow) return
  await expect(panel).toHaveClass(/sheet-peek/)
  expect(await panel.evaluate((e) => e.getBoundingClientRect().height)).toBeLessThan(230)
  const btn = (await page.getByTestId('vs-open').boundingBox())!
  expect(btn.y + btn.height).toBeLessThanOrEqual(page.viewportSize()!.height) // 살짝에서도 단추 줄이 다 보인다
  await clickCell(page, latLngToCell(37.5556, 126.9048, 9)) // 망리단길
  await expect(page.getByTestId('oneline')).toBeVisible()
  await expect(panel).toHaveClass(/sheet-half/)
  await page.getByRole('button', { name: '고른 칸 지우기' }).click()
  await expect(panel).toHaveClass(/sheet-peek/)
  // 성적표를 열면 반으로 올라 내용이 보인다
  await page.getByTestId('score-open').click()
  await expect(panel).toHaveClass(/sheet-half/)
  await expect(page.getByTestId('score-ind')).toBeVisible()
  // 무인 유형은 안내(명단 · 가맹점 매출 · 창업비)가 길어 반에서 쉰다
  await page.goto('/?kind=UN-laundry')
  await mapReady(page)
  await expect(page.getByTestId('un-intro')).toBeVisible()
  await expect(panel).toHaveClass(/sheet-half/)
})

test('이 화면 칸 목록 — 지도에 보이는 칸을 값 순으로, 줄에 초점이 가면 지도에 테두리, 줄을 누르면 카드(← 목록), 지도를 옮기면 바뀌고 뒤로 가기로 닫힌다', async ({ page }) => {
  const narrow = page.viewportSize()!.width < 640
  const panel = page.locator('aside.panel')
  const cafe = index.find((d) => d.nm === '카페')!
  const v = read<{ v: (number | null)[] }>(`ind/${cafe.k}.json`).v
  const grid = placeGrid(cells)
  const places = buildPlaceIndex(grid, dongs, read<StationData>('places/stations.json'))
  // 망원역 둘레 · 연남동 둘레 — 시험이 따로 세는 칸(중심이 둘레 5km 안)
  const around = (lng: number, lat: number) => cells.h3.flatMap((h, i) => {
    const [a, b] = cellToLatLng(h)
    return Math.abs(b - lng) < 0.05 && Math.abs(a - lat) < 0.05 ? [[i, b, a]] : []
  })
  /** 지금 지도 여백(패널 · 시트 · 칩 줄에 가리지 않는 곳) 안에 중심이 그려지는 칸 */
  const seenNow = (pts: number[][]) => page.evaluate((pts) => {
    const m = window.__jeomji!.map, { top = 0, right = 0, bottom = 0, left = 0 } = m.getPadding(), c = m.getContainer()
    return pts.filter(([, lng, lat]) => {
      const p = m.project([lng, lat])
      return p.x >= left && p.x <= c.clientWidth - right && p.y >= top && p.y <= c.clientHeight - bottom
    }).map(([i]) => i)
  }, pts)
  const rowIds = () => page.getByTestId('list-rows').locator('[data-cell]').evaluateAll((els) => els.map((e) => Number((e as HTMLElement).dataset.cell)))
  const heading = page.locator('[data-focus="list"]')
  /** 지도의 목록 테두리(ring)에 선 칸 */
  const ringIds = () => page.evaluate(async () => {
    const s = window.__jeomji!.map.getSource('ring') as unknown as { getData: () => Promise<{ features: { properties: { i: number } }[] }> }
    return (await s.getData()).features.map((f) => f.properties.i)
  })
  const order = (seen: number[], hi: boolean) => seen.filter((i) => v[i] != null).sort((a, b) => (hi ? v[b]! - v[a]! : v[a]! - v[b]!) || a - b).slice(0, LIST_MAX)
  /** 지도가 멈추고 목록(제목의 칸 수 · 높은 순 줄)이 지금 화면과 같아질 때까지 — 그때의 화면 안 칸.
   *  폰은 시트 높이가 바뀌면 지도 여백이 뒤따라 바뀌며 지도가 옮겨 간다 — 그 뒤의 화면과 맞아야 한다 */
  async function settled(pts: number[][]): Promise<number[]> {
    let seen: number[] = []
    await expect.poll(async () => {
      await page.waitForFunction(() => window.__jeomji!.map.loaded() && !window.__jeomji!.map.isMoving())
      seen = await seenNow(pts)
      const h = await heading.textContent(), ids = await rowIds()
      return h === `이 화면의 칸 ${seen.length.toLocaleString('ko-KR')}개` && JSON.stringify(ids) === JSON.stringify(order(seen, true))
    }, { timeout: 20_000 }).toBe(true)
    return seen
  }

  await page.goto('/?kind=I21201')
  await mapReady(page)
  await page.evaluate(() => window.__jeomji!.map.jumpTo({ center: [126.9075, 37.5545], zoom: 14.6 }))
  // 목록이 처음 선 뒤로 줄이 바뀌는지 적어 둔다 — 폰에서 시트가 반으로 오르기 전 넓은 지도로 센 줄이 섰다가 바로 바뀌던 것(12-19)
  await page.evaluate(() => {
    const w = window as unknown as { __listCounts: string[] }
    w.__listCounts = []
    new MutationObserver(() => {
      const h = document.querySelector('[data-focus="list"]')?.textContent ?? ''
      if (/\d/.test(h) && w.__listCounts.at(-1) !== h) w.__listCounts.push(h)
    }).observe(document.body, { subtree: true, childList: true, characterData: true })
  })
  await page.getByTestId('list-open').click()
  await expect(page).toHaveURL(/list=1/)
  await expect(heading).toBeFocused()
  if (narrow) await expect(panel).toHaveClass(/sheet-half/)
  // 줄이 바뀌어도 화면 낭독기가 다 읽어 내리지 않게 — 알림 영역(aria-live) 밖
  await expect(page.locator('[aria-live] [data-testid="cell-list"]')).toHaveCount(0)
  await expect(page.getByTestId('list-head')).toHaveText('카페 · 매출 수준(추정) 높은 순')

  // ① 높은 순 — 시험이 센 화면 안 칸을 매출 수준 높은 순으로(같으면 칸 번호 순), 값이 없는 칸은 빼고 센다
  const mw = around(126.9075, 37.5545)
  let seen = await settled(mw)
  expect(seen.length).toBeGreaterThan(5)
  let want = order(seen, true)
  expect(await rowIds()).toEqual(want)
  expect(await page.evaluate(() => (window as unknown as { __listCounts: string[] }).__listCounts)).toEqual([`이 화면의 칸 ${seen.length}개`])
  // 폰 — [이 화면 칸 목록]을 누른 손가락 자리에 새로 선 줄을 '마우스를 올린' 것으로 잡아 테두리를 그리지 않는다
  if (narrow) expect(await ringIds()).toEqual([])
  const none = seen.filter((i) => v[i] == null).length
  if (none) await expect(page.getByTestId('list-none')).toContainText(`추정 안 함 칸 ${none}개`)
  // 줄 글 — 동 · 구 · 값(말풍선과 같은 말) · 가까운 역(방향) · 반경 300m 가게 수
  const top = page.getByTestId('list-rows').locator(`[data-cell="${want[0]}"]`)
  const [dg, gu] = dongs[cells.dong[want[0]]].split('|')
  await expect(top.locator('.pl')).toHaveText(`${dg} ${gu}`)
  await expect(top.locator('.tm')).toHaveText(levelText(toPct(v[want[0]])))
  await expect(top.locator('.cr-sub')).toHaveText(rowSub(stationFrom(places, grid.x[want[0]], grid.y[want[0]], 1000), cells.n300[want[0]], 'pot'))
  // 줄에 선 칸은 지도에서 패널 · 시트에 가리지 않은 곳에 있다
  const box = (await panel.boundingBox())!
  for (const i of want.slice(0, 5)) {
    const [lat, lng] = cellToLatLng(cells.h3[i])
    const p = await page.evaluate(([lng, lat]) => window.__jeomji!.map.project([lng, lat]), [lng, lat])
    if (narrow) expect(p.y).toBeLessThan(box.y)
    else expect(p.x).toBeGreaterThan(box.x + box.width)
  }

  // ② 낮은 순
  await page.getByTestId('list-lo').click()
  await expect(page.getByTestId('list-lo')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('list-head')).toHaveText('카페 · 매출 수준(추정) 낮은 순')
  expect(await rowIds()).toEqual(order(seen, false))
  await page.getByTestId('list-hi').click()

  // ③ 줄에 초점(키보드) · 마우스가 가면 지도의 그 칸에 테두리, Enter로 카드 — 닫기 대신 '← 목록', 돌아오면 초점은 그 줄
  const second = page.getByTestId('list-rows').locator(`[data-cell="${want[1]}"]`)
  await second.focus()
  await expect.poll(ringIds).toEqual([want[1]])
  if (!narrow) {
    await top.hover()
    await expect.poll(ringIds).toEqual([want[0]])
  }
  await second.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-focus="card"]')).toBeFocused()
  await expect(page).toHaveURL(new RegExp(`cell=${cells.h3[want[1]]}`))
  await expect(page).toHaveURL(/list=1/)
  await expect.poll(ringIds).toEqual([]) // 카드를 여는 동안 목록 테두리는 지운다(고른 칸은 고른 칸 테두리)
  await expect(page.getByRole('button', { name: '고른 칸 지우기' })).toHaveCount(0)
  await page.getByRole('button', { name: '칸 목록으로' }).click()
  await expect(page.getByTestId('cell-list')).toBeVisible()
  await expect(second).toBeFocused()
  if (narrow) await expect(panel).toHaveClass(/sheet-half/)

  // ④ 지도를 옮기면 목록도 — 연남동 둘레
  await page.evaluate(() => window.__jeomji!.map.jumpTo({ center: [126.9235, 37.5625], zoom: 14.6 }))
  const yn = around(126.9235, 37.5625)
  seen = await settled(yn)
  want = order(seen, true)
  expect(await rowIds()).toEqual(want)

  // ⑤ 폰 — 시트를 크게 펴 줄을 읽는 동안은 지도가 가려도 줄이 그대로, 다시 내리면 지도를 따라간다
  if (narrow) {
    const before = await heading.textContent()
    await page.getByTestId('sheet-handle').click()
    await expect(panel).toHaveClass(/sheet-full/)
    await page.waitForTimeout(600)
    await expect(heading).toHaveText(before!)
    expect(await rowIds()).toEqual(want)
    await page.getByTestId('sheet-handle').click() // 크게 → 지도 크게(살짝)
    await expect(panel).toHaveClass(/sheet-peek/)
    await page.getByTestId('sheet-handle').click() // 살짝 → 반
    await expect(panel).toHaveClass(/sheet-half/)
    seen = await settled(yn)
    expect(await rowIds()).toEqual(order(seen, true))
  }

  // ⑥ 지표를 바꾸면 줄도 그 지표로 — 같은 업종(곳 수)
  await page.getByTestId('show-same').click()
  await expect(page.getByTestId('list-head')).toHaveText('카페 · 같은 업종 많은 순')
  await expect(page.getByTestId('list-rows').locator('.tm').first()).toHaveText(/^[\d,]+곳$/)

  // ⑦ 닫으면 안내 칸, 초점은 [이 화면 칸 목록] — 다시 열고 뒤로 가기로 닫는다
  await page.getByTestId('list-close').click()
  await expect(page.getByTestId('cell-list')).toHaveCount(0)
  await expect(page.getByTestId('list-open')).toBeFocused()
  await expect(page).not.toHaveURL(/list=1/)
  await page.getByTestId('list-open').click()
  await expect(page).toHaveURL(/list=1/)
  await page.goBack()
  await expect(page.getByTestId('cell-list')).toHaveCount(0)
  await expect(page.getByTestId('list-open')).toBeVisible()
  if (narrow) await expect(panel).toHaveClass(/sheet-peek/)
})

test('이 화면 칸 목록 — 화면이 드문드문 그려지는 폰에서도 시트가 다 오른 뒤에 한 번만 센다 (지도 여백도 한 번)', async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 640, '폰 아래 시트에서만')
  // 느린 기기 흉내 — 크기 알림(ResizeObserver)을 0.3초에 한 번만 전한다. 시트 높이가 바뀌는 0.2초 동안에는 첫 알림 하나뿐이다.
  // 2026-12-28 CI #26(폰)이 이렇게 떨어졌다: 시트 높이 재는 곳(ui/useSheetSize)이 '알림이 140ms 없으면 멈춘 것'으로 보고 오르다 만 높이를 내,
  // 지도 여백이 두 번 바뀌고 목록은 시트에 가릴 칸까지 센 줄(16개)이 섰다가 10개로 바뀌었다 — 빠른 기기에서는 드러나지 않는다
  await page.addInitScript((GAP) => {
    const RO = window.ResizeObserver
    window.ResizeObserver = class {
      ro: ResizeObserver
      constructor(cb: ResizeObserverCallback) {
        let last = -1e9, pending: ResizeObserverEntry[] | null = null, timer = 0
        const me = this as unknown as ResizeObserver
        this.ro = new RO((entries) => {
          const now = performance.now()
          if (now - last >= GAP) {
            last = now
            cb(entries, me)
          } else {
            pending = entries
            if (!timer) timer = window.setTimeout(() => { timer = 0; last = performance.now(); const e = pending!; pending = null; cb(e, me) }, GAP - (now - last))
          }
        })
      }
      observe(el: Element, o?: ResizeObserverOptions) { this.ro.observe(el, o) }
      unobserve(el: Element) { this.ro.unobserve(el) }
      disconnect() { this.ro.disconnect() }
    } as unknown as typeof ResizeObserver
  }, 300)
  const panel = page.locator('aside.panel')
  await page.goto('/?kind=I21201')
  await mapReady(page)
  await expect(panel).toHaveClass(/sheet-peek/)
  await page.evaluate(() => window.__jeomji!.map.jumpTo({ center: [126.9075, 37.5545], zoom: 14.6 }))
  await page.waitForFunction(() => window.__jeomji!.map.loaded() && !window.__jeomji!.map.isMoving())
  await page.waitForTimeout(800) // 처음 시트 높이 · 여백이 자리 잡은 뒤부터 적는다
  // 목록을 연 뒤 — 목록 제목의 칸 수가 바뀐 차례와, 지도가 멈출 때마다의 아래 여백
  await page.evaluate(() => {
    const w = window as unknown as { __heads: string[]; __pads: number[] }
    w.__heads = []
    w.__pads = []
    const m = window.__jeomji!.map
    m.on('moveend', () => { const b = m.getPadding().bottom ?? 0; if (w.__pads.at(-1) !== b) w.__pads.push(b) })
    new MutationObserver(() => {
      const h = document.querySelector('[data-focus="list"]')?.textContent ?? ''
      if (/\d/.test(h) && w.__heads.at(-1) !== h) w.__heads.push(h)
    }).observe(document.body, { subtree: true, childList: true, characterData: true })
  })
  await page.getByTestId('list-open').click()
  await expect(panel).toHaveClass(/sheet-half/)
  await expect(page.getByTestId('list-rows')).toBeVisible()
  await page.waitForTimeout(1500) // 두 번째로 세는 일이 있으면 이 안에 온다(예전에는 첫 줄이 선 뒤 0.5초쯤)
  const got = await page.evaluate(() => {
    const w = window as unknown as { __heads: string[]; __pads: number[] }
    const m = window.__jeomji!.map, top = document.querySelector('aside.panel')!.getBoundingClientRect().top
    const stage = m.getContainer().getBoundingClientRect()
    return { heads: w.__heads, pads: w.__pads, cover: Math.round(stage.bottom - top), padNow: m.getPadding().bottom, head: document.querySelector('[data-focus="list"]')?.textContent }
  })
  expect(got.head).toMatch(/^이 화면의 칸 \d+개$/)
  expect(got.heads).toEqual([got.head]) // 칸 수는 한 번만 선다 — 섰다가 바뀌지 않는다
  expect(got.pads).toEqual([got.cover + 8]) // 지도 여백도 다 오른 시트 높이로 한 번만
  expect(got.padNow).toBe(got.cover + 8)
  // 줄에 선 칸은 모두 시트 위쪽(지도가 보이는 곳)에 있다
  const tops = await page.getByTestId('list-rows').locator('[data-cell]').evaluateAll((els) => els.map((e) => Number((e as HTMLElement).dataset.cell)))
  const box = (await panel.boundingBox())!
  for (const i of tops) {
    const [lat, lng] = cellToLatLng(cells.h3[i])
    const p = await page.evaluate(([lng, lat]) => window.__jeomji!.map.project([lng, lat]), [lng, lat])
    expect(p.y).toBeLessThan(box.y)
  }
})

test('후보 찾기 — 시청역 예시에서 차 30분 카페: 깔때기 · 20곳 · 경계선 · 번호, 바꾸면 주소에 남는다', async ({ page }) => {
  test.setTimeout(LONG)
  await page.goto('/?kind=I21201&mode=find')
  await mapReady(page)
  const list = page.getByTestId('cand-list').locator('li')
  await expect(list).toHaveCount(20, { timeout: 60_000 })
  // 목록이 먼저 — '후보 20곳' + 깔때기 한 줄, 칩 줄은 조건 요약(비슷한 자리만 · 같은 업종 · 순서)
  await expect(page.locator('.fl-head h2')).toHaveText('후보 20곳')
  await expect(page.getByTestId('funnel-line')).toHaveText(/^30분 안 3,378칸 → 카페 자리와 비슷한 [\d,]+칸 → 20곳$/)
  await expect(page.getByTestId('chip-like')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('opts-sum')).toContainText('같은 업종 제한 없음')
  const funnel = page.getByTestId('funnel') // 자세한 깔때기는 '왜 이 칸들인가' 안
  await expect(funnel).toContainText('자동차 30분 안에 닿는 칸3,378칸')
  await expect(funnel).toContainText('그중 카페 자리와 비슷한 칸')
  await expect(funnel).toContainText('20곳')
  // 지도 — 점 20개(번호 핀은 고르거나 목록에서 손을 올린 후보만) · 경계선 · 기준점(이름표) · OSM 출처
  await expect(page.locator('.cand-no.cand-dot')).toHaveCount(20)
  await expect(page.locator('.cand-no.hl, .cand-no.on')).toHaveCount(0)
  await expect(page.locator('.base-pt')).toHaveCount(1)
  await expect(page.locator('.bp-label')).toHaveText('기준점 시청역')
  await list.nth(1).getByRole('button').focus()
  await expect(page.locator('.cand-no.hl')).toHaveText('2')
  expect(await page.evaluate(() => window.__jeomji!.map.getLayoutProperty('iso-line', 'visibility'))).toBe('visible')
  await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('OpenStreetMap contributors')
  await expect(page.getByTestId('find')).toContainText('OpenStreetMap contributors (ODbL)')
  // 후보를 누르면 카드 맨 위에 '왜 후보인가'
  await list.first().getByRole('button').click()
  await expect(page.getByTestId('find-ctx')).toContainText(/^후보 1 · 자동차 \d+분/)
  await expect(page.getByTestId('find-ctx')).toContainText('1번째예요')
  await expect(page.locator('.cand-no.on')).toHaveText('1')
  await page.getByRole('button', { name: '후보 목록으로' }).click()
  await expect(list).toHaveCount(20)
  // 조건 — 띠의 [바꾸기]로 따로 연 시트(폰은 크게). 대중교통 · 출근 · 같은 업종 상한 — 주소에 남고 새로고침해도 같다
  await page.getByTestId('find-edit').click()
  await expect(page.getByTestId('find')).toHaveAttribute('aria-label', '후보 찾기 조건')
  await expect(page.getByTestId('base-now')).toContainText('예시(시청역)')
  await page.getByTestId('by-pt').click()
  await expect(page.getByTestId('find-strip')).toContainText('시청역 · 대중교통 30분 · 평일 낮')
  await page.getByRole('button', { name: '출근' }).click()
  await page.getByTestId('comp').selectOption('19')
  await expect(page.getByTestId('funnel-line')).toContainText('같은 업종 19곳 이하', { timeout: 30_000 })
  await expect(page.getByTestId('opts-sum')).toContainText('같은 업종 19곳 이하')
  await page.getByTestId('find-go').click()
  await expect(list.first()).toBeVisible({ timeout: 30_000 })
  await expect(funnel).toContainText('대중교통 30분 안에 닿는 칸')
  await expect(funnel).toContainText('그중 같은 업종이 19곳 이하인 칸')
  await expect(page).toHaveURL(/mode=find/)
  await expect(page).toHaveURL(/by=pt/)
  await expect(page).toHaveURL(/at=am/)
  await expect(page).toHaveURL(/comp=19/)
  const before = (await funnel.textContent())!
  await page.reload()
  await mapReady(page)
  await expect(page.getByTestId('cand-list').locator('li').first()).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('funnel')).toHaveText(before)
  // 동네 보기로 돌아가면 시간 띠 · 번호가 사라진다
  await page.getByTestId('tab-map').click()
  await expect(page.locator('.cand-no')).toHaveCount(0)
  await expect(page).not.toHaveURL(/mode=find/)
  expect(await page.evaluate(() => window.__jeomji!.map.getLayoutProperty('iso-line', 'visibility'))).toBe('none')
})

test('후보 찾기 — 동 이름으로 기준점, 지도에서 찍기, 카드의 \'여기서 후보 찾기\'', async ({ page }) => {
  test.setTimeout(LONG)
  await page.goto('/?kind=I21201&mode=find')
  await mapReady(page)
  await expect(page.getByTestId('cand-list').locator('li')).toHaveCount(20, { timeout: 60_000 })
  // 이름으로 찾기 — 조건 시트의 ① 기준점
  await page.getByTestId('find-edit').click()
  await page.getByTestId('base-search').fill('망원1동')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('base-now')).toHaveText('기준점: 망원1동 (마포구)')
  const mw = dongs.indexOf('망원1동|마포구')
  const places = buildPlaceIndex(placeGrid(cells), dongs, read<StationData>('places/stations.json'))
  await expect(page).toHaveURL(new RegExp(`from=${cells.h3[findPlace(places, '망원1동').e!.cell]}`))
  await expect(page.getByTestId('find-strip')).toContainText('망원1동 (마포구) · 자동차 30분')
  await expect(page.getByTestId('funnel-line')).toContainText('30분 안', { timeout: 30_000 })
  // 지도에서 찍기 — 조건 시트를 닫고 맨 위에 먹색 띠, 시트는 기준점 찍는 중. 후보가 아닌 칸 하나 (번호 표시가 가리지 않게)
  const taken = new Set(await page.locator('.cand-no').evaluateAll((els) => els.map((e) => Number((e as HTMLElement).dataset.i))))
  const target = cells.dong.findIndex((d, i) => d === mw && !taken.has(i) && cells.n300[i] > 50)
  await page.getByTestId('pick-btn').click()
  await expect(page.getByTestId('pick-banner')).toBeVisible()
  await expect(page.getByTestId('find')).toContainText('기준점 찍는 중')
  await clickCell(page, cells.h3[target])
  await expect(page).toHaveURL(new RegExp(`from=${cells.h3[target]}`))
  await expect(page.getByTestId('pick-banner')).toHaveCount(0)
  await expect(page.getByTestId('cand-list')).toBeVisible({ timeout: 30_000 }) // 찍으면 목록으로
  // 동네 보기 카드에서 '여기서 후보 찾기'
  await page.getByTestId('tab-map').click()
  await clickCell(page, cells.h3[target])
  await page.getByTestId('find-here').click()
  await expect(page.getByTestId('find-strip')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`from=${cells.h3[target]}`))
  await page.getByTestId('find-edit').click()
  await expect(page.getByTestId('base-now')).toContainText('기준점:')
})

test('공유 주소로 열면 그 칸으로 가서 패널에 가리지 않게 보여 준다', async ({ page }) => {
  // 기본 화면 가운데(중구)에서 먼 노원구 칸
  const cafe = index.find((d) => d.nm === '카페')!
  const v = read<{ v: (number | null)[] }>(`ind/${cafe.k}.json`).v
  let i = -1
  for (let j = 0; j < v.length; j++) {
    if (v[j] == null || !dongs[cells.dong[j]].endsWith('|노원구')) continue
    if (i < 0 || cells.n300[j] > cells.n300[i]) i = j
  }
  const [dong] = dongs[cells.dong[i]].split('|')
  const [lat, lng] = cellToLatLng(cells.h3[i])

  await page.goto(`/?kind=I21201&cell=${cells.h3[i]}`)
  await mapReady(page)
  await expect(page.getByRole('heading', { name: dong })).toBeVisible()
  const seen = await page.evaluate(([lng, lat]) => {
    const m = window.__jeomji!.map
    const p = m.project([lng, lat])
    const { top = 0, right = 0, bottom = 0, left = 0 } = m.getPadding()
    const { clientWidth: w, clientHeight: h } = m.getContainer()
    return { inside: p.x >= left && p.x <= w - right && p.y >= top && p.y <= h - bottom, zoom: m.getZoom() }
  }, [lng, lat])
  expect(seen.inside).toBe(true)
  expect(seen.zoom).toBeGreaterThanOrEqual(13)
})

test('위에서 보기 단추가 기울임을 0으로', async ({ page }) => {
  await page.goto('/')
  await mapReady(page)
  expect(await page.evaluate(() => window.__jeomji!.map.getPitch())).toBeGreaterThan(20)
  await page.getByRole('button', { name: '위에서 보기' }).click()
  await page.waitForFunction(() => window.__jeomji!.map.getPitch() < 0.5)
  await expect(page).toHaveURL(/view=top/)
})

test('줌 15에서 3D 건물이 뜨고 높이가 들어 있다', async ({ page }) => {
  await page.goto('/')
  await mapReady(page)
  // 서울시청 둘레, 위에서 — 줌 15 타일만 받게
  await page.evaluate(() => window.__jeomji!.map.jumpTo({ center: [126.978, 37.5665], zoom: 15.5, pitch: 0, bearing: 0 }))
  await page.waitForFunction(() => {
    const m = window.__jeomji!.map
    return !!m.getLayer('bldg') && m.querySourceFeatures('bldg', { sourceLayer: 'b' }).length > 100
  }, null, { timeout: 30_000 })
  const hs = await page.evaluate(() =>
    window.__jeomji!.map.querySourceFeatures('bldg', { sourceLayer: 'b' }).slice(0, 200).map((f) => f.properties.h as number),
  )
  expect(hs.every((h) => Number.isInteger(h) && h >= 2 && h <= 600)).toBe(true)
  expect(Math.max(...hs)).toBeGreaterThan(20) // 도심이라 높은 건물이 있다
  // 기본 모양(11-02 정함) — 건물을 바닥 칸 색으로 물들이고(식 = 배열) 진하게(0.5)
  expect(await page.evaluate(() => Array.isArray(window.__jeomji!.map.getPaintProperty('bldg', 'fill-extrusion-color')))).toBe(true)
  expect(await page.evaluate(() => window.__jeomji!.map.getPaintProperty('bldg', 'fill-extrusion-opacity'))).toBe(0.5)
  await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('국토교통부 GIS건물통합정보')
})

test('시안 비교(?proto=1) — 기본(칸 색 · 진하게)에서 회색 · 옅게로 바꾸면 주소에 남는다, 고른 칸에 기둥', async ({ page }) => {
  await page.goto('/?proto=1')
  await mapReady(page)
  await expect(page.getByTestId('proto')).toBeVisible()
  await page.evaluate(() => window.__jeomji!.map.jumpTo({ center: [126.978, 37.5665], zoom: 15.5, pitch: 0, bearing: 0 }))
  await page.waitForFunction(() => !!window.__jeomji!.map.getLayer('bldg'))
  // 칸 색 물들이기는 식(배열), 회색은 색 하나(문자열)
  await page.waitForFunction(() => Array.isArray(window.__jeomji!.map.getPaintProperty('bldg', 'fill-extrusion-color')))
  await page.getByRole('radio', { name: '회색' }).click()
  await page.waitForFunction(() => typeof window.__jeomji!.map.getPaintProperty('bldg', 'fill-extrusion-color') === 'string')
  await expect(page.getByRole('radio', { name: '진하게' })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('radio', { name: '옅게' }).click()
  await page.waitForFunction(() => window.__jeomji!.map.getPaintProperty('bldg', 'fill-extrusion-opacity') === 0.2)
  await expect(page).toHaveURL(/proto=1/)
  await expect(page).toHaveURL(/bldg=gray/)
  await expect(page).toHaveURL(/bop=0\.2/)
  expect(await page.evaluate(() => !!window.__jeomji!.map.getLayer('cells-pillar'))).toBe(true)
})

test('이동 시간 일꾼 — 시청에서 차로 30분 안 칸 (시안 비교판)', async ({ page }) => {
  await page.goto('/?proto=1')
  await page.waitForFunction(() => !!window.__jeomjiTravel, null, { timeout: 45_000 })
  const r = await page.evaluate(async () => {
    const c = await window.__jeomjiTravel!()
    const cells = await c.ready
    const t = await c.times('car', 6570, 'day') // 6570 = 서울시청(소공동)
    let n = 0
    for (const x of t) if (x <= 1800) n++
    return { cells, n, len: t.length }
  })
  // 기준값 — 옛 뷰어와 같은 그래프·다익스트라 (tests/travel.test.ts)
  expect(r).toEqual({ cells: cells.h3.length, n: 3378, len: cells.h3.length })
})

test('주의 문구가 있는 업종(세탁소)은 고르면 문구가, 칸을 누르면 모형의 힘이 보인다', async ({ page }) => {
  const laundry = index.find((d) => d.k === 'CS200031')!
  expect(laundry.paint).toBe(true)
  expect(laundry.nm).toBe('세탁소')
  const v = read<{ v: (number | null)[] }>(`ind/${laundry.k}.json`).v
  let i = 0
  for (let j = 0; j < v.length; j++) if (v[j] != null && cells.n300[j] > cells.n300[i]) i = j

  // 예전 주소(?ind=매출 수준 업종)는 그 업종의 첫 소분류 코드(세탁소 S20901)로 바뀐다
  await page.goto(`/?ind=${laundry.k}`)
  await mapReady(page)
  await expect(page).toHaveURL(/kind=S20901/)
  await expect(page.getByTestId('ind-note')).toHaveText(laundry.note!)
  await clickCell(page, cells.h3[i])
  const label = laundry.rho >= 0.3 ? '보통' : laundry.rho >= 0.2 ? '약함' : '아주 약함'
  await expect(page.getByTestId('strength')).toContainText(`모형의 힘: ${label}`)
  await expect(page.locator('.trust')).toContainText(laundry.note!)
  // 셀프 빨래방은 세탁소로 배운 매출 수준을 쓰지 않는다 (W7.15) — 카드는 '추정하지 않음', 지도는 같은 업종(새 가게 지도도 없는 업종)
  await openKind(page)
  await page.getByRole('searchbox', { name: '업종 이름', exact: true }).fill('셀프 빨래방')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/kind=S20902/)
  await expect(page.getByTestId('level')).toHaveText('추정하지 않음')
  await expect(page.getByTestId('legend-title')).toHaveText('같은 업종 — 이 칸과 둘레 6칸의 셀프 빨래방 가게 수')
  await expect(page.getByTestId('show-pot')).toHaveAttribute('aria-disabled', 'true')
  await page.getByTestId('show-pot').click({ force: true }) // 흐린 칩도 눌린다 — 까닭을 말하려고 (Playwright는 aria-disabled를 '누를 수 없음'으로 본다)
  await expect(page.locator('.show-note')).toHaveText('셀프 빨래방은 자리별 매출 수준을 추정하지 않아요')
  await expect(page.getByTestId('show-same')).toHaveAttribute('aria-pressed', 'true')
  // 칠하지 않는 업종은 값 파일을 내보내지 않는다
  for (const d of index.filter((x) => !x.paint)) expect(existsSync(new URL(`${ver}/ind/${d.k}.json`, ROOT))).toBe(false)
})

// 손익 점검 (마스터플랜 W7.4) — 노량진역 상권 카페: 예시 숫자면 본전 843만 원 ↔ 진입 뒤 평균 901만 원 (tests/check.test.ts와 같은 예)
const be = read<{ meta: BeMeta; ind: BeInd[] }>('be/index.json')
const bePlaces = read<{ sang: { nm: string[] } }>('be/places.json')
const beCells = read<{ c2s: number[]; c2d: number[] }>('be/cells.json')
const reb = read<{ rents: { n: string }[]; cell: number[] }>('reb/index.json')

test('손익 점검 — 카드에서 열고, 매물 숫자를 바꾸면 본전 매출 · 주소가 따라가고, 새로고침해도 그대로', async ({ page, isMobile }) => {
  const si = bePlaces.sang.nm.indexOf('노량진역(노량진)')
  const i = beCells.c2s.findIndex((x) => x === si)
  const ind = beFor('I21201', be.ind)!
  const r = read<{ S: number[][] }>(`be/ind/${ind.k}.json`).S.find((x) => x[0] === si)!
  const s = rowValue([r[0], 0, r[1], r[2], r[3], r[4]] as BeRow)
  const want = (rent: number) => `월 ${won(runCheck(ind, be.meta, { ...CHECK_DEFAULT, rent }, s, null).S)}`

  await page.goto(`/?kind=I21201&cell=${cells.h3[i]}`)
  await mapReady(page)
  await page.getByTestId('check-open').click()
  const chk = page.getByTestId('check')
  await expect(chk).toBeVisible()
  if (isMobile) await expect(page.locator('.panel')).toHaveClass(/sheet-full/)
  await expect(page.getByTestId('check-where')).toContainText("'노량진역(노량진)'")
  await expect(page.getByTestId('check-fit')).toHaveText("서울시 상권분석 '커피-음료'의 매출과 견줘요")
  await expect(page.getByTestId('check-example')).toContainText('처음 숫자는 예시예요')
  await expect(page.getByTestId('check-S')).toHaveText('월 843만 원')
  await expect(page.getByTestId('check-verdict')).toContainText('평균 월매출(901만 원)의 94%예요')
  await expect(page.getByTestId('check-profits').locator('tbody tr')).toHaveCount(4)
  await expect(page).toHaveURL(/chk=1/)
  await expect(page).not.toHaveURL(/in=/)
  // 매물 숫자 — 33㎡ · 월세 150만 원 (T3)
  await page.getByTestId('in-area').fill('33')
  await page.getByTestId('in-rent').fill('150')
  await expect(page.getByTestId('check-S')).toHaveText(want(150))
  await expect(page).toHaveURL(/in=33_150(&|$)/)
  await expect(page.getByTestId('check-example')).toContainText('주소에 남아요')
  // 칸을 지우는 중에는 0으로 바뀌지 않는다
  await page.getByTestId('in-rent').fill('')
  await expect(page.getByTestId('check-S')).toHaveText(want(150))
  await page.getByTestId('in-rent').fill('150')
  // 새로고침해도 그대로
  await page.reload()
  await mapReady(page)
  await expect(page.getByTestId('in-area')).toHaveValue('33')
  await expect(page.getByTestId('check-S')).toHaveText(want(150))
  // 예시 값으로 되돌리기 → 주소에서 빠진다, 자리 카드로 돌아가면 chk도
  await page.getByTestId('check-reset').click()
  await expect(page.getByTestId('check-S')).toHaveText('월 843만 원')
  await expect(page).not.toHaveURL(/in=/)
  await page.getByTestId('check-back').click()
  await expect(page.getByTestId('oneline')).toBeVisible()
  await expect(page).not.toHaveURL(/chk=/)
})

// 화면 다시 잡기 7 (S19 · S08) — 결과가 먼저, '견줄 업종'은 매물 숫자 아래, 공유는 맨 아래. 숫자를 고치는 동안은 아래 결과 줄
test('손익 점검 — 결과가 먼저, 매물 숫자를 고치는 동안은 아래 결과 줄 · [결과 보기]로 올라간다', async ({ page }) => {
  const si = bePlaces.sang.nm.indexOf('노량진역(노량진)')
  const i = beCells.c2s.findIndex((x) => x === si)
  await page.goto(`/?kind=I21201&cell=${cells.h3[i]}&chk=1`)
  await mapReady(page)
  await expect(page.getByTestId('check-S')).toHaveText('월 843만 원')
  await expect(page.getByTestId('check-verdict')).toContainText('평균만큼 팔면 남지만 여유가 크지 않아요')
  // 차례 — 본전 매출 → 매물 숫자 → 견줄 업종 → 같은 업종 월매출 → 남는 돈 → 월세 수준 → 공유
  const ids = ['check-S', 'in-area', 'check-bei', 'check-cmp', 'check-profits', 'check-rent', 'check-share']
  const tops = await page.getByTestId('check').evaluate((el, ids) => {
    const body = el.closest('.panel-body')!
    return ids.map((t) => el.querySelector(`[data-testid="${t}"]`)!.getBoundingClientRect().top + body.scrollTop)
  }, ids)
  expect([...tops].sort((a, b) => a - b)).toEqual(tops)
  // 맨 위(본전 매출이 보일 때)는 결과 줄이 없다
  const bar = page.getByTestId('check-bar')
  await expect(bar).toHaveCount(0)
  // 매물 숫자로 내려가 고치는 동안 — 본전 매출 상자가 화면 밖이면 아래에 결과 줄
  await page.locator('.panel-body').evaluate((e) => {
    const f = e.querySelector('.chk-inputs')!
    e.scrollTop += f.getBoundingClientRect().top - e.getBoundingClientRect().top
  })
  await page.getByTestId('in-rent').fill('150')
  await expect(page.getByTestId('check-S')).not.toHaveText('월 843만 원')
  const S = (await page.getByTestId('check-S').textContent())!
  await expect(bar).toBeVisible()
  await expect(bar).toContainText(/^본전 매출 · 진입 뒤 평균의 \d+%/)
  await expect(bar).toContainText(S)
  const box = await bar.boundingBox(), body = await page.locator('.panel-body').boundingBox()
  expect(Math.abs(box!.y + box!.height - (body!.y + body!.height))).toBeLessThan(2) // 본문 맨 아래에 붙는다
  // [결과 보기] — 상자로 올라가고, 결과 줄은 사라진다
  await page.getByTestId('check-bar-go').click()
  await expect(page.getByTestId('check-S')).toBeInViewport()
  await expect(bar).toHaveCount(0)
})

test('손익 점검 — 견줄 업종이 없으면 직접 고르고(bei), 부동산원 조사 상권이면 월세 수준', async ({ page }) => {
  const ri = reb.rents.findIndex((x) => x.n === '명동')
  const i = reb.cell.findIndex((x) => x === ri)
  await page.goto(`/?kind=S20902&cell=${cells.h3[i]}&chk=1&bei=NOPE`)
  await mapReady(page)
  await expect(page.getByTestId('check-fit')).toContainText("셀프 빨래방은 서울시 '세탁소' 매출")
  await expect(page).not.toHaveURL(/bei=/) // 없는 업종 코드는 풀린다
  await expect(page.getByTestId('check-res')).toHaveCount(0)
  // 월세 수준은 업종 없이도 — 예시 숫자(50㎡ · 월세 250 · 보증금 3,000)면 3.3㎡당 18.5만 원
  await expect(page.getByTestId('check-rent')).toContainText('이 상권(명동) 1층 평균 46.7만 원의 0.40배로 싼 편이에요')
  await page.getByTestId('check-bei').selectOption('CS200031')
  await expect(page.getByTestId('check-res')).toBeVisible()
  await expect(page.getByTestId('check-S')).toContainText('만 원')
  await expect(page).toHaveURL(/bei=CS200031/)
  // 업종을 바꾸면 직접 고른 견줄 업종은 풀린다
  await openKind(page)
  await page.getByRole('searchbox', { name: '업종 이름', exact: true }).fill('카페')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('check-fit')).toHaveText("서울시 상권분석 '커피-음료'의 매출과 견줘요")
  await expect(page).not.toHaveURL(/bei=/)
  // 지하 1층 — 그 상권 효용비율로 바꾼다
  await page.locator('.check .more summary').click()
  await page.getByTestId('in-floor').selectOption('-1')
  await expect(page.getByTestId('check-rent')).toContainText('지하 1층 평균')
  await expect(page).toHaveURL(/inx=______-1/)
})

test('첫 화면 ③ 이 자리 괜찮을까 — 동을 찾으면 그 자리 손익 점검이 바로 열린다', async ({ page }) => {
  await page.goto('/')
  await mapReady(page)
  await page.getByTestId('q-place').click()
  await expect(page.getByTestId('q3-hint')).toBeVisible()
  await page.getByTestId('home-search').fill('망원1동')
  await page.getByRole('button', { name: /망원1동 \(마포구\)/ }).click()
  await expect(page.getByTestId('check')).toBeVisible()
  await expect(page.getByTestId('check-where')).toContainText('망원1동 (마포구)')
  await expect(page).toHaveURL(/chk=1/)
  // 업종 전에는 업종부터 — 고르면 결과가 나온다
  await page.getByTestId('check').getByRole('button', { name: '업종 고르기' }).click()
  await page.getByRole('searchbox', { name: '업종 이름', exact: true }).fill('카페')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('check-S')).toContainText('만 원')
})

// 업종 둘 견주기 (마스터플랜 W7.4 '업종 고르기' · 와이어프레임 T1b) — 카페 vs 빵/도넛: 빵/도넛이 가게당 매출 1.4배, 카페가 가게 수 3.7배, 생존은 비슷
test('업종 견주기 — 첫 화면 ①에서 둘 고르면 차이 셋, 지도 위에서 바꾸면 칠하는 업종 · 자리 카드 · 주소가 따라간다', async ({ page }) => {
  const cafe = read<{ v: (number | null)[] }>(`ind/${index.find((d) => d.nm === '카페')!.k}.json`).v
  let i = 0
  for (let j = 0; j < cafe.length; j++) if (cafe[j] != null && cells.n300[j] > cells.n300[i]) i = j

  await page.goto('/')
  await mapReady(page)
  await page.getByTestId('q-kind').click()
  const picker = page.getByTestId('kind-picker')
  await expect(picker.getByRole('heading', { name: '어떤 업종이 나을까?' })).toBeVisible()
  await expect(page.getByTestId('pick-go')).toBeDisabled()
  const box = picker.getByRole('searchbox')
  await box.fill('카페')
  await box.press('Enter')
  await expect(page.getByTestId('pick-foot')).toContainText('1개 골랐어요 — 카페')
  await expect(page.getByTestId('pick-go')).toHaveText('지도 보기')
  await box.fill('빵')
  await box.press('Enter')
  await box.fill('치킨')
  await box.press('Enter') // 셋째는 고르지 않는다
  await expect(page.getByTestId('pick-foot')).toContainText('둘까지 고를 수 있어요')
  await expect(page.getByTestId('pick-foot')).toContainText('2개 골랐어요 — 카페 · 빵/도넛')
  await expect(page.getByTestId('pick-go')).toHaveText('견주기')
  await page.getByTestId('pick-go').click()

  await expect(page.getByTestId('cmp-title')).toHaveText('카페 vs 빵/도넛')
  await expect(page.getByTestId('diff-sales')).toContainText('가게당 매출은 빵/도넛이 1.4배 — 월 1,303만 원 vs 909만 원')
  await expect(page.getByTestId('diff-comp')).toContainText('경쟁 가게는 카페가 3.7배')
  await expect(page.getByTestId('diff-surv')).toContainText('버티는 힘은 비슷해요')
  await expect(page.getByTestId('cmp-table').locator('tbody tr')).toHaveCount(10)
  // 숫자 열 가지 표는 '자세히' 접는 줄 안 — 처음엔 접혀 있다 (화면 다시 잡기 S20)
  await expect(page.getByTestId('cmp-more')).toContainText('숫자 열 가지를 나란히')
  await expect(page.getByTestId('cmp-table')).toBeHidden()
  await page.getByTestId('cmp-more').locator('summary').click()
  await expect(page.getByTestId('cmp-table')).toBeVisible()
  // 칠할 업종 바꾸기는 지도 위가 아니라 시트 안, 머리 바로 아래
  await expect(page.locator('aside.panel').getByTestId('kind-seg')).toBeVisible()
  await expect(page.locator('.map-top').getByTestId('kind-seg')).toHaveCount(0)
  await expect(page).toHaveURL(/kind=I21201/)
  await expect(page).toHaveURL(/cmp=I21201_I21001/)
  await expect(page.getByTestId('legend-title')).toHaveText('카페 매출 수준(추정) — 서울 이 업종 평균 상권 대비')

  // 지도 위 [카페 | 빵/도넛] — 모형 v3부터 빵/도넛도 매출 수준을 칠한다(서울시 업종 이름 '빵집·제과'로, W7.16). 표 순서는 그대로
  const seg = page.getByTestId('kind-seg')
  await seg.getByRole('button', { name: '빵/도넛' }).click()
  await expect(page).toHaveURL(/kind=I21001/)
  await expect(page).toHaveURL(/cmp=I21201_I21001/)
  await expect(page.getByTestId('legend-title')).toHaveText('빵집·제과 매출 수준(추정) — 서울 이 업종 평균 상권 대비')
  await expect(page.getByTestId('show-pot')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('show-pot')).not.toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByTestId('diff-surv')).toContainText('둘 다 자리별 매출 수준 지도가 있어요')
  await expect(page.getByTestId('cmp-title')).toHaveText('카페 vs 빵/도넛')
  // 새로고침해도 그대로
  await page.reload()
  await mapReady(page)
  await expect(page.getByTestId('kind-seg').getByRole('button', { name: '빵/도넛' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('diff-sales')).toContainText('빵/도넛이 1.4배')

  // 같은 칸을 두 업종으로 — 칸 카드가 칠하는 업종을 따라간다
  await clickCell(page, cells.h3[i])
  await expect(page.getByTestId('fact-pot')).toContainText('추정서울 평균 상권 대비빵집·제과 매출 수준')
  await expect(page.getByTestId('fact-pot')).not.toContainText('추정하지 않음')
  // 왜 이 값인가 — 배수 다섯 줄(주변 가게 구성까지) + 모두 곱하면
  await page.locator('details.acc', { hasText: '왜 이 값인가' }).locator('summary').click()
  await expect(page.getByTestId('why').locator('.krow')).toHaveCount(6)
  await expect(page.getByTestId('why')).toContainText('주변 가게 구성')
  await page.getByTestId('kind-seg').getByRole('button', { name: '카페' }).click()
  await expect(page.getByTestId('fact-pot')).toContainText('추정서울 평균 상권 대비카페 매출 수준')
  await expect(page.getByTestId('fact-pot')).not.toContainText('추정하지 않음')
  await expect(page).toHaveURL(new RegExp(`cell=${cells.h3[i]}`))
  // 카드를 닫으면 견주기, '견주기 끝'이면 업종 하나로
  await page.getByRole('button', { name: '고른 칸 지우기' }).click()
  await page.getByTestId('cmp-end').click()
  await expect(page.getByTestId('compare')).toHaveCount(0)
  await expect(page.getByTestId('kind-seg')).toHaveCount(0)
  await expect(page).not.toHaveURL(/cmp=/)
  await expect(page).toHaveURL(/kind=I21201/)
})

test('업종 견주기 — 동네 보기 \'다른 업종과 견주기\', 머리줄에서 다른 업종을 고르면 끝', async ({ page }) => {
  await page.goto('/?kind=I21201')
  await mapReady(page)
  await page.getByTestId('vs-open').click()
  const picker = page.getByTestId('kind-picker')
  await expect(picker.getByRole('heading', { name: '견줄 업종 고르기' })).toBeVisible()
  await expect(picker.getByRole('button', { name: /^카페/ })).toHaveCount(0) // 지금 업종은 목록에서 뺀다
  await picker.getByRole('searchbox').fill('치킨')
  await picker.getByRole('searchbox').press('Enter')
  await expect(page.getByTestId('cmp-title')).toHaveText('카페 vs 치킨')
  await expect(page.getByTestId('diff-surv')).toContainText('1년 버티는 비율은 카페가 높아요')
  await expect(page).toHaveURL(/cmp=I21201_I21006/)
  // 잘못된 cmp 주소는 버린다
  await page.goto('/?kind=I21201&cmp=I21201_I21201')
  await mapReady(page)
  await expect(page.getByTestId('compare')).toHaveCount(0)
  await page.goto('/?kind=I21201&cmp=I21201_I21006')
  await mapReady(page)
  await expect(page.getByTestId('cmp-title')).toHaveText('카페 vs 치킨')
  // 머리줄에서 둘 밖의 업종을 고르면 견주기를 끝낸다
  await openKind(page)
  await page.getByTestId('kind-picker').getByRole('searchbox').fill('편의점')
  await page.getByTestId('kind-picker').getByRole('searchbox').press('Enter')
  await expect(page).toHaveURL(/kind=G20405/)
  await expect(page.getByTestId('compare')).toHaveCount(0)
  await expect(page).not.toHaveURL(/cmp=/)
})

// 비교함 (마스터플랜 W7.4 '비교함' · 와이어프레임 D3) — 자리 카드에서 담고, 탭에서 같은 줄로 견준다
test('비교함 — 카드에서 담고 빼기, 탭에서 줄마다 가장 높은·낮은 값, 위에서 보기 + 번호, 새로고침해도 그대로', async ({ page, isMobile }) => {
  test.setTimeout(LONG)
  const cafe = read<{ v: (number | null)[] }>(`ind/${index.find((d) => d.nm === '카페')!.k}.json`).v
  // 카페를 칠하는 칸 셋 — 반경 300m 가게가 많은 순으로, 서로 떨어진 구에서
  const pick: number[] = []
  const gus = new Set<string>()
  for (const j of cells.h3.map((_, j) => j).filter((j) => cafe[j] != null).sort((a, b) => cells.n300[b] - cells.n300[a])) {
    const gu = dongs[cells.dong[j]].split('|')[1]
    if (gus.has(gu)) continue
    gus.add(gu)
    pick.push(j)
    if (pick.length === 3) break
  }
  await page.goto('/?kind=I21201')
  await mapReady(page)
  await expect(page.getByTestId('tab-box')).toHaveCount(0) // 담기 전에는 탭이 없다
  for (const [n, i] of pick.entries()) {
    await clickCell(page, cells.h3[i])
    await expect(page.getByTestId('box-toggle')).toHaveText('비교함에 담기')
    await page.getByTestId('box-toggle').click()
    await expect(page.getByTestId('box-toggle')).toHaveText('비교함에서 빼기')
    await expect(page.getByTestId('tab-box')).toContainText(String(n + 1))
  }
  await expect(page).toHaveURL(new RegExp(`box=${pick.map((i) => cells.h3[i]).join('_')}`))
  // 비교함 — 위에서 보기, 번호 셋
  await page.getByTestId('tab-box').click()
  await expect(page.getByTestId('box-title')).toHaveText('비교함 — 카페 자리 3곳')
  await expect(page).toHaveURL(/mode=box/)
  await expect(page).toHaveURL(/view=top/)
  await expect(page.locator('.cand-no')).toHaveCount(3)
  await expect(page.locator('.cand-no').first()).toHaveAttribute('aria-label', '비교함 1')
  await page.waitForFunction(() => window.__jeomji!.map.getPitch() < 0.5)
  // 줄 — 반경 300m 가게는 첫 칸이 가장 많다(많은 순으로 골랐다). 폰은 표 대신 항목마다 세 곳 세로(옆으로 밀지 않는다, S21)
  if (isMobile) {
    await expect(page.locator('.box-places li')).toHaveCount(3)
    await expect(page.locator('.box-tab')).toHaveCount(0)
  }
  const n300 = page.getByTestId('box-n300')
  await expect(n300.locator('.box-cell').nth(0)).toContainText(`${cells.n300[pick[0]].toLocaleString('ko-KR')}곳`)
  await expect(n300.locator('.box-cell').nth(0)).toContainText('가장 많음')
  await expect(n300.locator('.box-cell').nth(2)).toContainText('가장 적음')
  await expect(page.getByTestId('box-pot').locator('.box-cell')).toHaveCount(3)
  await expect(page.getByTestId('box-sales')).toContainText('만 원')
  await expect(page.getByTestId('box-surv')).toContainText('84%')
  await expect(page.getByTestId('box-surv')).toContainText('업종 값이라 모든 곳이 같아요')
  // 새로고침해도 그대로
  await page.reload()
  await mapReady(page)
  await expect(page.getByTestId('box-title')).toHaveText('비교함 — 카페 자리 3곳')
  // 업종을 바꾸면 모든 곳이 따라간다
  await openKind(page)
  await page.getByTestId('kind-picker').getByRole('searchbox').fill('빵')
  await page.getByTestId('kind-picker').getByRole('searchbox').press('Enter')
  await expect(page.getByTestId('box-title')).toHaveText('비교함 — 빵/도넛 자리 3곳')
  await expect(page.getByTestId('box-pot').locator('.box-cell')).toHaveCount(3) // 모형 v3부터 빵/도넛도 곳마다 매출 수준
  // 칠하지 않는 업종(PC방 — v3에서도 자리 차이를 맞히지 못한다)은 한 줄로 말한다
  await openKind(page)
  await page.getByTestId('kind-picker').getByRole('searchbox').fill('PC방')
  await page.getByTestId('kind-picker').getByRole('searchbox').press('Enter')
  await expect(page.getByTestId('box-title')).toHaveText('비교함 — PC방 자리 3곳')
  await expect(page.getByTestId('box-pot')).toContainText('PC방은 자리별 매출 수준을 추정하지 않아요')
  // 자리 카드로 갔다가 돌아오기 · 빼기 · 모두 빼기
  await page.getByRole('button', { name: /^2 .+ 자리 카드$/ }).click()
  await expect(page.getByTestId('oneline')).toBeVisible()
  await page.getByRole('button', { name: '비교함으로' }).click()
  await page.getByTestId('box-remove-2').click()
  await expect(page.getByTestId('box-title')).toHaveText('비교함 — PC방 자리 2곳')
  await expect(page.locator('.cand-no')).toHaveCount(2)
  await expect(page).toHaveURL(new RegExp(`box=${cells.h3[pick[0]]}_${cells.h3[pick[2]]}`))
  await page.getByTestId('box-clear').click()
  await expect(page.getByTestId('box')).toContainText('담은 자리가 없어요')
  await expect(page).not.toHaveURL(/box=/)
})

test('비교함 — 다섯 곳이 차면 더 담지 못한다, 잘못된 칸은 주소에서 버린다', async ({ page }) => {
  const five = [0, 1000, 2000, 3000, 4000]
  await page.goto(`/?box=${five.map((i) => cells.h3[i]).join('_')}_zz_${cells.h3[0]}&mode=box`)
  await mapReady(page)
  await expect(page.getByTestId('box-title')).toHaveText('비교함 — 자리 5곳')
  await expect(page.getByTestId('box')).toContainText('업종을 고르면')
  await expect(page).toHaveURL(new RegExp(`box=${five.map((i) => cells.h3[i]).join('_')}(&|$)`))
  await page.getByTestId('tab-map').click() // 폰은 비교함 시트가 지도를 덮는다 — 동네 보기에서 칸을 누른다
  await expect(page.getByTestId('tab-box')).toContainText('5')
  await clickCell(page, cells.h3[5000])
  await expect(page.getByTestId('box-toggle')).toBeDisabled()
  await expect(page.getByText('비교함이 찼어요(5곳) — 하나를 빼고 담으세요.')).toBeVisible()
})

// 무인매장 묶음 (마스터플랜 W7.4 '업종 고르기'의 무인매장 묶음 · 와이어프레임 T1m · T1n) — 정보공개서가 붙은 무인 6종을 업종처럼
const unm = read<UnmData>('unm/index.json')
const cand = read<{ un: Record<string, number[]>; cnt: Record<string, number[]> }>('cand/index.json')
const nbs = read<number[]>('grid/nb.json')
const kix = kindIndex(read<KindsData>('kinds/index.json'), read<{ k: string; codes: string[]; paint: boolean }[]>('ind/index.json'), read<{ ind: { k: string }[] }>('entry/index.json').ind, unm)
/** 무인 유형의 본전 매출 글자 — 그 유형 예시 값 + 바꾼 숫자 */
const unWant = (k: string, over: Partial<CheckInputs> = {}) => {
  const u = unm.types.find((x) => x.k === k)!
  return `월 ${won(runUn(unSide(u, kix.byCode, be.ind), be.meta.card, { ...unDefaults(u), ...over }).S)}`
}
/** 칸 + 둘레 6칸 합 ([칸, 수]… 자료에서) */
const nearOf = (sparse: number[], i: number) => {
  const m = new Map<number, number>()
  for (let k = 0; k < sparse.length; k += 2) m.set(sparse[k], sparse[k + 1])
  let v = m.get(i) ?? 0
  for (let k = 0; k < 6; k++) if (nbs[i * 6 + k] >= 0) v += m.get(nbs[i * 6 + k]) ?? 0
  return v
}

test('무인매장 묶음 — 바로 가기에서 6종 카드, 업종과 섞지 않고 둘 고르면 차이 셋 · 예시 본전, 지도는 무인 가게 · 같은 업종', async ({ page }) => {
  await page.goto('/')
  await mapReady(page)
  await page.getByTestId('quick-unm').click()
  const picker = page.getByTestId('kind-picker')
  await expect(picker.getByRole('button', { name: '무인매장', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const cards = page.getByTestId('un-cards')
  await expect(cards.locator('li')).toHaveCount(6)
  await expect(cards.locator('li').first()).toContainText('무인 빨래방')
  await expect(cards.locator('li').first()).toContainText('늘어나는 중')
  await expect(cards.locator('li').first()).toContainText('1.9억 원')
  // 업종 247과는 섞어 고르지 않는다
  const box = picker.getByRole('searchbox')
  await box.fill('편의점')
  await box.press('Enter')
  await box.fill('무인 카페')
  await box.press('Enter')
  await expect(page.getByTestId('pick-foot')).toContainText('무인매장은 무인매장끼리 견줘요')
  await expect(page.getByTestId('pick-foot')).toContainText('1개 골랐어요 — 편의점')
  await expect(page.getByTestId('pick-go')).toHaveText('지도 보기')
  // 빼기 — 그 줄을 다시 고른다(찾기에서 Enter도 같다)
  await box.fill('편의점')
  await box.press('Enter')
  await expect(page.getByTestId('pick-foot')).toContainText('업종을 골라 주세요')
  await box.fill('')
  await cards.getByText('무인 아이스크림').click()
  await cards.getByText('무인 카페', { exact: true }).click()
  await expect(page.getByTestId('pick-foot')).toContainText('2개 골랐어요 — 무인 아이스크림 · 무인 카페')
  await expect(page.getByTestId('pick-go')).toHaveText('견주기')
  await page.getByTestId('pick-go').click()

  await expect(page.getByTestId('cmp-title')).toHaveText('무인 아이스크림 vs 무인 카페')
  await expect(page.getByTestId('diff-sales')).toContainText('가맹점 매출은 무인 아이스크림이 2.0배 — 월 920만 원 vs 458만 원')
  await expect(page.getByTestId('diff-sales')).toContainText('1.2배로 차이가 줄어요')
  await expect(page.getByTestId('diff-open')).toContainText('창업비는 무인 아이스크림이 절반 이하')
  await expect(page.getByTestId('diff-trend')).toContainText('흐름은 무인 카페가 나아요')
  await expect(page.getByTestId('unex-UN-icecream')).toContainText('1,162만 원')
  await expect(page.getByTestId('unex-UN-icecream')).toContainText('가맹점 평균의 126%')
  await expect(page.getByTestId('cmp-table').locator('tbody tr')).toHaveCount(10)
  await expect(page).toHaveURL(/kind=UN-icecream/)
  await expect(page).toHaveURL(/cmp=UN-icecream_UN-cafe/)
  // 지도 — 매출 수준 · 새 가게는 흐리게, 기본은 무인 가게
  await expect(page.getByTestId('show-unm')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('show-pot')).toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByTestId('show-entry')).toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByTestId('legend-title')).toHaveText('무인 가게 — 이 칸과 둘레 6칸의 무인 아이스크림')
  await page.getByTestId('show-same').click()
  await expect(page.getByTestId('legend-title')).toHaveText('같은 업종 — 이 칸과 둘레 6칸에서 무인 아이스크림과 손님을 나누는 가게 수')
  await expect(page).toHaveURL(/show=same/)
  await page.getByTestId('kind-seg').getByRole('button', { name: '무인 카페' }).click()
  await expect(page).toHaveURL(/kind=UN-cafe/)
  await expect(page.getByTestId('legend-title')).toHaveText('같은 업종 — 이 칸과 둘레 6칸에서 무인 카페와 손님을 나누는 가게 수')
  // 새로고침해도 그대로
  await page.reload()
  await mapReady(page)
  await expect(page.getByTestId('cmp-title')).toHaveText('무인 아이스크림 vs 무인 카페')
  // 견주기 끝 → 무인 카페 하나, '다른 무인 유형과 견주기'는 무인끼리만
  await page.getByTestId('cmp-end').click()
  await expect(page.getByTestId('un-intro')).toContainText('서울시 무인점포 명단 568곳 · 가맹점 평균 월매출 458만 원')
  await expect(page.getByTestId('vs-open')).toHaveText('다른 무인 유형과 견주기')
  await page.getByTestId('vs-open').click()
  await expect(page.getByTestId('un-cards').locator('li')).toHaveCount(5)
  await expect(page.getByTestId('kind-picker').getByRole('group', { name: '묶음' })).toHaveCount(0)
  await page.getByTestId('un-cards').getByText('무인 빨래방').click()
  await expect(page).toHaveURL(/cmp=UN-cafe_UN-laundry/)
  await expect(page.getByTestId('diff-sales')).toContainText('무인 빨래방은 브랜드 한 곳 값이라 거칠어요')
})

test('무인 유형 — 자리 카드는 무인 가게 · 같은 업종, 손익 점검은 브랜드 가운데 값과 견주고 바꾼 숫자는 유형을 바꿔도 남는다', async ({ page }) => {
  const h3 = '8930e1d80abffff', i = cells.h3.indexOf(h3) // 신촌동 — 명단의 무인 빨래방이 가장 많은 칸
  await page.goto(`/?kind=UN-laundry&cell=${h3}`)
  await mapReady(page)
  await expect(page.getByTestId('fact-unm')).toContainText(`무인 빨래방 ${nearOf(cand.un['빨래방'], i)}곳`)
  await expect(page.getByTestId('fact-same')).toContainText(`빨래방 ${nearOf(cand.cnt['빨래방'], i)}곳`)
  await expect(page.getByTestId('fact-surv')).toContainText('셀프 빨래방, 서울')
  await expect(page.getByTestId('fact-unm')).toContainText('명단에서 찾은 곳만')
  await expect(page.getByTestId('card-share')).toHaveAttribute('data-share', /\(명단에서 찾은 곳\)/)
  await page.getByTestId('check-open').click()
  await expect(page.getByTestId('check-fit')).toContainText('한 곳(워시엔조이)의 가맹점 평균 월매출(529만 원)')
  await expect(page.getByTestId('check-example')).toContainText('처음 숫자는 무인 빨래방 기본값이에요')
  await expect(page.getByTestId('in-area')).toHaveValue('63')
  await expect(page.getByTestId('check-S')).toHaveText(unWant('UN-laundry'))
  await expect(page.getByTestId('check-above')).toHaveText('견줄 수 있는 가맹 브랜드가 워시엔조이 한 곳뿐이라 거친 기준이에요.')
  await expect(page.getByTestId('brand-bars').locator('li')).toHaveCount(1)
  await expect(page.getByTestId('check-cmp')).toHaveCount(0) // 서울시 '세탁소' 매출은 참고로도 보이지 않는다 (W7.15)
  await expect(page).not.toHaveURL(/in=/)
  // 월세만 바꾸면 주소에 그것만
  await page.getByTestId('in-rent').fill('120')
  await expect(page.getByTestId('check-S')).toHaveText(unWant('UN-laundry', { rent: 120 }))
  await expect(page).toHaveURL(/in=_120(&|$)/)
  // 유형을 바꾸면 — 면적 · 초기 투자는 그 유형 값, 바꾼 월세는 그대로
  await openKind(page)
  await page.getByTestId('kind-picker').getByRole('searchbox').fill('무인 카페')
  await page.getByTestId('kind-picker').getByRole('searchbox').press('Enter')
  await expect(page).toHaveURL(/kind=UN-cafe/)
  await expect(page.getByTestId('in-area')).toHaveValue('31')
  await expect(page.getByTestId('in-rent')).toHaveValue('120')
  await expect(page.getByTestId('check-S')).toHaveText(unWant('UN-cafe', { rent: 120 }))
  await expect(page.getByTestId('brand-bars').locator('li')).toHaveCount(5)
  await expect(page.getByTestId('check-cmp')).toContainText("서울 '커피-음료' 상권별 가운데 값")
  // 새로고침해도 그대로, 되돌리면 주소에서 빠진다
  await page.reload()
  await mapReady(page)
  await expect(page.getByTestId('check-S')).toHaveText(unWant('UN-cafe', { rent: 120 }))
  await page.getByTestId('check-reset').click()
  await expect(page.getByTestId('check-S')).toHaveText(unWant('UN-cafe'))
  await expect(page).not.toHaveURL(/in=/)
})

test('무인 유형 — 후보 찾기는 명단 기준 비슷한 자리, 비교함 줄, 업종 견주기의 \'카페에는 무인 카페도\', 섞인 주소는 버린다', async ({ page }) => {
  test.setTimeout(LONG)
  await page.goto('/?kind=UN-cafe&mode=find')
  await mapReady(page)
  await expect(page.getByTestId('funnel')).toContainText('그중 무인 카페 자리와 비슷한 칸', { timeout: 60_000 })
  await expect(page.getByTestId('cand-list').locator('> li')).toHaveCount(20)
  await expect(page.getByTestId('find')).toContainText('서울시 무인점포 명단에서 찾은 무인 카페 194곳이 있는 칸의 가운데 80%') // '왜 이 칸들인가' 안
  await expect(page.getByTestId('opts-sum')).toContainText('주민이 많은 순') // 매출 수준이 없어 기본은 주민 순 (W7.15)
  // 비교함 — 매출 수준 줄 자리에 무인 가게, 매출은 브랜드 값 한 문장
  await page.goto('/?kind=UN-cafe&mode=box&box=8930e1d968bffff_8930e1d8a73ffff')
  await mapReady(page)
  await expect(page.getByTestId('box-title')).toHaveText('비교함 — 무인 카페 자리 2곳')
  await expect(page.getByTestId('box-unm')).toBeVisible()
  await expect(page.getByTestId('box-pot')).toHaveCount(0)
  await expect(page.getByTestId('box-sales')).toContainText('브랜드 5곳의 가운데 값 458만 원')
  // 업종 견주기 — 카페에는 무인 카페도 들어 있다고
  await page.goto('/?kind=I21201&cmp=I21201_I21001')
  await mapReady(page)
  await expect(page.getByTestId('cmp-inside')).toHaveText(/^카페에는 무인 카페도 들어 있어요/)
  // 무인 유형과 업종 247을 섞은 짝은 버린다
  await page.goto('/?kind=UN-cafe&cmp=UN-cafe_I21201')
  await mapReady(page)
  await expect(page.getByTestId('un-intro')).toBeVisible()
  await expect(page.getByTestId('compare')).toHaveCount(0)
  await expect(page).not.toHaveURL(/cmp=/)
})

// 뒤로 가기 · 이 자리에 맞는 업종 · 공유 (마스터플랜 W7.16 쓰임새 1 · 3, 점지 능력 9)
test('뒤로 가기는 앱 안에서 한 화면씩 — 자리 카드 · 맞는 업종 · 탭, 맞는 업종의 줄을 누르면 그 업종 카드', async ({ page }) => {
  const cafe = index.find((d) => d.nm === '카페')!
  const v = read<{ v: (number | null)[] }>(`ind/${cafe.k}.json`).v
  let i = 0
  for (let j = 0; j < v.length; j++) if (v[j] != null && cells.n300[j] > cells.n300[i]) i = j
  const want = fitRows(decodeFit(read<FitRaw>('ind/all.json')), read<{ k: string; nm: string; codes: string[]; rho: number }[]>('ind/index.json'), i)

  await page.goto('/?kind=I21201')
  await mapReady(page)
  await clickCell(page, cells.h3[i])
  await expect(page.getByTestId('oneline')).toBeVisible()
  await expect(page.getByTestId('card-share')).toHaveAttribute('data-share', /— .*카페 매출 수준/)
  // 맞는 업종 — 칠하는 업종마다 이 칸이 그 업종 칸들 가운데 어디쯤인지
  await page.getByTestId('fit-open').click()
  await expect(page).toHaveURL(/fit=1/)
  await expect(page.getByTestId('fit').locator('.fit-list li')).toHaveCount(want.rows.length)
  await expect(page.getByTestId('fit-row-1')).toContainText(want.rows[0].nm)
  await expect(page.getByTestId('fit-row-1')).toContainText(want.rows[0].upText)
  // 뒤로 → 자리 카드 → 카드 없는 지도 (앱 밖으로 나가지 않는다), 앞으로 → 다시 그 화면
  await page.goBack()
  await expect(page.getByTestId('fit')).toHaveCount(0)
  await expect(page.getByTestId('oneline')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`cell=${cells.h3[i]}`))
  await page.goBack()
  await expect(page.getByTestId('oneline')).toHaveCount(0)
  await expect(page).toHaveURL(/kind=I21201/)
  await expect(page).not.toHaveURL(/cell=/)
  await page.goForward()
  await expect(page.getByTestId('oneline')).toBeVisible()
  await page.goForward()
  await expect(page.getByTestId('fit-row-1')).toBeVisible()
  // 줄을 누르면 그 업종으로 자리 카드
  await page.getByTestId('fit-row-1').click()
  await expect(page).toHaveURL(new RegExp(`kind=${want.rows[0].code}`))
  await expect(page).not.toHaveURL(/fit=1/)
  await expect(page.getByTestId('fact-pot')).toContainText(`${want.rows[0].nm} 매출 수준`)
  // 갈래도 한 화면 — 카드의 '여기서 후보 찾기'로 갔다가 뒤로 가면 동네 보기(그 카드)
  await page.getByTestId('find-here').click()
  await expect(page).toHaveURL(/mode=find/)
  await page.goBack()
  await expect(page).not.toHaveURL(/mode=find/)
  await expect(page.getByTestId('find-strip')).toHaveCount(0)
  await expect(page.getByTestId('oneline')).toBeVisible()
})

// 주소 찾기 (W7.16 쓰임새 5) — 브이월드 검색 API를 흉내 내 응답한다. 브이월드 키 없이 빌드한 판에서는 건너뛴다
test('주소 찾기 — 첫 화면에서 도로명 주소를 넣으면 그 건물이 든 칸의 자리 카드, 못 쓰면 그렇다고 말한다', async ({ page }) => {
  const i = cells.h3.findIndex((_, j) => dongs[cells.dong[j]].startsWith('망원1동') && cells.n300[j] > 300)
  const [lat, lng] = cellToLatLng(cells.h3[i])
  let fail = false
  await page.route('https://api.vworld.kr/req/search**', (r) => {
    const u = new URL(r.request().url())
    const body = fail ? { response: { status: 'ERROR', error: { code: 'INVALID_KEY' } } }
      : u.searchParams.get('category') === 'road' ? { response: { status: 'OK', result: { items: [{ address: { road: '서울특별시 마포구 망원로 23', parcel: '서울특별시 마포구 망원동 395-1', bldnm: '' }, point: { x: String(lng), y: String(lat) } }] } } }
      : { response: { status: 'NOT_FOUND' } }
    return r.fulfill({ contentType: 'application/javascript', body: `${u.searchParams.get('callback')}(${JSON.stringify(body)})` })
  })
  await page.goto('/')
  await mapReady(page)
  const box = page.getByTestId('home-search')
  test.skip((await box.getAttribute('data-addr')) !== 'on', '브이월드 키 없이 빌드한 판')
  await box.fill('망원동') // 동 이름은 브이월드에 보내지 않는다
  await expect(page.getByTestId('hit-addr')).toHaveCount(0)
  await box.fill('망원로 23')
  await expect(page.getByTestId('hit-addr')).toContainText('마포구 망원로 23')
  await page.getByTestId('hit-addr').click()
  await expect(page).toHaveURL(new RegExp(`cell=${cells.h3[i]}`))
  await expect(page).not.toHaveURL(/망원로|%EB%A7%9D/) // 주소 글자는 주소(URL)에 남기지 않는다
  await expect(page.getByRole('heading', { name: '망원1동' })).toBeVisible()
  // 키에 검색 API가 없을 때 등 — 동 · 역으로 찾으라고 말한다
  fail = true
  await page.getByTestId('brand').click()
  await page.getByTestId('home-search').fill('망원로 25')
  await expect(page.getByTestId('addr-note')).toContainText('지금은 주소 찾기를 쓸 수 없어요')
})

// 무인 · 소자본 문 · 업종 고르기 창의 뒤로 가기 (W7.16 — 들어오는 문)
test('무인매장 문 — ?unm=1로 바로 6종 카드, 첫 화면 카드에서도. 업종 고르기 창은 뒤로 가기로 닫히고 고른 뒤에는 다시 뜨지 않는다', async ({ page }) => {
  // 들어오는 문 — 주소 하나로 무인 6종 카드
  await page.goto('/?unm=1')
  await mapReady(page)
  await expect(page.getByTestId('un-cards').locator('li')).toHaveCount(6)
  await expect(page).toHaveURL(/pick=two/)
  await expect(page).toHaveURL(/grp=unm/)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('kind-picker')).toHaveCount(0)
  await expect(page.getByTestId('home')).toBeVisible()
  // 첫 화면 카드 — 창업비 · 월매출 범위 한 줄
  await expect(page.getByTestId('home-unm')).toContainText('무인매장 · 소자본으로 시작한다면')
  await expect(page.getByTestId('home-unm')).toContainText(/창업비 .+~.+ · 가맹점 월매출 .+~.+로 견줘요/)
  await page.getByTestId('home-unm').click()
  await expect(page.getByTestId('un-cards').locator('li')).toHaveCount(6)
  // 뒤로 가기 = 창 닫기 (앱 밖으로 나가지 않는다)
  await page.goBack()
  await expect(page.getByTestId('kind-picker')).toHaveCount(0)
  await expect(page.getByTestId('home')).toBeVisible()
  // 처음 화면 칩 줄의 업종 칩으로 고른 뒤 뒤로 가면 창이 다시 뜨지 않고 앞 화면(처음 화면)으로
  await openKind(page)
  await expect(page).toHaveURL(/pick=one/)
  await page.getByTestId('kind-picker').getByRole('searchbox').fill('카페')
  await page.getByTestId('kind-picker').getByRole('searchbox').press('Enter')
  await expect(page.getByTestId('kind-picker')).toHaveCount(0)
  await expect(page).toHaveURL(/kind=I21201/)
  await expect(page).not.toHaveURL(/pick=/)
  await page.goBack()
  await expect(page.getByTestId('kind-picker')).toHaveCount(0)
  await expect(page.getByTestId('home')).toBeVisible()
})

// 2026-11-20 전체 검토 — 일상 낱말 · 동네 이름으로 찾기, 자리 카드의 이 동네 매출 · 손님 · 링크
test('일상 낱말 · 동네 이름으로 찾는다 — 커피는 카페, 가로수길은 그 상권 칸, 업종 고르기의 술집', async ({ page }) => {
  await page.goto('/')
  await mapReady(page)
  await page.getByTestId('home-search').fill('커피')
  await expect(page.getByTestId('search-hits').getByRole('button', { name: /^업종 카페 / })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/kind=I21201/)
  await page.getByTestId('brand').click()
  await page.getByTestId('home-search').fill('가로수길')
  await page.getByRole('button', { name: '상권 가로수길 (발달상권 · 강남구)' }).click()
  await expect(page.getByRole('heading', { name: '신사동' })).toBeVisible()
  await page.getByTestId('brand').click()
  await page.getByTestId('home-search').fill('익선동')
  await page.getByRole('button', { name: '동 익선동 (종로구 · 법정동)' }).click()
  await expect(page.getByRole('heading', { name: '종로1·2·3·4가동' })).toBeVisible()
  // 업종 고르기 — 업종 이름이 아니면 그렇다고 말하고, 그런 가게가 주로 실린 업종을 앞에
  await openKind(page)
  const picker = page.getByTestId('kind-picker')
  await picker.getByRole('searchbox').fill('술집')
  await expect(picker.getByTestId('alias-note')).toContainText('‘술집’은 업종 이름이 아니에요')
  await expect(picker.locator('.kind-row:not(.kind-none)').first()).toContainText('요리 주점') // 카페가 골라져 있어 맨 위는 '업종 없이 보기'
  await picker.getByRole('searchbox').press('Enter')
  await expect(page).toHaveURL(/kind=I21104/)
})

test('자리 카드 — 이 동네 가게당 월매출이 맨 앞, 손님은 접어 두고, 근처 매물 · 거리 보기 링크', async ({ page }) => {
  const i = cells.h3.indexOf(latLngToCell(37.5556, 126.9048, 9)) // 망리단길
  await page.goto(`/?kind=I21201&cell=${cells.h3[i]}`)
  await mapReady(page)
  await expect(page.getByRole('heading', { name: '망원1동' })).toBeVisible()
  // 기록(가게당 월매출) → 추정(매출 수준) → 같은 잣대로 견준 막대 → 숫자 넷 더(1층 임대료 · 같은 업종 · 반경 300m · 새 가게 생존)
  const keys = await page.locator('.place-card [data-testid^="fact-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
  expect(keys).toEqual(['fact-rec', 'fact-pot', 'fact-rent', 'fact-same', 'fact-surv'])
  await expect(page.getByTestId('rec')).toHaveText(/^[\d,]+만 원$/)
  await expect(page.getByTestId('fact-rec')).toContainText('기록카드 결제 기준 · 20')
  await expect(page.getByTestId('fact-rec')).toContainText('상권 망리단길')
  await expect(page.getByTestId('fact-rec')).toContainText('지금 있는 가게들의 평균')
  await expect(page.getByTestId('card-share')).toHaveAttribute('data-share', /카페는 이 동네에서 가게당 월/)
  const cmp = page.getByTestId('cmp')
  await expect(cmp).toContainText(/^서울 평균 상권\(가게당 월 [\d,]+만 원\)을 1로 보면/)
  await expect(cmp).toContainText(/기록이 동네 값\d+\.\d배추정이 칸 값\d+\.\d배$/)
  await expect(cmp.locator('.kcb-bar i')).toHaveCount(2)
  // 손님 — 접은 줄에 요약, 펴면 줄마다 서울 카페와 견준 말과 시간대 막대
  await expect(page.getByTestId('mix-sum')).toHaveText(/^주말 \d+% · .+시\) · .+%$/)
  await expect(page.getByTestId('mix-weekend')).toBeHidden()
  await page.getByTestId('mix').locator('summary').click()
  await expect(page.getByTestId('mix-weekend')).toContainText('서울 카페')
  await expect(page.getByTestId('mix-churn')).toContainText('새로 연 곳')
  await expect(page.getByTestId('mix-bars').locator('.tbar')).toHaveCount(6)
  // 링크 — 새 창, 법정동 매물 지도 · 칸 중심 로드뷰
  const listing = page.getByTestId('link-listing')
  await expect(listing).toHaveText(/^망원동 상가 매물 당근부동산/)
  await expect(listing).toHaveAttribute('href', 'https://realty.daangn.com/map/%EC%84%9C%EC%9A%B8%ED%8A%B9%EB%B3%84%EC%8B%9C/%EB%A7%88%ED%8F%AC%EA%B5%AC/%EB%A7%9D%EC%9B%90%EB%8F%99/%EC%83%81%EA%B0%80')
  await expect(listing).toHaveAttribute('target', '_blank')
  await expect(listing).toHaveAttribute('rel', /noopener/)
  const [lat, lng] = cellToLatLng(cells.h3[i])
  await expect(page.getByTestId('link-roadview')).toHaveAttribute('href', `https://map.kakao.com/link/roadview/${lat.toFixed(6)},${lng.toFixed(6)}`)
})

// 공개 준비 (2026-11-21) — 안내 · 출처 쪽과 검색 허용
test('첫 화면 아래 안내 링크 → 안내 쪽: 문의 메일 · 출처 · 판, 지도로 돌아오기', async ({ page }) => {
  await page.goto('/')
  await mapReady(page)
  await expect(page.getByTestId('about-link')).toHaveAttribute('href', '/about.html')
  await page.getByTestId('about-link').click()
  await expect(page).toHaveURL(/about\.html$/)
  await expect(page.getByRole('heading', { name: '안내 · 자료 출처 · 문의' })).toBeVisible()
  await expect(page.locator('a[href="mailto:beeminor60@gmail.com"]')).toBeVisible()
  await expect(page.locator('body')).toContainText('© OpenStreetMap contributors')
  await expect(page.locator('#ver')).toContainText(`자료 판 ${ver}`) // manifest에서 판 · 기간을 채운다
  await expect(page.locator('#graph')).toHaveAttribute('href', `/data/${ver}/graph/mv.json`) // 이동 그래프 파일(ODbL로 내놓는다)도 판 폴더 주소로
  await page.getByRole('link', { name: '지도로 돌아가기 →' }).click()
  await expect(page.getByTestId('home')).toBeVisible()
})

// 상태 화면 (화면 다시 잡기 S15–S17 · 9단계) — 받는 중 · 못 받음 · 지도를 못 그림. 빈 화면으로 끝나지 않는다
test('처음 자료를 받는 동안 — 받는 것 넷과 막대, 다 오면 지도', async ({ page }) => {
  let release!: () => void
  const hold = new Promise<void>((r) => (release = r))
  await page.route('**/entry/index.json', async (r) => {
    await hold
    await r.continue()
  })
  await page.goto('/')
  await expect(page.getByTestId('loading')).toContainText('자료를 받는 중이에요')
  await expect(page.getByTestId('loading')).toContainText('처음 한 번은 자료 약 0.4MB를 받아요')
  await expect(page.getByTestId('load-base')).toContainText(`칸 ${cells.h3.length.toLocaleString('ko-KR')}개 · 구 경계받음`)
  await expect(page.getByTestId('load-kinds')).toContainText('업종 목록받음')
  await expect(page.getByTestId('load-unm')).toContainText('무인매장받음')
  await expect(page.getByTestId('load-entry')).toContainText('새 가게받는 중')
  // 받은 것 셋 + 받는 중 하나(반) → 88%
  await expect(page.getByRole('progressbar', { name: '자료 받기' })).toHaveAttribute('aria-valuenow', '88')
  release()
  await mapReady(page)
  await expect(page.getByTestId('loading')).toHaveCount(0)
  await expect(page.getByTestId('home')).toBeVisible()
})

test('자료를 못 받으면 — 쉬운 말 · 다시 시도 · 기술 정보(어느 파일 · 상태)', async ({ page }) => {
  await page.route('**/data/latest.json', (r) => r.fulfill({ status: 404, body: '' }))
  await page.goto('/')
  const st = page.getByTestId('state-data')
  await expect(st.getByRole('heading', { name: '자료를 받지 못했어요' })).toBeVisible()
  await expect(page.getByTestId('state-detail')).toContainText('/data/latest.json — 404')
  await expect(st.getByRole('link', { name: '안내 · 자료 출처 · 문의' })).toHaveAttribute('href', '/about.html')
  // 다시 시도 — 고쳐졌으면 앱이 열린다
  await page.unroute('**/data/latest.json')
  await page.getByTestId('state-retry').click()
  await mapReady(page)
  await expect(page.getByTestId('state-data')).toHaveCount(0)
})

test('WebGL2를 못 여는 기기 — 빈 화면 대신 지도를 그릴 수 없다는 안내와 다시 시도', async ({ page }) => {
  await page.addInitScript(() => {
    const p = HTMLCanvasElement.prototype as unknown as { getContext: (this: HTMLCanvasElement, t: string, o?: unknown) => unknown }
    const g = p.getContext
    p.getContext = function (t, o) {
      return t === 'webgl2' || t === 'webgl' ? null : g.call(this, t, o)
    }
  })
  await page.goto('/')
  const st = page.getByTestId('state-nogl')
  await expect(st.getByRole('heading', { name: '이 기기에서는 지도를 그릴 수 없어요' })).toBeVisible()
  await expect(st).toContainText('브라우저 설정에서 하드웨어 가속을 켜거나')
  await expect(page.getByTestId('state-retry')).toBeVisible()
})

test('지도 코드를 못 받으면 — 지도 자리에서 받아 지도를 그리지 못했다는 안내와 기술 정보', async ({ page }) => {
  await page.route('**/assets/MapView-*.js', (r) => r.fulfill({ status: 404, body: '' }))
  await page.goto('/')
  await expect(page.getByTestId('state-map').getByRole('heading', { name: '지도를 그리지 못했어요' })).toBeVisible()
  await expect(page.getByTestId('state-detail')).toContainText('MapView')
})
