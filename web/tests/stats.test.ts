/// <reference types="node" />
// 방문 통계 — 실제 사이트에서만, 페이지를 열 때 한 번, 손익 점검 숫자가 든 주소로 열면 싣지 않는다
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadStats, statsSrc } from '../src/stats'

const SITE = 'isohex.leehyeonjun.com'

describe('방문 통계 비컨', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('실제 사이트에서만, 열 때 한 번(spa=false)', () => {
    const src = statsSrc('isohex.leehyeonjun.com', '')
    expect(src).toMatch(/^https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js\?token=[0-9a-f]{32}&spa=false$/)
    expect(statsSrc('isohex.leehyeonjun.com', '?kind=I21201&cell=8930e1d80abffff')).toBe(src)
    for (const host of ['localhost', '127.0.0.1', 'jeomji.example.workers.dev']) expect(statsSrc(host, '')).toBeNull()
  })

  it('손익 점검에 넣은 숫자가 주소에 있으면 싣지 않는다', () => {
    for (const q of ['?chk=1&in=33_200', '?inx=_300', '?kind=I21201&in=', '?in=40&inx=500_1'])
      expect(statsSrc('isohex.leehyeonjun.com', q)).toBeNull()
  })

  // 2026-12-28 — 비컨을 type="module"로 실어 왔는데, 비컨은 자기 설정(주소 뒤 token · spa)을 document.currentScript에서 읽고 module에서는 그 값이 null이다.
  // 토큰을 못 찾아 아무것도 보내지 않았고, Cloudflare가 자동으로 넣던 스크립트를 끄자 방문이 하나도 세지지 않았다. 실제로 읽히는지는 e2e/stats.spec.ts가 본다
  it('비컨은 module이 아닌 보통 스크립트로 싣는다 — 앱 · 안내 쪽', () => {
    const src = statsSrc(SITE, '')!
    const made: Record<string, unknown>[] = []
    const put: unknown[] = []
    vi.stubGlobal('location', { hostname: SITE, search: '?kind=I21201' })
    vi.stubGlobal('document', {
      createElement: (tag: string) => { const el = { tag }; made.push(el); return el },
      head: { append: (el: unknown) => put.push(el) },
    })
    loadStats()
    expect(made).toEqual([{ tag: 'script', src }]) // type은 정하지 않는다
    expect(put).toEqual(made)

    // 숫자가 든 주소 · 다른 주소에서는 만들지도 않는다
    for (const [hostname, search] of [[SITE, '?chk=1&in=33_200'], ['localhost', '']]) {
      made.length = 0
      vi.stubGlobal('location', { hostname, search })
      loadStats()
      expect(made, `${hostname}${search}`).toEqual([])
    }

    // 안내 쪽은 손으로 쓴 글이라 같은 줄이 따로 있다 — 같은 주소 · type 없이
    const about = readFileSync(new URL('../public/about.html', import.meta.url), 'utf8')
    const at = about.indexOf("if (location.hostname === 'isohex.leehyeonjun.com')")
    expect(at).toBeGreaterThan(0)
    const block = about.slice(at, about.indexOf('</script>', at))
    expect(block).toContain(`s.src = '${src}'`)
    expect(block).not.toMatch(/\.type\s*=/)
  })
})
