// 작업 그룹 판정기·종료 훅 시험(Lee 2026-12-04 「프로세스 통합 및 강제화」 필수 실증 8가지).
// 실제 판정기(scripts/ci/work-group.mjs)와 실제 Stop 훅(.claude/hooks/stop-gate.mjs)을 가짜 gh(네트워크·열쇠 없음)로 실행해 차단·자동 실행을 증명한다.
// 사용: node scripts/ci/work-group.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseChecklist, evaluate, verdict, linkedIssues, tickMergedPr, tickOps, splitDecision } from './work-group.mjs'

const ROOT = resolve(new URL('../..', import.meta.url).pathname)
const R = 'o/r'

// ── 순수 함수 ──
const body = `
- [x] 끝난 일
- [ ] 지금 할 일
- [ ] 승인 기다림 (대기: 대표 #7)
- [ ] 외부 기다림 (대기: 외부)
- [ ] 데이터 계속 확보 (지속)
<!-- - [ ] 주석 안의 줄은 무시 -->
`
const items = parseChecklist(body)
assert.equal(items.length, 5)
let ev = evaluate(items)
assert.deepEqual(ev.exec.map((i) => i.text), ['지금 할 일'])
assert.equal(ev.waiting.length, 2)
assert.equal(ev.ongoing.length, 1)
ev = evaluate(items, { resolved: (n) => n === 7 })
assert.equal(ev.exec.length, 2, '#7이 병합되면 그 대기 항목은 실행 가능으로 풀림(승인 뒤 자동 재개)')
assert.equal(verdict(evaluate(parseChecklist('- [x] a\n- [x] b\n- [ ] c (지속)')), { total: 3, opsOk: false }), 'verify-pending', '모두 끝나도 운영 검증 전에는 완료 아님')
assert.equal(verdict(evaluate(parseChecklist('- [x] a\n- [ ] c (지속)')), { total: 2, opsOk: true }), 'complete', '지속 업무는 완료 조건에 세지 않음')
assert.equal(verdict(evaluate([]), { total: 0, opsOk: true }), 'continue', '체크리스트가 없으면 완료로 보지 않음')
assert.deepEqual(linkedIssues('x\nCloses #5\n작업 그룹: #9\nRefs #5'), [5, 9])
// 실제 PR 본문은 목록 줄(`- 작업 그룹: #N`)로 적는다 — 줄 앞 목록 기호가 있어도 같은 그룹으로 읽어야 한다(2026-12-04 운영에서 #1400 병합 기록이 안 남은 결함 재현)
assert.deepEqual(linkedIssues('- 요청: x\n- 작업 그룹: #1384\n* Closes #7'), [1384, 7], '목록 기호 줄도 그룹 링크')
assert.deepEqual(linkedIssues('- 작업 그룹: 없음'), [], '`없음`은 링크가 아님')
assert.equal(splitDecision({ number: 5, title: '추가 지시', body: '- 작업 그룹: #10' }, []).action, 'integrate', '목록 줄 `작업 그룹: #N`도 통합')
assert.equal(splitDecision({ number: 5, title: '브랜드 채용관 확대 로고 확보', body: '- 작업 그룹: 없음' }, [{ number: 10, title: '브랜드 채용관 확대 로고 확보 통합', body: '- [ ] x' }]).action, 'ok', '목록 줄 `작업 그룹: 없음`도 별개 작업')
assert.match(tickMergedPr('- [ ] PR #12 병합\n- [ ] 다음 (대기: 병합 #12)', 12), /^- \[x\] PR #12 병합 — 병합됨\(자동 기록\)\n- \[ \] 다음 \(대기: 병합 #12\)$/, 'PR 자신을 가리키는 항목만 완료 표시')
// 승인 대기 항목은 그 PR의 병합이 곧 승인 완료 — 자동 완료 표시(실행 가능으로 남아 큐가 할 일 없는 그룹을 다시 시작하던 결함, 2026-12-04 #1384). 병합 뒤 할 일이 남은 대기(병합·검사·외부 #N)는 표시하지 않고 풀림.
assert.match(tickMergedPr('- [ ] 대표 Approve (대기: 대표 #12)', 12), /^- \[x\] 대표 Approve \(대기: 대표 #12\) — 병합됨\(자동 기록\)$/, '대표 승인 대기는 그 PR 병합으로 완료')
assert.equal(tickMergedPr('- [ ] 운영 화면 확인 (대기: 병합 #12)', 12), '- [ ] 운영 화면 확인 (대기: 병합 #12)', '병합 뒤 할 일이 남은 대기는 완료 표시하지 않음')
assert.equal(tickMergedPr('- [ ] 다른 PR 승인 (대기: 대표 #13)', 12), '- [ ] 다른 PR 승인 (대기: 대표 #13)', '다른 PR의 승인 대기는 건드리지 않음')
// 운영 검증 항목: 막힌 것도 실행 가능한 것도 아니며(운영 검사 성공이 채움), 성공 근거가 있어야 완료
const opsItems = parseChecklist('- [x] 구현\n- [ ] 운영 검사(deploy-verify) 성공 확인 (대기: 운영)')
ev = evaluate(opsItems)
assert.deepEqual([ev.exec.length, ev.waiting.length, ev.ops.length], [0, 0, 1], '운영 항목은 실행 가능도 대기도 아님')
assert.equal(verdict(ev, { total: 2, opsOk: false }), 'verify-pending'); assert.equal(verdict(ev, { total: 2, opsOk: true }), 'complete')
assert.match(tickOps('- [ ] 운영 확인 (대기: 운영)\n- [ ] 다른 (대기: 외부)', '운영 검사 성공(abc1234)'), /^- \[x\] 운영 확인 \(대기: 운영\) — 운영 검사 성공\(abc1234\)\(자동 기록\)\n- \[ \] 다른 \(대기: 외부\)$/)
// PR 본문 그룹 연결: 열린 그룹이 있는데 연결 줄도 `없음`도 없으면 문제, 있으면 통과, 그룹이 없으면 요구하지 않음
const openGroups = [{ number: 10, title: '브랜드 채용관' }]
assert.equal(splitDecision({ number: 2, title: '아무 관계 없는 작업', body: '' }, [{ number: 1, title: '브랜드 채용관 로고 확보' }]).action, 'ok')

// ── 가짜 gh ──
const FAKE = String.raw`#!/usr/bin/env node
const fs = require('fs'), dir = process.env.FAKE_DIR
const st = JSON.parse(fs.readFileSync(dir + '/state.json', 'utf8'))
const save = () => fs.writeFileSync(dir + '/state.json', JSON.stringify(st))
const log = (l) => fs.appendFileSync(dir + '/calls.log', l + '\n')
const a = process.argv.slice(2)
if (a[0] !== 'api') process.exit(1)
let method = 'GET', path = '', f = {}
for (let i = 1; i < a.length; i++) { if (a[i] === '-X') method = a[++i]; else if (a[i] === '-f') { const [k, ...v] = a[++i].split('='); f[k] = v.join('=') } else path = a[i] }
const [p, qs = ''] = path.split('?'), q = new URLSearchParams(qs)
const out = (v) => process.stdout.write(JSON.stringify(v))
const iss = (n) => st.issues.find((x) => x.number === Number(n))
const shape = (i) => ({ ...i, labels: i.labels.map((name) => ({ name })) })
let m
if (method === 'GET') {
  if (/^repos\/o\/r\/issues$/.test(p)) { const l = q.get('labels'); return out(st.issues.filter((i) => i.state === 'open' && i.labels.includes(l)).map(shape)) }
  if ((m = p.match(/^repos\/o\/r\/issues\/(\d+)$/))) { const i = iss(m[1]); if (i) return out(shape(i)); const pr = st.prs[m[1]]; if (pr) return out({ ...pr, state: pr.merged ? 'closed' : 'open' }); process.exit(1) }
  if (/^repos\/o\/r\/pulls$/.test(p)) return out(Object.values(st.prs).filter((x) => !x.merged).map((x) => ({ ...x, labels: (x.labels || []).map((name) => ({ name })) })))
  if ((m = p.match(/^repos\/o\/r\/pulls\/(\d+)\/reviews$/))) return out(st.prs[m[1]].reviews || [])
  if ((m = p.match(/^repos\/o\/r\/pulls\/(\d+)$/))) { if (!st.prs[m[1]]) process.exit(1); return out(st.prs[m[1]]) }
  if ((m = p.match(/^repos\/o\/r\/commits\/(\w+)\/check-runs$/))) return out({ check_runs: st.checks[m[1]] || [] })
  if (p === 'repos/o/r/commits/master') { if (st.masterHead === 'ERR') process.exit(1); return out({ sha: st.masterHead || 'head0' }) }
  if (p === 'repos/o/r/actions/workflows/deploy-verify.yml/runs') return out({ workflow_runs: (st.dvRuns || []).filter((r) => r.head_sha === q.get('head_sha') && (!q.get('status') || r.conclusion === q.get('status'))) })
  process.exit(1)
}
if ((m = p.match(/^repos\/o\/r\/issues\/(\d+)\/comments$/))) { iss(m[1]).comments = [...(iss(m[1]).comments || []), f.body]; save(); log('comment ' + m[1] + ' ' + f.body.slice(0, 60)); return out({}) }
if ((m = p.match(/^repos\/o\/r\/issues\/(\d+)\/labels\/(.+)$/)) && method === 'DELETE') { const i = iss(m[1]); i.labels = i.labels.filter((x) => x !== m[2]); save(); log('unlabel ' + m[1] + ' ' + m[2]); return }
if ((m = p.match(/^repos\/o\/r\/issues\/(\d+)\/labels$/))) { const i = iss(m[1]); i.labels.push(f['labels[]']); save(); log('label ' + m[1] + ' ' + f['labels[]']); return out({}) }
if ((m = p.match(/^repos\/o\/r\/issues\/(\d+)$/)) && method === 'PATCH') { Object.assign(iss(m[1]), f); save(); log('patch ' + m[1] + ' ' + Object.keys(f)); return out({}) }
log('unknown ' + method + ' ' + path); process.exit(1)
`

const dir = mkdtempSync(join(tmpdir(), 'wg-'))
const fake = join(dir, 'gh')
writeFileSync(fake, FAKE); chmodSync(fake, 0o755)
const issue = (number, title, extra = {}) => ({ number, title, body: '', state: 'open', labels: [], ...extra })
const setState = (s) => writeFileSync(join(dir, 'state.json'), JSON.stringify({ issues: [], prs: {}, checks: {}, ...s }))
const getState = () => JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'))
const env = { ...process.env, WG_GH: fake, FAKE_DIR: dir, REPO: R, CLAUDE_PROJECT_DIR: ROOT }
const wg = (...args) => spawnSync(process.execPath, [join(ROOT, 'scripts/ci/work-group.mjs'), ...args], { env, encoding: 'utf8' })
const hook = (sid) => spawnSync(process.execPath, [join(ROOT, '.claude/hooks/stop-gate.mjs')], { env, encoding: 'utf8', input: JSON.stringify({ session_id: sid }) })
const group = (n, bodyText, labels = ['work-group']) => issue(n, '브랜드 채용관 확대 로고 확보 통합', { body: bodyText, labels })

// 1) 동일 목적 작업을 분할하는 경우 — 지목하면 기존 그룹에 통합, 같은 목적으로 보이면 따로 시작하지 않음
setState({ issues: [group(10, '- [ ] 기존 항목'), issue(20, '추가 지시', { body: '작업 그룹: #10\n로고 더 확보', labels: ['ai-task'] }), issue(21, '브랜드 채용관 확대 로고 확보 후속 정리', { labels: ['ai-task'] }), issue(22, '브랜드 채용관 확대 로고 확보 별개 일', { body: '작업 그룹: 없음', labels: ['ai-task'] })] })
let r = wg('pickable', '--issue', '20')
assert.equal(r.status, 3, '지목된 새 이슈는 따로 시작하지 않고 그룹에 통합: ' + r.stdout + r.stderr)
let s = getState()
assert.match(s.issues.find((i) => i.number === 10).body, /#20 추가 지시 \(통합된 추가 지시\)/)
assert.equal(s.issues.find((i) => i.number === 20).state, 'closed')
assert.equal(wg('pickable', '--issue', '21').status, 4, '같은 목적으로 보이는 새 이슈는 시작 보류')
assert.equal(s.issues.find((i) => i.number === 21).state, 'open')
assert.equal(wg('pickable', '--issue', '22').status, 0, '`작업 그룹: 없음`이면 별개 작업')

// 2) 실행 가능한 미완료 작업이 있는데 종료하는 경우 — 실제 Stop 훅이 막고, 3번 뒤에는 통과
setState({ issues: [group(10, '- [x] 끝남\n- [ ] 남은 구현')] })
const sid = 'wgtest' + process.pid
for (const f of [join(tmpdir(), `jobi-stop-gate-${sid}.count`)]) if (existsSync(f)) rmSync(f)
r = hook(sid)
assert.equal(r.status, 2, '실행 가능 항목이 있으면 종료 차단: ' + r.stderr)
assert.match(r.stderr, /남은 구현/)
assert.equal(hook(sid).status, 2); assert.equal(hook(sid).status, 2)
assert.equal(hook(sid).status, 0, '같은 세션에서 3번 막은 뒤에는 통과(무한 반복 방지)')
rmSync(join(tmpdir(), `jobi-stop-gate-${sid}.count`), { force: true })
setState({ issues: [group(10, '- [ ] x'), issue(30, '큐 대기 작업', { labels: ['ai-task'] })] })
assert.match(wg('stop-gate').stdout, /열린 ai-task #30/, '큐가 아직 시작하지 않은 ai-task도 실행 가능 항목')
setState({ issues: [issue(30, '시작됨', { labels: ['ai-task', 'ai-task-running'] }), issue(31, '대표 결정 대기', { labels: ['ai-task', 'needs-lee'] })] })
assert.equal(wg('stop-gate').status, 0, '진행 중·대표 결정 대기 이슈는 막지 않음')

// 3) 일부 작업이 승인 대기 상태 — 대기 항목만 남으면 종료 허용, 큐도 집지 않음. 하나가 막혀도 나머지 실행 가능 항목은 계속 요구
setState({ issues: [group(10, '- [x] 구현\n- [ ] PR #50 병합 (대기: 대표 #50)')], prs: { 50: { number: 50, title: 'p', body: '작업 그룹: #10', merged: false, labels: [], head: { sha: 'aaa' } } } })
r = wg('stop-gate'); assert.equal(r.status, 0, '승인 대기만 남으면 종료 허용: ' + r.stdout); assert.match(r.stdout, /\(대기\)/)
assert.equal(wg('pickable', '--issue', '10').status, 5, '실행 가능 항목이 없는 그룹은 큐가 시작하지 않음')
setState({ issues: [group(10, '- [ ] PR 승인 (대기: 대표 #50)\n- [ ] 독립 구현')], prs: { 50: { number: 50, title: 'p', body: '', merged: false, labels: [], head: { sha: 'aaa' } } } })
r = wg('stop-gate'); assert.equal(r.status, 2, '한 항목이 막혀도 의존성 없는 항목이 있으면 종료 불가'); assert.match(r.stdout, /독립 구현/); assert.doesNotMatch(r.stdout.split('(대기)')[0], /PR 승인/)

// 4) 승인 완료 후 별도 지시 없이 재개 — 봇 병합(승인 뒤) → 승인·병합 기록 + 다음 항목 풀림 + 큐 복귀
setState({
  issues: [group(10, '- [ ] PR #50 병합\n- [ ] 병합 뒤 후속 구현 (대기: 병합 #50)\n- [x] 설계', ['work-group', 'ai-task', 'ai-task-running'])],
  prs: { 50: { number: 50, title: '구현 PR', body: '작업 그룹: #10', merged: true, labels: [], head: { sha: 'aaa' }, reviews: [{ state: 'APPROVED', user: { login: 'Lee' }, submitted_at: '2026-12-04T01:00:00Z' }] } },
})
r = wg('after-merge', '--pr', '50'); assert.equal(r.status, 0, r.stderr)
s = getState(); const g = s.issues.find((i) => i.number === 10)
assert.match(g.body, /- \[x\] PR #50 병합 — 병합됨\(자동 기록\)/, '병합된 PR 항목은 작업 상태에 완료로 기록')
assert.ok(!g.labels.includes('ai-task-running'), '큐가 다시 집을 수 있게 시작 표시를 지움')
assert.ok(g.labels.includes('ai-task'))
assert.match(g.comments.at(-1), /승인·병합 기록: PR #50.*승인 Lee 2026-12-04T01:00:00Z/, '승인 대상·승인 내용 기록')
assert.equal(wg('pickable', '--issue', '10').status, 0, '풀린 항목이 있으니 큐가 별도 지시 없이 이어서 시작')

// 5) 검사 실패 → 수정 → 재검사 — 필수 검사가 실패한 PR은 실행 가능 항목, 고치면 해소, 대표 결정 대기면 제외
setState({ issues: [group(10, '- [x] 구현')], prs: { 60: { number: 60, title: 'p', body: '작업 그룹: #10', merged: false, labels: [], head: { sha: 'bad' } } }, checks: { bad: [{ name: 'checks', conclusion: 'failure' }, { name: 'guard', conclusion: 'success' }] } })
r = wg('stop-gate'); assert.equal(r.status, 2); assert.match(r.stdout, /PR #60 필수 검사 실패\(checks\)/)
setState({ issues: [group(10, '- [x] 구현')], prs: { 60: { number: 60, title: 'p', body: '작업 그룹: #10', merged: false, labels: ['needs-lee'], head: { sha: 'bad' } } }, checks: { bad: [{ name: 'checks', conclusion: 'failure' }] } })
assert.equal(wg('stop-gate').status, 0, '대표 결정 대기(needs-lee) PR의 실패는 막지 않음')
setState({ issues: [group(10, '- [x] 구현')], prs: { 60: { number: 60, title: 'p', body: '작업 그룹: #10', merged: false, labels: [], head: { sha: 'fixed' } } }, checks: { fixed: [{ name: 'checks', conclusion: 'success' }] } })
assert.equal(wg('stop-gate').status, 0, '수정 뒤 재검사가 통과하면 해소')
// 같은 커밋에서 다시 돌려 통과했으면(앞선 실패 실행이 남아 있어도) 해소 — 같은 이름은 가장 최근 실행만 본다(2026-12-04 #1394 재검사 통과 뒤에도 종료가 막힌 결함 재현)
setState({ issues: [group(10, '- [x] 구현')], prs: { 60: { number: 60, title: 'p', body: '작업 그룹: #10', merged: false, labels: [], head: { sha: 'rerun' } } }, checks: { rerun: [{ name: 'checks', conclusion: 'failure', started_at: '2026-12-03T23:45:07Z' }, { name: 'checks', conclusion: 'success', started_at: '2026-12-03T23:46:24Z' }] } })
assert.equal(wg('stop-gate').status, 0, '같은 이름 검사를 다시 돌려 통과했으면 앞선 실패는 막지 않음')
setState({ issues: [group(10, '- [x] 구현')], prs: { 60: { number: 60, title: 'p', body: '작업 그룹: #10', merged: false, labels: [], head: { sha: 'rerun2' } } }, checks: { rerun2: [{ name: 'checks', conclusion: 'success', started_at: '2026-12-03T23:45:07Z' }, { name: 'checks', conclusion: 'failure', started_at: '2026-12-03T23:46:24Z' }] } })
assert.equal(wg('stop-gate').status, 2, '가장 최근 실행이 실패면 계속 막음')

// 6) PR이 병합됐지만 전체 작업이 미완료 — 그룹을 닫지 않음
setState({ issues: [group(10, '- [ ] PR #50 병합\n- [ ] 남은 구현', ['work-group', 'ai-task-running'])], prs: { 50: { number: 50, title: 't', body: 'Closes #10', merged: true, labels: [], head: { sha: 'a' }, reviews: [] } } })
wg('after-merge', '--pr', '50'); s = getState()
assert.equal(s.issues[0].state, 'open', 'Closes #N이 있어도 체크리스트가 남은 그룹은 PR 병합으로 닫지 않음')
assert.match(s.issues[0].comments.at(-1), /그룹 완료가 아니라서 이슈를 닫지 않았습니다/)
// 체크리스트가 없는 단순 큐 이슈는 예전 동작 그대로 닫힘
setState({ issues: [issue(12, '단순', { labels: ['ai-task', 'ai-task-running'] })], prs: { 51: { number: 51, title: 't', body: 'Closes #12', merged: true, labels: [], head: { sha: 'a' } } } })
wg('after-merge', '--pr', '51'); assert.equal(getState().issues[0].state, 'closed')

// 7) 운영 검증 실패(근거 없음) 상태에서 완료 처리 — 닫지 않음. 모든 항목이 끝났어도 병합 직후에는 '운영 검증 대기'
setState({ issues: [group(10, '- [x] 구현\n- [x] PR #50 병합')], prs: { 50: { number: 50, title: 't', body: '작업 그룹: #10', merged: true, labels: [], head: { sha: 'a' }, reviews: [] } } })
wg('after-merge', '--pr', '50'); s = getState()
assert.equal(s.issues[0].state, 'open'); assert.match(s.issues[0].comments.at(-1), /운영 검증 대기/)
r = wg('complete', '--sha', 'abcdef1234'); assert.equal(getState().issues[0].state, 'open', '운영 검증 성공 근거 없이는 닫지 않음: ' + r.stdout)
setState({ issues: [group(10, '- [x] 구현\n- [ ] 남은 구현')] })
wg('complete', '--ops-ok', '--sha', 'abcdef1234'); assert.equal(getState().issues[0].state, 'open', '운영 검증이 통과해도 실행 가능 항목이 남으면 닫지 않음')

// 8) 전체 완료 조건 충족 — 운영 검증 성공 뒤에만 닫히고, 종료 훅은 통과
setState({ issues: [group(10, '- [x] 구현\n- [x] 운영 검증\n- [ ] 데이터 계속 확보 (지속)')] })
assert.equal(wg('stop-gate').status, 0, '실행 가능 항목 0건이면 정상 종료')
r = wg('complete', '--ops-ok', '--sha', 'abcdef1234', '--run', '99'); s = getState()
assert.equal(s.issues[0].state, 'closed', r.stdout + r.stderr); assert.match(s.issues[0].comments.at(-1), /전체 완료.*지속 업무 1건은 완료 조건이 아님.*abcdef1/)

// 9) 운영 검증 항목: 같은 운영 검사 실행 안에서 자동 완료·종료(재실행 불필요). 사람이 성공 뒤 체크하지 않는다.
setState({ issues: [group(10, '- [x] 구현\n- [ ] 운영 검사 성공 확인 (대기: 운영)\n- [ ] 데이터 계속 확보 (지속)')] })
assert.equal(wg('stop-gate').status, 0, '운영 검증만 남은 그룹은 종료를 막지 않음')
r = wg('complete', '--sha', 'abcdef1234'); assert.equal(getState().issues[0].state, 'open', '성공 근거 없이는 운영 항목도 채우지 않음')
assert.match(getState().issues[0].body, /- \[ \] 운영 검사/)
r = wg('complete', '--ops-ok', '--sha', 'abcdef1234', '--run', '7'); s = getState()
assert.equal(s.issues[0].state, 'closed', '운영 검사 성공 한 번으로 닫힘: ' + r.stdout + r.stderr)
assert.match(s.issues[0].body, /- \[x\] 운영 검사 성공 확인 \(대기: 운영\) — 운영 검사 성공\(abcdef1, 실행 7\)\(자동 기록\)/, '채운 근거(커밋·실행)가 본문에 남음')
setState({ issues: [group(10, '- [ ] 남은 구현\n- [ ] 운영 검사 성공 확인 (대기: 운영)')] })
wg('complete', '--ops-ok', '--sha', 'abcdef1234'); assert.equal(getState().issues[0].state, 'open', '실행 가능 항목이 남으면 운영 성공이어도 닫지 않음'); assert.match(getState().issues[0].body, /- \[ \] 운영 검사/)

// 10) 후속 커밋에 밀려 자기 운영 검사가 없는 병합 — master 맨 위 커밋의 운영 검사 성공 기록으로 판정(예약 안전망 `complete --ops-from-head`)
const dvOk = (sha) => [{ head_sha: sha, conclusion: 'success', id: 4242 }]
setState({ issues: [group(10, '- [x] 구현\n- [x] 운영 확인 직후 체크한 마지막 항목')], masterHead: 'headB', dvRuns: dvOk('headB') })
r = wg('complete', '--ops-from-head'); s = getState()
assert.equal(s.issues[0].state, 'closed', '맨 위 커밋(headB)의 운영 검사 성공으로 닫힘 — 병합 커밋 자신의 운영 검사가 없어도: ' + r.stdout + r.stderr)
assert.match(s.issues[0].comments.at(-1), /headB.*실행 4242|운영 검사 성공\(headB, 실행 4242\)/)
setState({ issues: [group(10, '- [x] 구현')], masterHead: 'headB', dvRuns: dvOk('옛커밋') })
wg('complete', '--ops-from-head'); assert.equal(getState().issues[0].state, 'open', '맨 위 커밋의 성공 기록이 없으면(옛 커밋 성공뿐) 닫지 않음')
setState({ issues: [group(10, '- [x] 구현')], masterHead: 'ERR', dvRuns: dvOk('headB') })
wg('complete', '--ops-from-head'); assert.equal(getState().issues[0].state, 'open', '맨 위 커밋 조회 실패는 닫지 않는 방향')
// 큐 시작 판정도 같은 근거를 쓴다: 운영 검증만 남은 그룹은 일을 시작하지 않고 그 자리에서 닫는다
setState({ issues: [group(10, '- [x] 구현', ['work-group', 'ai-task'])], masterHead: 'headB', dvRuns: dvOk('headB') })
r = wg('pickable', '--issue', '10'); assert.equal(r.status, 5, r.stdout); assert.equal(getState().issues[0].state, 'closed', '큐가 끝난 그룹을 다시 열지 않고 닫음'); assert.match(r.stdout, /전체 완료로 닫음/)
setState({ issues: [group(10, '- [x] 구현', ['work-group', 'ai-task'])], masterHead: 'headB', dvRuns: [] })
r = wg('pickable', '--issue', '10'); assert.equal(r.status, 5); assert.equal(getState().issues[0].state, 'open', '운영 검사 성공 기록이 없으면 닫지 않고 시작도 하지 않음')

// 11) 승인 대기 항목: PR 병합이 곧 승인 완료 — 병합 기록 뒤 실행 가능 항목이 0이라 큐에 되돌리지 않음(#1407 같은 할 일 없는 후속 PR 방지)
setState({ issues: [group(10, '- [x] 구현\n- [ ] 이 PR 대표 Approve (대기: 대표 #50)\n- [ ] 운영 검사 성공 확인 (대기: 운영)', ['work-group', 'ai-task-running'])], prs: { 50: { number: 50, title: 'p', body: '- 작업 그룹: #10', merged: true, labels: [], head: { sha: 'a' }, reviews: [{ state: 'APPROVED', user: { login: 'Lee' }, submitted_at: '2026-12-04T01:00:00Z' }] } } })
wg('after-merge', '--pr', '50'); s = getState()
assert.match(s.issues[0].body, /- \[x\] 이 PR 대표 Approve \(대기: 대표 #50\) — 병합됨\(자동 기록\)/)
assert.ok(!s.issues[0].labels.includes('ai-task'), '실행 가능 항목이 없으면 큐에 되돌리지 않음(할 일 없는 후속 PR 방지)')
assert.match(s.issues[0].comments.at(-1), /운영 검증 대기\(운영 항목 1건\)/)
// 이미 닫힌 이슈를 가리키는 PR의 병합은 다시 기록·큐 복귀하지 않음
setState({ issues: [group(10, '- [ ] x', ['work-group']).state === 'open' ? { ...group(10, '- [ ] x', ['work-group']), state: 'closed' } : null], prs: { 52: { number: 52, title: 't', body: 'Closes #10', merged: true, labels: [], head: { sha: 'a' } } } })
wg('after-merge', '--pr', '52'); s = getState()
assert.deepEqual([s.issues[0].comments?.length ?? 0, s.issues[0].labels.includes('ai-task')], [0, false], '닫힌 그룹은 병합 기록·큐 복귀 없음')

// 12) 이미 진행 중인 PR이 있는 이슈는 큐가 또 시작하지 않음(같은 일을 두 번 시작해 후속 PR이 겹치던 문제, #1404·#1407)
setState({ issues: [issue(40, '단독 작업', { labels: ['ai-task'] }), group(10, '- [ ] 구현', ['work-group', 'ai-task'])], prs: { 70: { number: 70, title: 'p', body: 'Closes #40', merged: false, labels: [], head: { sha: 'a' } }, 71: { number: 71, title: 'q', body: '- 작업 그룹: #10', merged: false, labels: [], head: { sha: 'b' } } } })
r = wg('pickable', '--issue', '40'); assert.equal(r.status, 5); assert.match(r.stdout, /이미 열린 PR #70/)
r = wg('pickable', '--issue', '10'); assert.equal(r.status, 5); assert.match(r.stdout, /이미 열린 PR #71/)
setState({ issues: [issue(40, '단독 작업', { labels: ['ai-task'] })], prs: { 70: { number: 70, title: 'p', body: 'Closes #99', merged: false, labels: [], head: { sha: 'a' } } } })
assert.equal(wg('pickable', '--issue', '40').status, 0, '다른 이슈를 가리키는 PR은 막지 않음')

// 조회 실패는 막지 않음(열림 방향)
r = spawnSync(process.execPath, [join(ROOT, 'scripts/ci/work-group.mjs'), 'stop-gate'], { env: { ...env, WG_GH: '/nonexistent/gh' }, encoding: 'utf8' })
assert.equal(r.status, 0, '조회 실패는 종료를 막지 않음'); assert.match(r.stderr, /work-group stop-gate/)
// ── 연결 확인: 판정기를 부르는 기존 장치 4곳이 실제로 이 파일을 쓰고 있다(연결이 빠지면 강제가 조용히 사라지므로 시험이 막는다) ──
const read = (p) => readFileSync(join(ROOT, p), 'utf8')
assert.match(read('.github/workflows/bot-pr-automerge.yml'), /node scripts\/ci\/work-group\.mjs after-merge --repo "\$REPO" --pr "\$num"/, '봇 병합이 작업 그룹 기록·큐 복귀를 부름')
assert.doesNotMatch(read('.github/workflows/bot-pr-automerge.yml'), /grep -oE '\^Closes #\[0-9\]\+'/, '병합 PR의 Closes #N으로 체크리스트 남은 그룹을 닫는 예전 반복문은 지움')
assert.match(read('scripts/ci/deploy-success-pickup.sh'), /work-group\.mjs complete --repo "\$REPO" --ops-ok/, '운영 검사 성공 뒤 전체 완료 판정')
assert.match(read('.github/workflows/claude-auto.yml'), /work-group\.mjs pickable --repo "\$REPO" --issue "\$c"/, '작업 큐가 그룹 판정을 거침')
assert.match(read('.github/workflows/claude-auto.yml'), /work-group\.mjs complete --repo "\$REPO" --ops-from-head/, '작업 큐 예약 실행이 끝난 그룹을 맨 위 커밋의 운영 검사 성공 기록으로 닫는 안전망')
const settings = JSON.parse(read('.claude/settings.json'))
assert.ok(settings.hooks.Stop?.[0]?.hooks?.some((h) => /stop-gate\.mjs/.test(h.command)), 'Stop 훅이 종료 게이트를 부름')

rmSync(dir, { recursive: true, force: true })
console.log('work-group.test.mjs: 통과(필수 실증 8가지)')
