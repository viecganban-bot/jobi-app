// ops-run-sql push 실행(병합 즉시 자동 실행)의 실행 직전 승인 대조 — Lee 2026-12-10 승인 구조 개선.
// 판정은 decision-approval-gate.mjs(approval-gate와 같은 판정기) 한 곳: 고치기 파일이 있으면 이 커밋을 만든 병합 PR의 head 커밋에
// 대표 Approve가 있고, 실행할 파일 내용이 그 승인 커밋 내용과 같아야 한다. 읽기 전용 파일만 있으면 승인 조회 없이 통과.
// 사용: node scripts/ci/ops-sql-approval.mjs <파일 경로...>  (환경: GITHUB_REPOSITORY·RUN_SHA(병합 커밋, 없으면 GITHUB_SHA)·GH_TOKEN, 신뢰 master 사본에서 실행 — 실행 내용은 master 사본 파일)
import { readFileSync, appendFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { sqlScope } from '../ops/run-sql-plan.mjs'
import { opsSqlApproval, OWNER } from '../decision-approval-gate.mjs'

const files = process.argv.slice(2)
const repo = process.env.GITHUB_REPOSITORY, sha = process.env.RUN_SHA || process.env.GITHUB_SHA
const summary = (t) => { console.log(t); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, t + '\n') }
const writes = files.filter((f) => sqlScope(readFileSync(f, 'utf8')).writes)
for (const f of files) {
  const s = sqlScope(readFileSync(f, 'utf8'))
  summary(s.writes ? `- 고치기 \`${f}\`: ${s.table} id=${s.job_id} · 칸 ${s.update_fields.join(', ')}${s.allow.length ? ` · 허용 변화 ${s.allow.join(', ')}` : ''}` : `- 읽기 전용 \`${f}\` (승인 불필요)`)
}
if (!writes.length) process.exit(0)

const api = async (path) => {
  const r = await fetch(`https://api.github.com/repos/${repo}/${path}`, { headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json' } })
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`)
  return r.json()
}
let pr = null, reviews = [], headBlobs = {}
try {
  const prs = await api(`commits/${sha}/pulls`)
  const m = prs.find((p) => p.merged_at && p.merge_commit_sha === sha && p.base?.ref === 'master')
  if (m) {
    pr = { number: m.number, head_sha: m.head.sha, author: m.user?.login }
    for (let page = 1; page <= 10; page++) { const r = await api(`pulls/${m.number}/reviews?per_page=100&page=${page}`); reviews.push(...r); if (r.length < 100) break }
    for (const f of writes) headBlobs[f] = (await api(`contents/${encodeURI(f)}?ref=${m.head.sha}`)).sha
  }
} catch (e) { console.log(`::error::승인 조회 실패 — 고치기 SQL을 실행하지 않음: ${e.message}`); process.exit(1) }
const runBlobs = Object.fromEntries(writes.map((f) => [f, execFileSync('git', ['rev-parse', `HEAD:${f}`], { encoding: 'utf8' }).trim()]))
const r = opsSqlApproval({ writes, pr, reviews, headBlobs, runBlobs })
summary(r.ok ? `승인 대조 통과: PR #${pr.number} head ${pr.head_sha.slice(0, 7)}에 ${OWNER} Approve, 실행 내용 = 승인 커밋 내용` : '승인 대조 실패 — 실행하지 않음')
for (const p of r.problems) console.log(`::error::${p}`)
process.exit(r.ok ? 0 : 1)
