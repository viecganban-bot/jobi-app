// 작업 착수 시 관련 정책·결정 이력·시험·작업 큐를 자동으로 보여 준다(새 검사기가 아니라 policy-registry.mjs를 읽는 안내).
// 사용: node scripts/ci/policy-context.mjs --text "작업 지시 글" → 글에 적힌 정책 ID·키워드와 맞는 정책의 결정 이력·시험(작업 큐 착수 때 자동 제공, claude-auto.yml)
//       node scripts/ci/policy-context.mjs            → 지금 브랜치가 origin/master 대비 바꾼 파일 기준
//       node scripts/ci/policy-context.mjs a.py b.ts → 지정한 파일 기준
import { execFileSync } from 'node:child_process'
import { loadRegistry, affectedPolicies, policyNotice, policyTestProblems, policiesForText } from './policy-registry.mjs'

const args = process.argv.slice(2)
if (args[0] === '--text') {
  const reg = loadRegistry()
  const hits = policiesForText(reg, args.slice(1).join(' '))
  if (!hits.length) console.log('지시 글에서 찾은 확정 정책 없음 — 바꾸는 파일이 정해지면 node scripts/ci/policy-context.mjs 로 확인.')
  else console.log(['이 작업과 관련된 확정 정책(자동 제공 — 정책 원본은 CLAUDE.md. 아래 시험과 결정 이력을 먼저 확인하고, 판정 코드(guarded)를 고치면 PR 설명에 `- 정책 확인: P-ID — 확인한 내용` 한 줄):',
    ...hits.map((p) => `- ${p.id} ${p.title} [${p.status}${p.issue ? ` #${p.issue}` : ''}] — ${p.doc}「${p.section}」 ${p.decisions.join('·')} / 시험 ${(p.tests ?? []).join(' · ') || '없음'} / 판정 코드 ${(p.guarded ?? []).map((g) => (typeof g === 'string' ? g : g.path)).join(', ') || '없음'}${p.gap ? ` / 빠진 것: ${p.gap}` : ''}`)].join('\n'))
  process.exit(0)
}
let files = args
if (!files.length) {
  try { files = execFileSync('git', ['diff', '--name-only', 'origin/master...HEAD'], { encoding: 'utf8' }).split('\n').filter(Boolean) } catch { files = [] }
  try { files.push(...execFileSync('git', ['diff', '--name-only', 'HEAD'], { encoding: 'utf8' }).split('\n').filter(Boolean)) } catch { /* 작업 사본 변경 없음 */ }
}
const reg = loadRegistry()
const notice = policyNotice(affectedPolicies(reg, [...new Set(files)]))
console.log(notice || '바뀐 파일이 닿는 확정 정책 없음(색인에 연결된 코드·시험이 아님).')
for (const e of policyTestProblems(reg, [...new Set(files)])) console.log('⚠️  ' + e)
