// 통합 가지 구조(대표 2026-12-13) 시험 — 실제 워크플로 YAML을 읽는다(PyYAML, post-merge-chain 시험과 같은 도구).
// ① 통합 가지(group/*)에서 운영 열쇠·운영 DB·운영 배포·실제 크롤링에 닿는 길이 없다: 운영 열쇠는 환경(environment) 잡에서만 읽히고, 통합 가지 push로 도는 워크플로는 열쇠·환경이 없다.
// ② 병합 봇: base가 통합 가지인 PR은 대표 승인 판정 없이 병합하고 운영 후속(작업 그룹 완료·migration·운영 배포)을 부르지 않으며 격리 검증만 부른다.
// ③ 최종 PR(통합 가지 → master)은 격리 검증(isolated-stack) 성공 전에는 기존 승인 판정(승인 요청)으로 넘어가지 않고, 일반 PR(master 직행)은 이 조건과 무관하다.
// 사용: node scripts/ci/group-branch.test.mjs
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = resolve(new URL('../..', import.meta.url).pathname)
const DIR = join(ROOT, '.github/workflows')
const names = readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f)).sort()
const docs = JSON.parse(execFileSync('python3', ['-c', 'import sys,json,yaml;print(json.dumps([yaml.safe_load(open(f,encoding="utf-8")) for f in sys.argv[1:]]))', ...names.map((n) => join(DIR, n))], { encoding: 'utf8', maxBuffer: 64 << 20 }))
const wf = Object.fromEntries(names.map((n, i) => { const w = docs[i]; w.on = w.on ?? w.true; return [n, w] }))
const text = (n) => readFileSync(join(DIR, n), 'utf8')

// ── ① 운영 열쇠는 환경 잡에서만 ──
// 환경 없이 읽어도 되는 열쇠 = 운영 DB·배포·수집에 닿지 않는 AI 호출 열쇠와 실행마다 새로 나오는 GITHUB_TOKEN뿐(이 목록을 늘리면 통합 가지 조건이 약해진다 — 대표 승인 대상).
const NO_ENV_OK = new Set(['GITHUB_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'])
const secretsIn = (v) => [...JSON.stringify(v ?? '').matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1])
const leaks = []
for (const [n, w] of Object.entries(wf)) {
  const top = secretsIn(w.env)
  for (const [jn, job] of Object.entries(w.jobs ?? {})) {
    if (job.environment) continue
    if (/secrets:\s*inherit/.test(JSON.stringify(job.secrets ?? ''))) leaks.push(`${n}:${jn}(secrets: inherit)`)
    for (const s of [...top, ...secretsIn(job)]) if (!NO_ENV_OK.has(s)) leaks.push(`${n}:${jn}:${s}`)
  }
}
assert.deepEqual(leaks, [], `환경(environment) 없는 잡이 운영 열쇠를 읽는다 — 통합 가지에서도 읽힐 수 있다: ${leaks.join(', ')}`)

