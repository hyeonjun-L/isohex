import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { statsSrc } from '../src/stats'

// 방문 통계(Cloudflare Web Analytics) — 비컨이 '실제 주소에서, 자기 설정을 읽을 수 있게' 실리는지 본다 (2026-12-28).
// 비컨은 자기 설정(주소 뒤 token · spa)을 document.currentScript에서 읽고, 없으면 script[data-cf-beacon]을 찾는다.
// 11-27부터 type="module"로 실어 왔는데 module에서는 currentScript가 null이라, 비컨은 토큰을 못 찾고 아무것도 보내지 않았다 —
// Cloudflare가 자동으로 넣던 스크립트가 대신 세고 있어 한 달 동안 드러나지 않았고, 12-28에 자동 넣기를 끄자 방문이 하나도 세지지 않았다.
// 시험 서버(localhost)에서는 비컨을 싣지 않으므로, 실제 주소로 온 요청을 시험 서버로 돌려서 연다
// (실제 사이트로는 요청이 하나도 나가지 않는다 — 브라우저가 쪽을 열 때 미리 여는 연결만 한 번씩 간다. 12-28 브라우저 통신 기록으로 확인)
const SITE = 'https://isohex.leehyeonjun.com'
const SRC = statsSrc(new URL(SITE).hostname, '')!
const picks = JSON.parse(readFileSync(new URL('../pages/picks.json', import.meta.url), 'utf8')) as { dongs: [string, string, string[]][] }
const [gu, dong, inds] = picks.dongs[0]

// 비컨 자리에 넣는 것 — 설정을 찾는 줄만 실제 비컨(beacon.min.js, 12-28에 읽음)과 같다. 찾은 주소를 적어 두고 아무 데도 보내지 않는다
const STUB = `(() => {
  const f = document.currentScript || document.querySelector('script[data-cf-beacon]')
  ;(window.__beaconSaw = window.__beaconSaw || []).push(f ? f.getAttribute('src') : null)
})()`

test('방문 통계 — 실제 주소에서 열면 비컨이 자기 설정(토큰 · spa=false)을 읽는다: 앱 · 안내 쪽 · 요약 쪽', async ({ page, baseURL }) => {
  await page.route('https://api.vworld.kr/**', (r) => r.abort())
  await page.route(`${SITE}/**`, async (route) => {
    const u = new URL(route.request().url())
    await route.fulfill({ response: await route.fetch({ url: `${baseURL}${u.pathname}${u.search}` }) })
  })
  const asked: string[] = []
  await page.route('https://static.cloudflareinsights.com/**', (route) => {
    asked.push(route.request().url())
    // module로 실려도 받아지게 CORS 머리를 붙인다 — 그래야 '못 받음'이 아니라 '설정을 못 찾음'으로 떨어진다
    return route.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: STUB })
  })
  const saw = () => page.evaluate(() => (window as unknown as { __beaconSaw?: (string | null)[] }).__beaconSaw ?? [])

  for (const path of ['/', '/?kind=I21201', '/about.html', '/동네/', `/동네/${gu}/${dong}/`, `/동네/${gu}/${dong}/${inds[0]}/`]) {
    asked.length = 0
    await page.goto(SITE + path)
    await expect.poll(saw, { message: path }).toEqual([SRC]) // 비컨이 찾은 설정 = 우리가 준 주소(토큰 · spa=false), 한 번만
    expect(asked, path).toEqual([SRC])
  }

  // 손익 점검에 넣은 숫자가 든 주소로 열면 싣지 않는다 (안내 쪽 '문의'의 약속)
  asked.length = 0
  await page.goto(`${SITE}/?chk=1&in=33_200`)
  await expect(page.locator('aside.panel')).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(asked).toEqual([])
  expect(await saw()).toEqual([])
})

test('방문 통계 — 시험 서버(실제 주소가 아닌 곳)에서는 싣지 않는다', async ({ page }) => {
  await page.route('https://api.vworld.kr/**', (r) => r.abort())
  const asked: string[] = []
  await page.route('https://static.cloudflareinsights.com/**', (route) => { asked.push(route.request().url()); return route.abort() })
  for (const path of ['/', '/about.html', `/동네/${gu}/${dong}/`]) {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
  }
  expect(asked).toEqual([])
})
