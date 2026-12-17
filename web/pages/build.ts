/// <reference types="node" />
// 요약 쪽 만들기 — `npm run pages` (vite build 뒤에 돈다): dist/ 안에 쪽 · 스타일을 쓰고, 검색에 내는 묶음이면 sitemap.xml에 주소를 더한다.
//   node .pages-ssr/build.js [나올 폴더 = dist] [--origin=https://… 미리보기 파일용] [--nolinks]
import fs from 'node:fs'
import path from 'node:path'
import { statsSrc } from '../src/stats'
import { loadAll } from './data'
import { type Picks, CANON, buildSite } from './site'

const args = process.argv.slice(2)
const out = args.find((x) => !x.startsWith('--')) ?? 'dist'
const origin = args.find((x) => x.startsWith('--origin='))?.slice(9) ?? ''
const links = !args.includes('--nolinks')
/** Cloudflare Workers 정적 파일 한도(무료 요금제 판 하나 20,000개)보다 넉넉히 아래에서 멈춘다 */
const MAX_FILES = 18_000

const a = loadAll(path.resolve('public/data'))
const picks = JSON.parse(fs.readFileSync(path.resolve('pages/picks.json'), 'utf8')) as Picks
const t0 = Date.now()
const site = buildSite(a, picks, { origin, links, beacon: statsSrc(new URL(CANON).hostname, '') })

const write = (rel: string, text: string) => {
  const f = path.join(out, rel)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, text)
}
write(site.css.path, site.css.text)
let bytes = 0
for (const [p, html] of site.pages) {
  write(path.join(p.normalize('NFC'), 'index.html'), html) // 주소는 NFC — 자모를 풀어 쓴 이름(NFD)으로 쓰면 404가 난다
  bytes += Buffer.byteLength(html)
}

// sitemap — 검색에 내는 묶음일 때만 주소를 더한다(조용히 낼 때는 그대로 둔다)
const sm = path.join(out, 'sitemap.xml')
if (site.urls.length) {
  const cur = fs.existsSync(sm) ? fs.readFileSync(sm, 'utf8') : '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n'
  if (!cur.includes('</urlset>')) throw new Error('요약 쪽: sitemap.xml에 </urlset>이 없음')
  const add = site.urls.filter((u) => !cur.includes(`<loc>${u}</loc>`)).map((u) => `  <url><loc>${u}</loc></url>\n`).join('')
  fs.writeFileSync(sm, cur.replace('</urlset>', `${add}</urlset>`))
}

const count = (dir: string): number => fs.readdirSync(dir, { withFileTypes: true }).reduce((t, e) => t + (e.isDirectory() ? count(path.join(dir, e.name)) : 1), 0)
const files = count(out)
if (files > MAX_FILES) throw new Error(`요약 쪽: ${out}/ 파일이 ${files}개 — 한도(${MAX_FILES})를 넘음`)
console.log(`요약 쪽 ${site.pages.size}개 (${Math.round(bytes / 1024)}KB · ${picks.live ? '검색에 냄 — sitemap에 더함' : '조용히 — noindex · sitemap 그대로'}) · 판 ${a.ver} · ${out}/ 파일 ${files}개 · ${Date.now() - t0}ms`)
