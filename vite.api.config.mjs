// 서버 함수(api/)용 묶음 빌드 — 2026-10-20: Vercel 서버 함수가 src/의 .ts 파일(확장자 없는 import)을 직접 못 읽어
// api/location-hook·admin-auto-location이 시작부터 실패(FUNCTION_INVOCATION_FAILED)하던 문제를 고친다.
// src 코드를 하나의 .js로 묶어 dist/api-lib/에 둔다(npm 패키지는 묶지 않음).
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import { fillStamps, judgeStamp } from './scripts/ocr/fill-scope.mjs'
import { KIND_RULES } from './src/lib/jobDetailFill.ts'
// --mode intake: 크롤링 받는 곳 실행부(api/intake.js, #1503)를 따로 묶는다(dist/api-intake) — 위치 확인 묶음(dist/api-lib)은 그대로다.
// 받는 곳 묶음에는 등록 뒤 보충(scripts/ocr/detail-fill.mjs)과 같은 식의 규칙 지문을 넣는다(#1503 5-4) — 받는 곳이 끝낸 공고를 보충이 다시 판독하지 않게.
// 보충 스크립트나 규칙이 바뀌면 지문이 달라져 그 공고는 보충이 한 번 다시 한다(안전한 쪽).
export default defineConfig(({ mode }) => ({
  publicDir: false,
  ...(mode === 'intake' ? { define: { __INTAKE_FILL_STAMPS__: JSON.stringify(fillStamps(KIND_RULES, readFileSync(new URL('./scripts/ocr/detail-fill.mjs', import.meta.url), 'utf8'))),
    __INTAKE_JUDGE_STAMP__: JSON.stringify(judgeStamp()) } } : {}),
  build: mode === 'intake'
    ? { ssr: 'api/_lib/intake-runtime.mjs', outDir: 'dist/api-intake', emptyOutDir: true, minify: false }
    : { ssr: 'api/_lib/auto-location-runtime.mjs', outDir: 'dist/api-lib', emptyOutDir: true, minify: false },
}))