// 통합 가지 push로 도는 워크플로: 가지 조건이 group을 받는 것(branches에 group/** · 또는 branches 조건 자체가 없는 push)은 열쇠·환경이 없어야 한다.
const globRe = (g) => new RegExp('^' + String(g).replace(/[.+^$(){}|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0001').replace(/\*/g, '[^/]*').replace(/\u0001/g, '.*') + '$')
const pushHitsGroup = (w) => {
  const p = w.on && typeof w.on === 'object' && !Array.isArray(w.on) ? w.on.push : (Array.isArray(w.on) ? w.on.includes('push') : w.on === 'push') ? {} : undefined
  if (p === undefined) return false
  if (p === null || (!p.branches && !p['branches-ignore'] && !p.tags)) return true
  if (p.branches) return p.branches.some((b) => !String(b).startsWith('!') && globRe(b).test('group/1'))
  if (p['branches-ignore']) return !p['branches-ignore'].some((b) => globRe(b).test('group/1'))
  return false
}
const onGroup = Object.entries(wf).filter(([, w]) => pushHitsGroup(w)).map(([n]) => n)
assert.ok(onGroup.includes('isolated-stack-e2e.yml'), '격리 검증이 통합 가지 push에서 돌아야 한다')
for (const n of onGroup) {
  const w = wf[n]
  for (const [jn, job] of Object.entries(w.jobs ?? {})) {
    assert.ok(!job.environment, `${n}:${jn} — 통합 가지 push로 도는 잡이 운영 열쇠 환경을 쓴다`)
    assert.deepEqual([...secretsIn(w.env), ...secretsIn(job)].filter((s) => !NO_ENV_OK.has(s)), [], `${n}:${jn} — 통합 가지 push로 도는 잡이 운영 열쇠를 읽는다`)
  }
}
for (const n of ['migrations-apply.yml', 'vercel-deploy.yml', 'ops-run-sql.yml']) assert.ok(!onGroup.includes(n), `${n} 이 통합 가지 push에서 돌면 안 된다(운영 DB·운영 배포)`)

// ── ②③ 병합 봇의 통합 가지 블록을 실제 쉘로 실행(가짜 gh) ──
const bot = text('bot-pr-automerge.yml')
assert.match(bot, /select\(\(\.baseRefName=="master" or \(\.baseRefName\|startswith\("group\/"\)\)\) and \(\.isDraft\|not\)\)/, '봇 대상 = master 또는 통합 가지로 가는 PR')
const start = bot.indexOf('            base=$(gh api "repos/$REPO/pulls/$num" --jq .base.ref)')
const gateAt = bot.indexOf('node scripts/decision-approval-gate.mjs')
const end = bot.indexOf('            node scripts/approved-migrations.mjs files.json')
assert.ok(start > 0 && end > start && gateAt > end, '통합 가지 블록은 승인 판정기 호출보다 앞에 있어야 한다')
assert.equal(bot.split('node scripts/decision-approval-gate.mjs').length - 1, 2, 'master로 가는 PR의 승인 판정(판정 + 병합 직전 재확인) 두 번은 그대로')
const block = bot.slice(start, end).split('\n').map((l) => l.replace(/^ {12}/, '')).join('\n')
const mergeSh = readFileSync(join(ROOT, 'scripts/ci/group-merge.sh'), 'utf8')
for (const bad of ['work-group.mjs', 'migrations-apply.yml', 'vercel-deploy.yml', 'ops-run-sql.yml', 'decision-approval-gate', '--ref master']) assert.ok(!block.includes(bad) && !mergeSh.includes(bad), `통합 가지 병합이 ${bad} 를 부르면 안 된다`)

const tmp = mkdtempSync(join(tmpdir(), 'group-branch-'))
writeFileSync(join(tmp, 'gh'), `#!/usr/bin/env bash
echo "gh $*" >> "$LOG"
case "$*" in
  *"/merge"*) [ "\${MERGE_FAIL:-}" = 1 ] && { echo "405 not allowed"; exit 1; }; echo '{"sha":"m"}' ;;
  *"@tsv"*) printf '%s\\t%s\\t%s\\t%s\\n' "\${HEAD_NOW:-$SHA}" "\${DRAFT:-false}" "\${BASE_NOW:-$BASE}" "제목" ;;
  *".base.ref"*) echo "$BASE" ;;
  *) : ;;
esac
`)
chmodSync(join(tmp, 'gh'), 0o755)
symlinkSync(join(ROOT, 'scripts'), join(tmp, 'scripts'))
const run = (env) => {
  const log = join(tmp, `log-${Math.random().toString(36).slice(2)}`); writeFileSync(log, '')
  const script = `set -uo pipefail\nfor _ in 1; do\n${block}\necho REACHED_GATE\ndone\n`
  const r = spawnSync('bash', ['-c', script], { encoding: 'utf8', cwd: tmp, env: { PATH: `${tmp}:${process.env.PATH}`, LOG: log, REPO: 'o/r', num: '9', sha: 's1', SHA: 's1', GITHUB_STEP_SUMMARY: join(tmp, 'summary'), ...env, BASE: env.base } })
  const only = (c) => c.split('\n').filter((l) => l && !l.includes('.base.ref')).join('\n')
  return { out: r.stdout + r.stderr, calls: only(readFileSync(log, 'utf8')), status: r.status }
}
const ok = JSON.stringify([{ name: 'isolated-stack', status: 'completed', conclusion: 'success' }])
// ② 통합 가지로 가는 PR: 병합하고 격리 검증만 부른다 — 승인 판정으로 넘어가지 않는다
let r = run({ base: 'group/1503', branch: 'claude/x', checks: '[]' })
assert.match(r.calls, /-X PUT repos\/o\/r\/pulls\/9\/merge .*sha=s1/, r.out)
assert.match(r.calls, /workflow run isolated-stack-e2e\.yml --repo o\/r --ref group\/1503/)
assert.ok(!r.out.includes('REACHED_GATE') && !/--ref master/.test(r.calls), '통합 가지 병합은 승인 판정·운영 후속으로 넘어가지 않는다')
// head가 바뀌었거나 Draft면 병합하지 않는다
r = run({ base: 'group/1503', branch: 'claude/x', checks: '[]', HEAD_NOW: 'other' }); assert.ok(!/\/merge/.test(r.calls) && !r.out.includes('REACHED_GATE'))
r = run({ base: 'group/1503', branch: 'claude/x', checks: '[]', DRAFT: 'true' }); assert.ok(!/\/merge/.test(r.calls))
// 그 사이 기준 가지가 바뀌었으면(예: master로) 병합하지 않는다
r = run({ base: 'group/1503', branch: 'claude/x', checks: '[]', BASE_NOW: 'master' }); assert.ok(!/\/merge/.test(r.calls) && !r.out.includes('REACHED_GATE'))
// 병합 거절이면 격리 검증을 부르지 않는다
r = run({ base: 'group/1503', branch: 'claude/x', checks: '[]', MERGE_FAIL: '1' }); assert.ok(!/workflow run/.test(r.calls) && !r.out.includes('REACHED_GATE'))
// ③ 최종 PR(통합 가지 → master): 격리 검증 성공 전에는 승인 판정으로 넘어가지 않고 병합도 하지 않는다
for (const checks of ['[]', JSON.stringify([{ name: 'isolated-stack', status: 'in_progress', conclusion: null }]), JSON.stringify([{ name: 'isolated-stack', status: 'completed', conclusion: 'failure' }])]) {
  r = run({ base: 'master', branch: 'group/1503', checks }); assert.ok(!r.out.includes('REACHED_GATE') && r.calls === '', `격리 검증 ${checks} 인데 승인 판정으로 넘어감`)
}
r = run({ base: 'master', branch: 'group/1503', checks: ok }); assert.ok(r.out.includes('REACHED_GATE') && r.calls === '', '격리 검증 성공 뒤에는 기존 승인 판정으로 넘어간다(이 블록은 병합하지 않는다)')
// 일반 PR(master 직행)은 이 블록과 무관 — 기존 경로 그대로
r = run({ base: 'master', branch: 'claude/x', checks: '[]' }); assert.ok(r.out.includes('REACHED_GATE') && r.calls === '')
// group 으로 시작하지 않는 비슷한 이름은 통합 가지가 아니다
r = run({ base: 'mygroup/1', branch: 'claude/x', checks: '[]' }); assert.ok(r.out.includes('REACHED_GATE') && r.calls === '')

console.log(`group-branch 시험 통과: 워크플로 ${names.length}개 · 통합 가지 push로 도는 워크플로 ${onGroup.join(', ')}`)
