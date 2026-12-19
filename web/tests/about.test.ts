/// <reference types="node" />
// 안내 · 출처 쪽(public/about.html) — 공개용 (2026-11-21). 손으로 쓴 글이라 manifest의 출처와 어긋나지 않는지 맞춰 본다
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const ROOT = new URL('../public/', import.meta.url)
const html = readFileSync(new URL('about.html', ROOT), 'utf8')
const idx = readFileSync(new URL('../index.html', ROOT), 'utf8')
const { ver } = JSON.parse(readFileSync(new URL('data/latest.json', ROOT), 'utf8')) as { ver: string }
const manifest = JSON.parse(readFileSync(new URL(`data/${ver}/manifest.json`, ROOT), 'utf8')) as { sources: { name: string; via?: string }[] }

// 출처 이름을 덮는 토큰 — 새 출처가 생기면 여기와 about.html을 함께 고친다
const TOKENS = ['소상공인시장진흥공단', '서울시 상권분석서비스', '수도권 생활이동', 'SGIS', '한국부동산원', '무인점포 현황', '공정거래위원회', '금융위원회', 'OpenStreetMap', 'H3', '브이월드']

describe('안내 · 출처 쪽', () => {
  it('manifest의 모든 출처가 글에 있다 (토큰으로)', () => {
    for (const t of TOKENS) expect(html, t).toContain(t)
    for (const s of manifest.sources) expect(TOKENS.some((t) => s.name.includes(t) || (s.via ?? '').includes(t)), `덮는 토큰 없음: ${s.name}`).toBe(true)
  })

  it('문의 메일 · ODbL 알림 · 주의 문장 · 돌아가기', () => {
    expect(html).toContain('mailto:beeminor60@gmail.com')
    expect(html).toContain('© OpenStreetMap contributors')
    expect(html).toContain('opendatacommons.org/licenses/odbl')
    // 이동 그래프(OSM에서 만든 데이터베이스)는 같은 조건으로 내놓는다 — 파일과 안내 글 링크(판 폴더 주소는 쪽의 스크립트가 채운다)
    expect(html).toContain('id="graph"')
    expect(html).toContain('/graph/mv.json')
    expect(html).toContain('/graph/ODbL.txt')
    expect(html).toContain('계약이나 투자 판단의 근거로 쓰지 마세요')
    expect(html).toContain('<a class="back" href="/">')
    expect(html).toContain('<a href="/동네/">동네 요약</a>') // 동네 · 업종별 요약 쪽(pages/)으로 가는 길
    expect(html).not.toContain('noindex')
  })

  // 2026-12-19 — 안내 쪽에만 링크 미리보기 태그가 하나도 없었다(카카오톡에 보내면 맨 제목만 나옴)
  it('링크 미리보기(og) — 처음 쪽 · 안내 쪽 모두 제목 · 설명 · 그림(크기까지) · og:url = 정식 주소', () => {
    for (const [name, doc] of [['index.html', idx], ['about.html', html]] as const) {
      const canon = /<link rel="canonical" href="([^"]+)"/.exec(doc)?.[1]
      expect(canon, name).toBeTruthy()
      expect(doc, name).toContain(`<meta property="og:url" content="${canon}" />`) // 카카오는 og:url 주소를 다시 읽는다
      for (const p of ['og:title', 'og:description', 'og:type', 'og:site_name']) expect(doc, `${name} ${p}`).toMatch(new RegExp(`<meta property="${p}" content="[^"]+"`))
      expect(doc, name).toContain('<meta property="og:image" content="https://isohex.leehyeonjun.com/og.png" />')
      expect(doc, name).toContain('<meta property="og:image:width" content="1200" />')
      expect(doc, name).toContain('<meta property="og:image:height" content="630" />')
      expect(doc, name).toContain('<meta name="twitter:card" content="summary_large_image" />')
    }
    // 그림 파일이 정말 1200×630 — PNG 머리(IHDR)의 너비 · 높이
    const png = readFileSync(new URL('og.png', ROOT))
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630])
  })

  it('index.html — 검색 허용(noindex 없음) · 설명 · canonical · 안내 링크', () => {
    expect(idx).not.toContain('noindex')
    expect(idx).toMatch(/<meta name="description" content=".{60,}"/)
    expect(idx).toContain('<link rel="canonical" href="https://isohex.leehyeonjun.com/" />')
    expect(idx).toContain('/about.html')
    expect(idx).toContain('application/ld+json')
  })

  it('robots.txt · sitemap.xml — 자료 폴더는 막고 두 쪽을 싣는다', () => {
    const robots = readFileSync(new URL('robots.txt', ROOT), 'utf8')
    expect(robots).toContain('Allow: /')
    expect(robots).toContain('Disallow: /data/')
    expect(robots).toContain('Sitemap: https://isohex.leehyeonjun.com/sitemap.xml')
    const sm = readFileSync(new URL('sitemap.xml', ROOT), 'utf8')
    expect(sm).toContain('<loc>https://isohex.leehyeonjun.com/</loc>')
    // 안내 쪽의 정식 주소는 /about — 실제 사이트가 /about.html을 /about으로 넘긴다(12-18). 넘겨지는 주소를 sitemap · canonical에 두지 않는다
    expect(sm).toContain('<loc>https://isohex.leehyeonjun.com/about</loc>')
    expect(sm).not.toContain('about.html')
    expect(html).toContain('<link rel="canonical" href="https://isohex.leehyeonjun.com/about" />')
  })
})
