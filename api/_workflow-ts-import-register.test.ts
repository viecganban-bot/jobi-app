// 워크플로가 `node --experimental-strip-types X.mjs`로 돌리는 스크립트가 (간접으로) 확장자 없는 import를 가진 .ts를 불러오면 그걸 풀어 주는
// `--import ./scripts/ts-extensionless-register.mjs`가 있어야 한다. 없으면 ERR_MODULE_NOT_FOUND로 죽는다
// (2026-11-30 refresh-facebook-existing 'Unified job reprocess queue' — #1043이 salary-fill에 recommendStorage.ts import를 더한 뒤 ocr-check 단계가 계속 실패).
// 같은 순회로 그 스크립트의 문법도 `node --check`로 본다 — 실행 시 SyntaxError로 파이프라인 단계가 통째로 죽는 것을 PR 단계에서 막는다
// (2026-12-01 #1324: ai-classify.mjs에 JS 코드 뒤 SQL 주석 `--`가 들어가 job-ocr-check의 'AI 칸·복리후생 판정'이 20시간 실패).
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, dirname, resolve } from 'node:path'
import assert from 'node:assert/strict'
const root = resolve(import.meta.dirname, '..')
const REL = /(?:import|export)\s[^'"]*?from\s*['"](\.{1,2}\/[^'"]+)['"]|import\s*['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g
function reachesExtensionless(file: string, seen = new Set<string>()): string | null {
  if (seen.has(file)) return null
  seen.add(file)
  let src: string
  try { src = readFileSync(file, 'utf8') } catch { return null }
  for (const m of src.matchAll(REL)) {
    const spec = m[1] || m[2] || m[3]
    if (/\.ts$/.test(file) && !/\.\w+$/.test(spec)) return `${file} (확장자 없는 import '${spec}')`   // 풀어 주는 loader 없이는 못 찾는 import
    const base = resolve(dirname(file), spec)
    const cand = [base, base + '.ts', base + '.mjs', base + '.js'].find((c) => existsSync(c) && /\.\w+$/.test(c) && !readdirSafe(c))
    const hit = cand ? reachesExtensionless(cand, seen) : null
    if (hit) return hit
  }
  return null
}
function readdirSafe(p: string) { try { readdirSync(p); return true } catch { return false } }
const bad: string[] = []
const syntaxBad: string[] = []
let checked = 0
const checkedFiles = new Set<string>()
const wfDir = join(root, '.github', 'workflows')
for (const name of readdirSync(wfDir).filter((f) => /\.ya?ml$/.test(f))) {
  for (const line of readFileSync(join(wfDir, name), 'utf8').split('\n')) {
    const m = line.match(/node\s+--experimental-strip-types\s+((?:--import\s+\S+\s+)*)(\S+\.mjs)/)
    if (!m) continue
    checked++
    if (!checkedFiles.has(m[2])) {
      checkedFiles.add(m[2])
      const r = spawnSync(process.execPath, ['--experimental-strip-types', '--check', join(root, m[2])], { encoding: 'utf8' })
      if (r.status !== 0) syntaxBad.push(`${name}: ${m[2]} — ${String(r.stderr).split('\n').filter((l) => /Error/.test(l))[0] ?? '문법 오류'}`)
    }
    const hit = reachesExtensionless(join(root, m[2]))
    if (hit && !/ts-extensionless-register\.mjs/.test(m[1])) bad.push(`${name}: ${m[2]} -> ${hit.split(root + '/').join('')}`)
  }
}
assert.ok(checked > 0, '검사할 워크플로 node 실행 줄이 없음')
assert.deepEqual(syntaxBad, [], `워크플로가 실행하는 스크립트에 문법 오류가 있음(실행하면 그 단계가 죽음):\n${syntaxBad.join('\n')}`)
assert.deepEqual(bad, [], `.ts 확장자 없는 import를 거치는 스크립트는 --import ./scripts/ts-extensionless-register.mjs 가 필요함:\n${bad.join('\n')}`)
console.log(`workflow-ts-import-register.test.ts: node 실행 ${checked}건·스크립트 ${checkedFiles.size}개 문법 통과`)
