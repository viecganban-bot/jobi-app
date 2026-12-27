// 격리 스택 검증 스크립트(scripts/ops/intake-*-e2e.mjs)가 같이 쓰는 준비: 준비와 함께 다시 실행 · 로컬 주소 확인 · 결과 기록 · psql · 끝 요약.
// 운영 DB·운영 열쇠·운영 주소를 쓰지 않는다 — 로컬 주소가 아니면 시작 전에 중단한다.
import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// TypeScript 부품을 불러오므로 준비(글자 벗기기·확장자 없는 불러오기) 없이 실행됐으면 같은 파일을 준비와 함께 다시 실행한다.
export const PRELOAD = ['--experimental-strip-types', '--import', './scripts/ts-extensionless-register.mjs']
export function ensurePreload(metaUrl) {
  if (process.execArgv.some((a) => a.includes('ts-extensionless-register'))) return
  const again = spawnSync(process.execPath, [...PRELOAD, fileURLToPath(metaUrl)], { stdio: 'inherit' })
  process.exit(again.status ?? 1)
}

export const API = process.env.LOCAL_API_URL, ANON = process.env.LOCAL_ANON_KEY, SERVICE = process.env.LOCAL_SERVICE_KEY, DB = process.env.LOCAL_DB_URL, BASE = process.env.BASE_URL
export const local = (u) => { try { return ['127.0.0.1', 'localhost'].includes(new URL(u).hostname) } catch { return false } }
export function requireLocalStack() {
  if (![API, DB, BASE].every(local) || !ANON || !SERVICE) { console.error('로컬 격리 스택 주소·열쇠(LOCAL_API_URL·LOCAL_DB_URL·LOCAL_ANON_KEY·LOCAL_SERVICE_KEY)와 로컬 BASE_URL이 필요 — 로컬이 아니면 중단'); process.exit(2) }
}

export const results = []
export const rec = (id, label, pass, note = '') => { results.push({ id, label, pass, note }); console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${label}${note ? ' — ' + note : ''}`) }
export const sql = (q) => { const r = spawnSync('psql', [DB, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(`psql 실패: ${(r.stderr.match(/ERROR:.*/) || [r.stderr.slice(0, 200)])[0]}`); return r.stdout.trim() }

/** 끝: 실행 요약에 결과를 적고 실패가 있으면 종료 코드 1 */
export function finish(title) {
  const failed = results.filter((r) => !r.pass)
  const summary = [`## ${title}`, '', `통과 ${results.length - failed.length} / 실패 ${failed.length}`, '',
    ...results.map((r) => `- ${r.pass ? '✅' : '❌'} ${r.id} ${r.label}${r.note ? ` — ${r.note}` : ''}`)].join('\n')
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n')
  console.log(`\n통과 ${results.length - failed.length} / 실패 ${failed.length}`)
  process.exit(failed.length ? 1 : 0)
}
