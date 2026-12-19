import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { expect, test, type Page } from '@playwright/test'

// 접근성 (2026-12-18) — 접근성 재 보기(인수인계/접근성_점검_1218)에서 찾은 것을 고친 뒤 다시 생기지 않게 둔다.
// ① 화면마다 axe-core로 WCAG 2.0~2.2 A · AA 규칙을 돌려, 걸린 규칙이 하나라도 있으면 떨어진다
// ② 키보드 — 건너뛰기 단추 · 찾기에서 고르면 자리 카드 제목으로 · 업종 고르기 창(뒤쪽 inert, 닫으면 연 단추로) · 지도 단추 초점 겹테
// 기계가 판단하지 못하는 것(지도 위 글자 · 칸 색의 대비, 화면 낭독기로 들어 보기)은 사람이 본다

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

const ROOT = new URL('../public/data/', import.meta.url)
const { ver } = JSON.parse(readFileSync(new URL('latest.json', ROOT), 'utf8')) as { ver: string }
const cells = JSON.parse(readFileSync(new URL(`${ver}/cells.json`, ROOT), 'utf8')) as { h3: string[]; n300: number[] }
// 가게가 가장 많은 칸 둘 — 어느 판에서도 카페를 칠하는 자리
const [c1, c2] = cells.n300.map((n, i) => [n, i]).sort((x, y) => y[0] - x[0]).slice(0, 2).map(([, i]) => cells.h3[i])

// 배경지도(브이월드)는 해외 CI에서 열리지 않는다 — 기다리지 않게 미리 끊는다 (smoke.spec.ts와 같다)
test.beforeEach(async ({ page }) => {
  await page.route('https://api.vworld.kr/**', (r) => r.abort())
})

async function mapReady(page: Page) {
  await page.waitForFunction(() => window.__jeomji?.map?.loaded() && !!window.__jeomji.map.getSource('cells'), null, { timeout: 45_000 })
}

