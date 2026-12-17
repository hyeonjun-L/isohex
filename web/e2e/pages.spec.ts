import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

// 요약 쪽(검색에서 들어오는 문, pages/) — 빌드 때 dist/동네/ 아래에 만든 정적 쪽 (2026-12-18).
// 숫자가 자료와 맞는지는 단위 시험(tests/pages.test.ts)이 본다. 여기서는 쪽이 실제로 열리고(한글 주소 · 스타일), 칸에서 앱으로 이어지는지만 본다
const picks = JSON.parse(readFileSync(new URL('../pages/picks.json', import.meta.url), 'utf8')) as { live: boolean; dongs: [string, string, string[]][] }
const [gu, dong, inds] = picks.dongs[0]

// 배경지도(브이월드)는 해외 CI에서 열리지 않는다 — 기다리지 않게 미리 끊는다
test.beforeEach(async ({ page }) => {
  await page.route('https://api.vworld.kr/**', (r) => r.abort())
})

test('요약 쪽 — 동 × 업종: 답 문장 · 숫자 · 칸 지도가 스크립트 없이 보이고, 칸을 누르면 앱에서 그 자리 카드', async ({ page }) => {
  const res = await page.goto(`/동네/${gu}/${dong}/${inds[0]}/`)
  expect(res?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`${dong} ${inds[0]} 상권`)
  await expect(page.locator('.lead')).toContainText(/[\d,]+곳 있어요/)
  expect(await page.locator('.fact').count()).toBeGreaterThanOrEqual(3)
  await expect(page.locator('.box')).toContainText('계약이나 투자 판단의 근거로 쓰지 마세요')
  // 검색에 내기 전에는 noindex, 낸 뒤에는 없다 (pages/picks.json의 live)
  await expect(page.locator('meta[name="robots"][content="noindex"]')).toHaveCount(picks.live ? 0 : 1)
  // 스타일 파일을 받아 칸에 색이 들어갔다 — 못 받으면 검게 칠해진다
  const hexes = page.locator('.map a')
  expect(await hexes.count()).toBeGreaterThan(2)
  const fills = await page.locator('.map .hx').evaluateAll((els) => els.map((el) => getComputedStyle(el).fill))
  expect(fills.some((f) => f.startsWith('rgb(') && f !== 'rgb(0, 0, 0)')).toBe(true)
  // 폰 너비에서도 옆으로 넘치지 않는다
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  // 칸 → 앱: 같은 업종 · 그 칸의 자리 카드
  const href = await hexes.first().getAttribute('href')
  expect(href).toMatch(/^\/\?kind=[A-Z0-9]+&cell=[0-9a-f]{15}$/)
  await hexes.first().click()
  await expect(page).toHaveURL(new RegExp(`\\?kind=[A-Z0-9]+&cell=${href!.split('cell=')[1]}`))
  await expect(page.getByTestId('card-sub')).toContainText(gu, { timeout: 45_000 })
})

test('요약 쪽 — 목차 → 동 → 업종으로 둘러보고, [지도에서 보기]로 앱에', async ({ page }) => {
  await page.goto('/동네/')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('동네 요약')
  await page.getByRole('link', { name: dong, exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`${dong} 상권 한눈에`)
  // 업종 표 — 만든 업종 쪽으로만 링크가 걸린다
  await page.locator('.tbl').getByRole('link', { name: inds[0], exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`${dong} ${inds[0]} 상권`)
  await expect(page.locator('.crumbs')).toContainText(`${gu} › ${dong} › ${inds[0]}`)
  const cta = page.locator('a.cta')
  await expect(cta).toHaveAttribute('href', /^\/\?kind=[A-Z0-9]+&cell=[0-9a-f]{15}$/)
  await cta.click()
  await expect(page.getByTestId('card-sub')).toContainText(gu, { timeout: 45_000 })
})

test('요약 쪽 — 검색에 내는 묶음이면 sitemap에 모든 쪽이 실리고, 앱 처음 화면에서 목차로 간다', async ({ page }) => {
  const sm = await (await page.request.get('/sitemap.xml')).text()
  const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
  const want = 1 + picks.dongs.length + picks.dongs.reduce((t, d) => t + d[2].length, 0)
  const inPages = locs.filter((u) => decodeURI(u).startsWith('https://isohex.leehyeonjun.com/동네/'))
  expect(inPages.length).toBe(picks.live ? want : 0)
  expect(new Set(locs).size).toBe(locs.length)
  if (picks.live) expect(locs).toContain(`https://isohex.leehyeonjun.com/${['동네', gu, dong, inds[0]].map(encodeURIComponent).join('/')}/`)
  test.skip(!picks.live, '아직 조용히 — 앱의 링크는 검색에 낼 때 단다')
  await page.goto('/')
  await expect(page.getByTestId('home')).toBeVisible()
  await expect(page.getByTestId('pages-link')).toHaveAttribute('href', '/동네/')
  await page.getByTestId('pages-link').click()
  await expect(page).toHaveURL(/\/%EB%8F%99%EB%84%A4\/$/)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('동네 요약')
})
