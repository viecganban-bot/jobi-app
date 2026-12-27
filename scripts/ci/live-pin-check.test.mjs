// 운영 위치 검사(PR 단계): 운영 공고의 기존 문제는 경고, 이 PR이 새로 만든 문제·조회 실패는 차단(대표 2026-12-26).
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const sh = fileURLToPath(new URL('./live-pin-check.sh', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'live-pin-'))
const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' }).trim()
const issue = (id, reason = 'outside') => ({ jobId: id, reason })
const put = (result) => writeFileSync(join(dir, 'check.mjs'), result === null
  ? 'console.log(JSON.stringify({verified:false,error:"public_jobs_unavailable"}));process.exitCode=1'
  : `console.log(JSON.stringify({issues:${JSON.stringify(result)}}));process.exitCode=${result.length ? 1 : 0}`)
const commit = (result) => { put(result); git('add', '-A'); git('commit', '-qm', 'x', '--allow-empty'); return git('rev-parse', 'HEAD') }
const run = (base, head) => { put(head); const r = spawnSync('bash', [sh, base, 'check.mjs'], { cwd: dir, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '' } }); return { code: r.status, out: r.stdout + r.stderr } }
try {
  git('init', '-q'); mkdirSync(join(dir, 'scripts')); mkdirSync(join(dir, 'node_modules')); writeFileSync(join(dir, 'scripts/ts-extensionless-register.mjs'), '')
  const clean = commit([]), live = commit([issue(8450)]), broken = commit(null)
  assert.equal(run(clean, []).code, 0, '문제 없음은 통과')
  const known = run(live, [issue(8450)])
  assert.ok(known.code === 0 && known.out.includes('::warning::') && known.out.includes('8450'), '기준 코드에서도 같은 운영 문제는 경고로 알리고 통과')
  assert.equal(run(clean, [issue(8450)]).code, 1, '이 PR이 새로 만든 문제는 차단')
  assert.equal(run(live, [issue(8450), issue(9000)]).code, 1, '기존 문제에 새 문제가 섞이면 차단')
  assert.equal(run(live, [issue(8450, 'missing_canonical_pin')]).code, 1, '같은 공고라도 사유가 다르면 차단')
  assert.equal(run(live, null).code, 1, '조회 실패는 차단')
  assert.equal(run(broken, [issue(8450)]).code, 1, '기준 코드로 확인하지 못하면 차단')
  assert.equal(run('', [issue(8450)]).code, 1, '기준 커밋을 모르면 차단')
  assert.equal(git('worktree', 'list').split('\n').length, 1, '기준 사본을 치움')
} finally { rmSync(dir, { recursive: true, force: true }) }
console.log('live-pin-check: 통과')