/** axe-core로 돌려 걸린 규칙을 한 줄씩 — 규칙 · 무게 · 도움말 · 걸린 곳 셋까지 */
async function axeViolations(page: Page): Promise<string[]> {
  await page.addScriptTag({ content: AXE })
  return page.evaluate(async (tags) => {
    type Hit = { id: string; impact: string; help: string; nodes: { target: string[] }[] }
    const axe = (window as unknown as { axe: { run: (c: Document, o: object) => Promise<{ violations: Hit[] }> } }).axe
    const r = await axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] })
    return r.violations.map((v) => `${v.id} (${v.impact}) ${v.help} — ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)
  }, TAGS)
}

// 화면 — 이름 · 주소 · 다 떴다고 볼 표시. 앱 화면은 지도까지 기다린다
const SCREENS: [string, string, (p: Page) => Promise<void>][] = [
  ['처음 화면', '/', async (p) => { await mapReady(p); await expect(p.getByTestId('home')).toBeVisible() }],
  ['동네 보기 (카페)', '/?kind=I21201', async (p) => { await mapReady(p); await expect(p.getByTestId('kind-btn')).toContainText('카페') }],
  ['이 화면 칸 목록', '/?kind=I21201&list=1', async (p) => { await mapReady(p); await expect(p.getByTestId('list-rows')).toBeVisible() }],
  ['자리 카드', `/?kind=I21201&cell=${c1}`, async (p) => { await mapReady(p); await expect(p.locator('[data-focus="card"]')).toBeVisible() }],
  ['손익 점검', `/?kind=I21201&cell=${c1}&chk=1`, async (p) => { await mapReady(p); await expect(p.getByTestId('check')).toBeVisible() }],
  ['후보 찾기', '/?kind=I21201&mode=find', async (p) => { await mapReady(p); await expect(p.getByTestId('cand-list')).toBeVisible({ timeout: 60_000 }) }],
  ['비교함', `/?kind=I21201&mode=box&box=${c1}_${c2}`, async (p) => { await mapReady(p); await expect(p.getByTestId('box-table')).toBeVisible() }],
  ['업종 견주기', '/?kind=I21201&cmp=I21201_I21006', async (p) => { await mapReady(p); await expect(p.getByTestId('cmp-table')).toBeAttached() }],
  ['업종 고르기 창', '/?kind=I21201&pick=one', async (p) => { await mapReady(p); await expect(p.getByTestId('kind-picker')).toBeVisible() }],
  ['무인매장 6종', '/?unm=1', async (p) => { await mapReady(p); await expect(p.getByTestId('un-cards')).toBeVisible() }],
  ['안내 쪽', '/about.html', async (p) => { await expect(p.locator('h1')).toBeVisible() }],
  ['동네 요약 — 목차', '/동네/', async (p) => { await expect(p.locator('h1')).toBeVisible() }],
  ['동네 요약 — 동', '/동네/마포구/망원동/', async (p) => { await expect(p.locator('svg[role="group"]')).toBeVisible() }],
  ['동네 요약 — 동 × 업종', '/동네/마포구/망원동/카페/', async (p) => { await expect(p.locator('svg[role="group"]')).toBeVisible() }],
]

for (const [name, url, ready] of SCREENS) {
  test(`접근성 검사 (axe · WCAG A · AA) — ${name}`, async ({ page }) => {
    await page.goto(url)
    await ready(page)
    expect(await axeViolations(page)).toEqual([])
  })
}

test('키보드 — 건너뛰기 단추 · 찾기에서 고르면 자리 카드 제목으로 · 업종 고르기 창은 뒤를 막고 닫으면 연 단추로 · 지도 단추 초점 겹테', async ({ page }) => {
  await page.goto('/?kind=I21201')
  await mapReady(page)

  // ① 첫 Tab에 건너뛰기 단추가 화면에 나타나고, 누르면 찾기 칸
  await page.keyboard.press('Tab')
  const skip = page.getByTestId('skip')
  await expect(skip).toBeFocused()
  expect((await skip.boundingBox())!.y).toBeGreaterThanOrEqual(0)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('home-search')).toBeFocused()

  // ② 찾기에서 고르면(Enter) 초점이 자리 카드 제목으로 — 쪽 맨 앞으로 사라지지 않는다
  await page.keyboard.type('망원')
  await expect(page.getByTestId('search-hits').locator('.hit', { hasText: '망원' }).first()).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-focus="card"]')).toBeFocused()

  // ③ 업종 고르기 창 — 열리면 뒤쪽이 inert, Esc로 닫으면 연 단추(업종 칩)로 초점이 돌아온다
  const kindBtn = page.getByTestId('kind-btn')
  await kindBtn.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('kind-picker')).toBeVisible()
  await expect(page.locator('.stage-bg')).toHaveAttribute('inert', '')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('kind-picker')).toHaveCount(0)
  await expect(kindBtn).toBeFocused()
  await expect(page.locator('.stage-bg')).not.toHaveAttribute('inert')
  // 찾기 칸에서 Enter로 고르면 닫히고 초점은 업종 칩 — 같은 Enter가 업종 칩을 눌러 창이 다시 열리지 않는다
  await page.keyboard.press('Enter')
  await page.getByRole('searchbox', { name: '업종 이름', exact: true }).fill('편의점')
  await page.keyboard.press('Enter')
  await expect(kindBtn).toContainText('편의점')
  await page.waitForTimeout(400)
  await expect(page.getByTestId('kind-picker')).toHaveCount(0)
  await expect(kindBtn).toBeFocused()

  // ④ 쌓인 지도 단추(확대 · 축소)에도 키보드 초점 겹테가 그려진다
  const zoomIn = page.getByRole('button', { name: '지도 확대' })
  await zoomIn.focus()
  expect(await zoomIn.evaluate((e) => getComputedStyle(e).boxShadow)).not.toBe('none')

  // ⑤ 지도 라이브러리가 다는 말도 한국어
  await expect(page.locator('canvas.maplibregl-canvas')).toHaveAttribute('aria-label', /^지도 — /)
})
