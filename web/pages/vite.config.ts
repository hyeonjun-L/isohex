// 요약 쪽 만들개를 Node에서 돌리려고 묶는다 — 앱의 계산 코드(src/core)를 그대로 다시 쓰기 위해서다 (npm run pages)
import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    ssr: 'pages/build.ts',
    outDir: '.pages-ssr',
    emptyOutDir: true,
    target: 'node22',
    minify: false,
  },
})
