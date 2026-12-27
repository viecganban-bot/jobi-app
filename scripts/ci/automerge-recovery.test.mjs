// 자동 병합 실패 복구 + 운영 검사 성공 뒤 다음 작업 1건 착수(Lee 2026-11-24 1순위) 시험.
// 실제 워크플로 YAML에서 쉘을 꺼내 가짜 gh로 돌린다(네트워크·열쇠 없음). 수정 전(master 사본)은 실패를 재현하고, 수정 후는 통과해야 한다.
// 사용: node scripts/ci/automerge-recovery.test.mjs  (수정 전 재현까지: AMR_BEFORE_REF=<수정 전 커밋>, 기준 시각 조회 실패 사례는 AMR_BEFORE_FALLBACK_REF=41fb3f8 — 그 커밋의 워크플로로 같은 사례가 실패하는지 확인. CI는 수정 후 시험만)
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = resolve(new URL('../..', import.meta.url).pathname)
const REPO = 'o/r'
const yaml = (text) => JSON.parse(execFileSync('python3', ['-c', 'import sys,json,yaml;w=yaml.safe_load(sys.stdin.read());w["on"]=w.get("on",w.get(True));w.pop(True,None);print(json.dumps(w))'], { input: text, encoding: 'utf8' }))
const wf = (name, ref) => yaml(ref ? execFileSync('git', ['-C', ROOT, 'show', `${ref}:.github/workflows/${name}.yml`], { encoding: 'utf8' }) : readFileSync(join(ROOT, `.github/workflows/${name}.yml`), 'utf8'))
const step = (w, job, name) => { const s = w.jobs[job].steps.find((x) => x.name === name); assert.ok(s, `${job}: 단계 '${name}' 없음`); return s }
const jq = (args, input) => execFileSync('jq', args, { input, encoding: 'utf8' })

// 가짜 gh: 요청 경로별로 고정 자료를 돌려주고, 쓰기(댓글·라벨·병합·워크플로 호출)는 기록만 한다. --paginate --slurp는 페이지 배열, --jq는 실제 jq로 적용.
const FAKE = String.raw`#!/usr/bin/env node
const fs = require('fs'), { execFileSync } = require('child_process')
const dir = process.env.FAKE_DIR, fx = JSON.parse(fs.readFileSync(dir + '/fx.json', 'utf8'))
const st = fs.existsSync(dir + '/state.json') ? JSON.parse(fs.readFileSync(dir + '/state.json', 'utf8')) : { comments: {}, labels: {} }
const save = () => fs.writeFileSync(dir + '/state.json', JSON.stringify(st))
const log = (l) => fs.appendFileSync(dir + '/calls.log', l + '\n')
const a = process.argv.slice(2)
const out = (v, q) => { let s = typeof v === 'string' ? v : JSON.stringify(v); if (q) s = execFileSync('jq', ['-r', q], { input: s, encoding: 'utf8' }).replace(/\n$/, ''); if (s !== '') process.stdout.write(s + '\n') }
if (a[0] === 'workflow' && a[1] === 'run') { log(('workflow run ' + a.slice(2).join(' ')).replace(/\n/g, ' ')); process.exit(fx.failDispatch ? 1 : 0) }
if (a[0] === 'pr' && a[1] === 'list') { const q = a[a.indexOf('--jq') + 1]; out(fx.prs, q); process.exit(0) }
if (a[0] !== 'api') { log('unknown ' + a.join(' ')); process.exit(1) }
let method = 'GET', path = '', q = '', slurp = false, raw = false; const fields = {}
for (let i = 1; i < a.length; i++) {
  const k = a[i]
  if (k === '-X') method = a[++i]; else if (k === '-f') { const [kk, ...v] = a[++i].split('='); fields[kk] = v.join('=') }
  else if (k === '-H') { raw = /raw/.test(a[++i]) } else if (k === '--jq') q = a[++i]; else if (k === '--slurp') slurp = true; else if (k === '--paginate') {} else path = k
}
const p = path.split('?')[0], m = (re) => p.match(re)
const fail = () => { log('FAIL ' + method + ' ' + path); process.exit(1) }
if ((fx.failPaths || []).some((x) => path.includes(x))) fail()
let v, r
if ((r = m(/^repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments$/))) {
  const n = r[1]; st.comments[n] ??= (fx.comments?.[n] ?? [])
  if (method === 'POST') { st.comments[n].push({ user: { login: 'github-actions[bot]' }, body: fields.body }); save(); log('comment #' + n + ' ' + fields.body.split('\n')[0]); out({}); process.exit(0) }
  v = st.comments[n]
} else if ((r = m(/^repos\/[^/]+\/[^/]+\/issues\/(\d+)\/labels(?:\/(.+))?$/))) {
  const n = r[1]; st.labels[n] ??= []
  if (method === 'POST') st.labels[n].push(fields['labels[]']); else if (method === 'DELETE') st.labels[n] = st.labels[n].filter((x) => x !== decodeURIComponent(r[2]))
  save(); log('label ' + method + ' #' + n + ' ' + (fields['labels[]'] || r[2])); out({}); process.exit(0)
} else if ((r = m(/^repos\/[^/]+\/[^/]+\/issues\/(\d+)$/))) {
  const it = (fx.issues || []).find((x) => String(x.number) === r[1]) || { number: Number(r[1]), labels: [] }
  v = { ...it, labels: [...it.labels, ...((st.labels[r[1]] || []).map((name) => ({ name })))] }
} else if (m(/^repos\/[^/]+\/[^/]+\/issues$/)) {
  v = (fx.issues || []).map((it) => ({ ...it, labels: [...it.labels, ...((st.labels[it.number] || []).map((name) => ({ name })))] }))
} else if ((r = m(/^repos\/[^/]+\/[^/]+\/pulls\/(\d+)\/files$/))) v = fx.pr[r[1]].files
else if ((r = m(/^repos\/[^/]+\/[^/]+\/pulls\/(\d+)\/reviews$/))) v = fx.pr[r[1]].reviews || []
else if ((r = m(/^repos\/[^/]+\/[^/]+\/pulls\/(\d+)\/merge$/))) { log('MERGE #' + r[1]); out({ merged: true }); process.exit(0) }
else if ((r = m(/^repos\/[^/]+\/[^/]+\/pulls\/(\d+)$/))) { const x = fx.pr[r[1]]; v = { body: x.body || '', title: 'T', draft: false, mergeable_state: 'clean', head: { sha: x.sha }, base: { sha: 'b'.repeat(40) } } }
else if ((r = m(/^repos\/[^/]+\/[^/]+\/commits\/([^/]+)\/check-runs$/))) v = { total_count: fx.checks.length, check_runs: fx.checks }
else if ((r = m(/^repos\/[^/]+\/[^/]+\/commits\/master$/))) v = { sha: fx.masterHead }
else if ((r = m(/^repos\/[^/]+\/[^/]+\/commits\/([^/]+)$/))) v = { sha: r[1], commit: { committer: { date: fx.headDate } } }
else if (m(/^repos\/[^/]+\/[^/]+\/actions\/workflows\/deploy-verify\.yml\/runs$/)) v = { workflow_runs: fx.dvRuns || [] }
else if (m(/^repos\/[^/]+\/[^/]+\/actions\/workflows\/claude-auto\.yml$/)) v = { state: fx.queueState || 'active' }
else { log('unrouted ' + method + ' ' + path); process.exit(1) }
out(slurp ? [v] : v, q)
`

function sandbox(fx) {
  const dir = mkdtempSync(join(tmpdir(), 'amr-'))
  writeFileSync(join(dir, 'gh'), FAKE); chmodSync(join(dir, 'gh'), 0o755)
  writeFileSync(join(dir, 'fx.json'), JSON.stringify(fx)); writeFileSync(join(dir, 'calls.log'), ''); writeFileSync(join(dir, 'summary.md'), '')
  return dir
}
function runShell(script, dir, env = {}) {
  const work = mkdtempSync(join(tmpdir(), 'amr-work-'))
  const r = spawnSync('bash', ['-c', `cd "${work}" && ln -s "${ROOT}/scripts" scripts && ln -s "${ROOT}/.github" .github && bash "${dir}/run.sh"`], {
    encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAKE_DIR: dir, GH_TOKEN: 'x', GITHUB_TOKEN: 'x', REPO, GITHUB_STEP_SUMMARY: join(dir, 'summary.md'), ...env },
    input: '', timeout: 60000,
  })
  return { ...r, calls: readFileSync(join(dir, 'calls.log'), 'utf8'), summary: readFileSync(join(dir, 'summary.md'), 'utf8') }
}
const exec = (script, fx, env) => { const dir = sandbox(fx); writeFileSync(join(dir, 'run.sh'), script); return { dir, ...runShell(script, dir, env) } }

const iso = (minAgo) => new Date(Date.now() - minAgo * 60000).toISOString().replace(/\.\d+Z$/, 'Z')
const SHA = 'c'.repeat(40)
const green = ['checks', 'app-screen', 'guard', 'publication-gate'].map((name, i) => ({ id: i + 1, name, status: 'completed', conclusion: 'success', started_at: iso(30), check_suite: { id: i + 1 }, app: { slug: 'github-actions' } }))
const prRow = (number, cross) => ({ number, headRefName: 'b', headRefOid: SHA, baseRefName: 'master', isDraft: false, title: 'T', author: { login: 'viecganban-bot' }, isCrossRepository: cross })
const prData = { sha: SHA, files: [{ filename: 'src/lib/x.ts', status: 'modified', patch: '+a' }], reviews: [], body: '본문' }
const BOT_STEP = 'GitHub Actions bot 인증으로 안전 병합'
const botNew = step(wf('bot-pr-automerge'), 'merge', BOT_STEP).run
const BEFORE = process.env.AMR_BEFORE_REF
const botOld = BEFORE ? step(wf('bot-pr-automerge', BEFORE), 'merge', BOT_STEP).run : null
// 기준 시각 조회 실패 사례는 #995 병합본(41fb3f8)부터 있는 코드라, 수정 전 재현은 AMR_BEFORE_FALLBACK_REF(예: 41fb3f8)로 따로 준다
const BEFORE_FALLBACK = process.env.AMR_BEFORE_FALLBACK_REF ? step(wf('bot-pr-automerge', process.env.AMR_BEFORE_FALLBACK_REF), 'merge', BOT_STEP).run : null

// ── 1. approval-gate가 오지 않는 PR(포크 #955 사례) — 수정 전: 6분 재확인을 무기한 예약 / 수정 후: 재확인 없음 + 사유 기록 1번
{
  const fx = { prs: [prRow(955, true)], pr: { 955: prData }, checks: green, headDate: iso(60 * 48) }
  if (botOld) { const before = exec(botOld, fx)
  assert.equal(before.status, 0, before.stderr)
  assert.match(before.calls, /workflow run codex-wait-timer\.yml .*minutes=6/, '수정 전 재현: approval-gate 없는 포크 PR에 6분 재확인 예약(무한 반복의 원인)'); console.log(`  수정 전(${BEFORE}) 재현: 포크 PR 6분 재확인 예약됨`) }
  const after = exec(botNew, fx)
  assert.equal(after.status, 0, after.stderr)
  assert.doesNotMatch(after.calls, /codex-wait-timer/, '수정 후: 포크 PR은 재확인 예약 없음')
  assert.doesNotMatch(after.calls, /MERGE/, '병합 없음')
  assert.match(after.calls, /comment #955 <!-- bot-merge-block:fork:ccccccc -->/, '수정 후: PR에 차단 사유 기록')
  assert.match(after.summary, /PR #955 병합 보류\(재확인 안 함\): 포크/, '수정 후: Actions 요약에 차단 사유 기록')
  // 같은 커밋 재실행(중복 이벤트) → 댓글은 다시 달지 않는다
  writeFileSync(join(after.dir, 'calls.log'), '')
  const again = runShell(botNew, after.dir)
  assert.doesNotMatch(again.calls, /comment #955/, '같은 커밋·같은 사유 댓글은 한 번만')
  console.log('1 포크 PR(approval-gate 없음): 수정 전 무한 재확인 재현 → 수정 후 재확인 중단·사유 기록 1번 통과')
}

// ── 2. 같은 저장소 PR인데 approval-gate가 판정 중(pending) — 60분 안이면 6분 재확인(일시), 넘으면 재확인 중단·대표 판단
{
  const fresh = { prs: [prRow(996, false)], pr: { 996: prData }, checks: green, headDate: iso(10) }
  const a = exec(botNew, fresh)
  assert.equal(a.status, 0, a.stderr)
  assert.match(a.calls, /workflow run codex-wait-timer\.yml .*minutes=6/, '60분 안: 6분 뒤 재확인(일시적 지연 자동 복구 경로 유지)')
  assert.doesNotMatch(a.calls, /comment #996/, '60분 안: 차단 기록 없음')
  const stale = { ...fresh, headDate: iso(180) }
  if (botOld) { const beforeStale = exec(botOld, stale)
  assert.match(beforeStale.calls, /codex-wait-timer\.yml .*minutes=6/, '수정 전 재현: 3시간 지나도 계속 재확인 예약(상한 없음)'); console.log(`  수정 전(${BEFORE}) 재현: 3시간 지난 판정 대기도 계속 재확인`) }
  const b = exec(botNew, stale)
  assert.doesNotMatch(b.calls, /codex-wait-timer/, '60분 초과: 재확인 중단')
  assert.doesNotMatch(b.calls, /MERGE/, '60분 초과: 자동 병합 없음')
  assert.match(b.calls, /comment #996 <!-- bot-merge-block:gate-timeout:/, '60분 초과: 판정 불가 — 대표 판단 기록')
  // 오래된 커밋이라도 Lee가 방금 이 커밋에 Approve했으면 반영 지연(몇 분)은 기다린다(#920·#925 수정 유지)
  const approvedNow = { ...stale, pr: { 996: { ...prData, reviews: [{ user: { login: 'KHOAILANG0926' }, state: 'APPROVED', commit_id: SHA, submitted_at: iso(2) }] } } }
  const c = exec(botNew, approvedNow)
  assert.match(c.calls, /codex-wait-timer\.yml .*minutes=1\b/, '방금 승인(기준 시각 3분 안): approval-gate 반영만 기다리므로 1분 뒤 재확인(#1327 실측 승인→판정 약 10초, 승인→병합 6분 45초였음)')
  assert.doesNotMatch(c.calls, /minutes=6/, '방금 승인: 6분 대기 없음')
  // 3분이 지나도 판정이 안 나오면 예전처럼 6분 간격으로 돌아간다(빠른 재확인은 승인당 최대 3번), 60분 상한은 그대로
  const approved5 = { ...stale, pr: { 996: { ...prData, reviews: [{ user: { login: 'KHOAILANG0926' }, state: 'APPROVED', commit_id: SHA, submitted_at: iso(5) }] } } }
  const c5 = exec(botNew, approved5)
  assert.match(c5.calls, /codex-wait-timer\.yml .*minutes=6/, '승인 5분 뒤에도 판정 대기: 6분 재확인으로 복귀(#920·#925 경로 유지)')
  assert.doesNotMatch(c5.calls, /minutes=1\b|MERGE/, '3분 지난 뒤: 빠른 재확인·병합 없음')
  // 실행 45293080396 재현: 판정 파일(recheck-since.jq)을 못 읽으면(PR 브랜치 워크플로 + master scripts) 기준 시각이 비었다 → 방금 승인한 PR을 '60분 초과 판정 불가'로 보류함
  //   수정 후: 조회 실패는 head 커밋 시각으로 대신(이 사례는 head 2분 → 재확인), 그것도 없으면 재확인(판정 불가로 보지 않음). 승인 판정·approval-gate 확인은 그대로.
  const noFile = (script) => script.replaceAll('scripts/ci/recheck-since.jq', 'scripts/ci/__missing__.jq')
  const justApproved = { ...fresh, headDate: iso(2), pr: { 996: { ...prData, reviews: [{ user: { login: 'KHOAILANG0926' }, state: 'APPROVED', commit_id: SHA, submitted_at: iso(1) }] } } }
  if (BEFORE_FALLBACK) { const old = exec(noFile(BEFORE_FALLBACK), justApproved)
    assert.match(old.calls, /comment #996 <!-- bot-merge-block:gate-timeout:/, '수정 전 재현: 판정 파일 없음 → 방금 승인한 PR을 판정 불가로 보류')
    assert.doesNotMatch(old.calls, /codex-wait-timer/); console.log(`  수정 전(${process.env.AMR_BEFORE_FALLBACK_REF}) 재현: 판정 파일 없음 → 방금 승인 PR 판정 불가 보류`) }
  const d = exec(noFile(botNew), justApproved)
  assert.match(d.calls, /codex-wait-timer\.yml .*minutes=1\b/, '판정 파일 없음 → head 시각(2분)으로 대신하므로 승인 직후 규칙 1분 재확인')
  assert.doesNotMatch(d.calls, /comment #996/, '판정 파일 없음 → 판정 불가 보류 안 함')
  const e = exec(noFile(botNew), { ...justApproved, headDate: '' })
  assert.match(e.calls, /codex-wait-timer\.yml .*minutes=6/, '기준 시각 전혀 없음 → 조회 실패로 재확인')
  assert.doesNotMatch(e.calls, /comment #996|MERGE/, '기준 시각 없음 → 보류 기록·병합 없음(approval-gate pending)')
  const f = exec(noFile(botNew), { ...stale })
  assert.match(f.calls, /comment #996 <!-- bot-merge-block:gate-timeout:/, '판정 파일 없어도 head 3시간 → 60분 상한 그대로')
  console.log('2 approval-gate 대기: 60분 안 재확인(승인 직후 3분은 1분·그 뒤 6분)·60분 초과 중단(대표 판단)·기준 시각 조회 실패는 재확인 통과')
}

// ── 3. 병합 거절 사유 분류(영구는 재시도 안 함) — 판정 파일 단위 시험은 bot-required-checks.test.mjs, 여기서는 재확인 기준 시각 파일
{
  const since = (reviews, head) => jq(['-r', '--arg', 'sha', SHA, '--arg', 'head', head, '-f', 'scripts/ci/recheck-since.jq'], JSON.stringify(reviews)).trim()
  assert.equal(since([], '2026-11-20T00:00:00Z'), '2026-11-20T00:00:00Z', '리뷰 없음 → head 시각')
  assert.equal(since([{ commit_id: SHA, submitted_at: '2026-11-23T05:00:00Z' }], '2026-11-20T00:00:00Z'), '2026-11-23T05:00:00Z', '이 커밋 리뷰가 늦으면 리뷰 시각')
  assert.equal(since([{ commit_id: 'd'.repeat(40), submitted_at: '2026-11-23T05:00:00Z' }], '2026-11-20T00:00:00Z'), '2026-11-20T00:00:00Z', '다른 커밋 리뷰는 무시')
  assert.equal(since([], ''), '', '둘 다 없으면 빈 값 → 재확인 예약 안 함(닫힌 방향)')
  console.log('3 재확인 기준 시각(recheck-since.jq) 통과')
}

// ── 4. 운영 검사 성공 뒤 다음 작업 연결(deploy-verify → task-pickup)
const dv = wf('deploy-verify')
const PICK_STEP = '운영 검사 성공 뒤 다음 작업 1건 착수 (성공 1건당 최대 1번)'
{
  const steps = dv.jobs.verify.steps, i = steps.findIndex((s) => s.name === PICK_STEP)
  assert.ok(i > 0, 'deploy-verify에 다음 작업 연결 단계 있음')
  assert.match(String(steps[i].if), /^success\(\) && /, '운영 검사가 모두 성공했을 때만(실패면 돌지 않음 → 다음 작업 연결 차단)')
  for (const n of ['운영 주소 실제 화면 검사 (PC·모바일)', 'Vercel Production 배포 READY 확인 (이 커밋)', '지도 요약·m 입력·위쪽 검색 결과 운영 확인'])
    assert.ok(steps.findIndex((s) => s.name === n) < i, `운영 검사 '${n}' 뒤에 있어야 함`)
  assert.equal(dv.permissions.actions, 'write', '작업 큐 호출 권한')
  if (BEFORE) { assert.equal(execFileSync('git', ['-C', ROOT, 'show', `${BEFORE}:.github/workflows/deploy-verify.yml`], { encoding: 'utf8' }).includes('deploy-success-pickup'), false, '수정 전 재현: 운영 검사 성공 뒤 다음 작업을 부르는 길이 없었음'); console.log(`  수정 전(${BEFORE}) 재현: 운영 검사 성공 뒤 다음 작업 연결 없음`) }
}
const PICK = `bash scripts/ci/deploy-success-pickup.sh`
const pick = (fx, env) => exec(PICK, fx, { SHA, RUN_ID: '100', RUN_ATTEMPT: '1', ...env })
{
  const ok = pick({ masterHead: SHA, dvRuns: [] })
  assert.equal(ok.status, 0, ok.stderr)
  assert.equal((ok.calls.match(/workflow run claude-auto\.yml/g) || []).length, 1, '운영 성공 1건 → 작업 큐 정확히 1번 호출')
  assert.match(ok.calls, /-f pickup=true/)
  const rerun = pick({ masterHead: SHA, dvRuns: [] }, { RUN_ATTEMPT: '2' })
  assert.doesNotMatch(rerun.calls, /claude-auto/, '같은 실행 재실행 → 다시 부르지 않음')
  const dup = pick({ masterHead: SHA, dvRuns: [{ id: 99, head_sha: SHA, conclusion: 'success' }] })
  assert.doesNotMatch(dup.calls, /claude-auto/, '같은 커밋 이미 성공(다른 실행) → 다시 부르지 않음')
  const moved = pick({ masterHead: 'e'.repeat(40), dvRuns: [] })
  assert.doesNotMatch(moved.calls, /claude-auto/, 'master가 앞으로 감 → 뒤 커밋이 판단')
  const err = pick({ masterHead: SHA, dvRuns: [], failPaths: ['deploy-verify.yml/runs'] })
  assert.doesNotMatch(err.calls, /claude-auto/, '조회 실패 → 부르지 않음(닫힌 방향)')
  assert.equal(err.status, 0, '조회 실패해도 운영 검사 결과(성공)는 바꾸지 않음')
  // 4a. 작업 큐를 대표가 꺼 두었으면 부르지 않고 성공으로 끝난다(2026-12-21 #1681: 꺼진 큐 호출 실패가 배포·화면 검사를 통과한 커밋을 '운영 배포 검증 실패'로 만들어 자동 병합을 잠갔다)
  const off = pick({ masterHead: SHA, dvRuns: [], queueState: 'disabled_manually' })
  assert.equal(off.status, 0, '작업 큐가 꺼져 있으면 운영 검사 실패로 만들지 않음')
  assert.doesNotMatch(off.calls, /workflow run claude-auto/, '꺼진 작업 큐는 부르지 않음')
  assert.match(off.summary, /작업 큐\(claude-auto\.yml\)가 꺼져 있음\(disabled_manually\)/, '부르지 않은 이유를 실행 요약에 남김')
  const qerr = pick({ masterHead: SHA, dvRuns: [], failPaths: ['workflows/claude-auto.yml'] })
  assert.equal(qerr.status, 0, '작업 큐 상태 조회 실패 → 운영 검사 결과는 그대로'); assert.doesNotMatch(qerr.calls, /workflow run claude-auto/, '조회 실패 → 부르지 않음(닫힌 방향)')
  const dispFail = pick({ masterHead: SHA, dvRuns: [], failDispatch: true })
  assert.equal(dispFail.status, 1, '켜져 있는데 호출이 실패하면 지금처럼 실패로 알림')
  // 4b. 전체 완료 판정은 다음 작업 호출 보호와 별개 — 운영 검사 성공 뒤 체크리스트가 다 채워진 그룹은 같은 커밋의 재실행·두 번째 성공에서도 닫는다
  // (2026-12-04 #1384: 성공한 운영 검사가 지나간 뒤 마지막 항목을 채우면, 다음 master 커밋의 성공을 기다려야만 닫히던 결함). 단 이 커밋이 master 맨 위가 아니면 닫지 않는다.
  const grp = { issues: [{ number: 970, title: '끝난 그룹', body: '- [x] 구현\n- [x] 시험', state: 'open', pull_request: null, user: { login: 'KHOAILANG0926' }, labels: [{ name: 'work-group' }] }] }
  const doneRe = /comment #970 전체 완료/
  assert.match(pick({ masterHead: SHA, dvRuns: [], ...grp }).calls, doneRe, '운영 검사 성공 → 끝난 그룹을 닫음')
  const rerunDone = pick({ masterHead: SHA, dvRuns: [], ...grp }, { RUN_ATTEMPT: '2' })
  assert.match(rerunDone.calls, doneRe, '재실행에서도 끝난 그룹을 닫음'); assert.doesNotMatch(rerunDone.calls, /claude-auto/, '재실행은 작업 큐를 다시 부르지 않음')
  const dupDone = pick({ masterHead: SHA, dvRuns: [{ id: 99, head_sha: SHA, conclusion: 'success' }], ...grp })
  assert.match(dupDone.calls, doneRe, '같은 커밋 두 번째 성공에서도 끝난 그룹을 닫음'); assert.doesNotMatch(dupDone.calls, /claude-auto/, '두 번째 성공은 작업 큐를 다시 부르지 않음')
  assert.doesNotMatch(pick({ masterHead: 'e'.repeat(40), dvRuns: [], ...grp }).calls, doneRe, 'master 맨 위가 아닌 옛 커밋 성공으로는 닫지 않음')
  assert.doesNotMatch(pick({ masterHead: SHA, dvRuns: [], failPaths: ['commits/master'], ...grp }).calls, doneRe, 'master 맨 위 조회 실패 → 닫지 않음(닫힌 방향)')
  const openGrp = { issues: [{ ...grp.issues[0], body: '- [x] 구현\n- [ ] 남은 구현' }] }
  assert.doesNotMatch(pick({ masterHead: SHA, dvRuns: [], ...openGrp }).calls, doneRe, '실행 가능한 항목이 남은 그룹은 닫지 않음')
  console.log('4 운영 검사 성공 → 작업 큐 1번 호출, 재실행·중복·옛 커밋·조회 실패는 호출 안 함 통과')
}

// ── 5. 작업 큐(claude-auto task-pickup) — pickup 호출로 다음 이슈 정확히 1건, 진행 중·닫힌 이슈 중복 착수 없음, 결과는 Draft PR
{
  const ca = wf('claude-auto')
  const tp = ca.jobs['task-pickup']
  assert.match(tp.if, /github\.event_name == 'workflow_dispatch' && inputs\.pickup/, 'pickup 호출로 task-pickup 실행')
  assert.match(ca.jobs['claude-task'].if, /inputs\.task != ''/, 'pickup 호출만으로는 Claude 작업이 바로 돌지 않음(task-pickup이 이슈 글로 다시 부름)')
  const script = tp.steps.find((s) => s.run && /work-group\.mjs pickable/.test(s.run)).run
  // 끝난 작업 그룹 닫기 안전망(2026-12-04): 같은 잡의 첫 실행 단계 — 후보를 고르기 전에 맨 위 커밋의 운영 검사 성공 기록으로 끝난 그룹을 닫고, 조회 실패여도 작업 시작 판정은 계속
  const sweepAt = tp.steps.findIndex((s) => s.run && /work-group\.mjs complete --repo "\$REPO" --ops-from-head/.test(s.run))
  assert.ok(sweepAt >= 0 && sweepAt < tp.steps.findIndex((s) => s.run && /work-group\.mjs pickable/.test(s.run)), '큐가 후보를 고르기 전에 끝난 그룹을 먼저 닫음')
  assert.match(tp.steps[sweepAt].run, /\|\| true/, '안전망 실패가 작업 시작을 막지 않음')
  const issue = (number, labels, extra = {}) => ({ number, title: `이슈 ${number}`, body: '지시', state: 'open', pull_request: null, user: { login: 'KHOAILANG0926' }, labels: labels.map((name) => ({ name })), ...extra })
  const fx = { issues: [issue(940, ['ai-team', 'ai-task', 'ai-task-running']), issue(950, ['ai-team', 'ai-task']), issue(960, ['ai-team', 'ai-task', 'needs-lee']), issue(930, ['ai-task'], { state: 'closed' })] }
  const env = { OWNER: 'KHOAILANG0926', EVENT_ISSUE: '', PICKUP_REASON: '운영 검사 성공 커밋 ccccccc (deploy-verify 실행 100)' }
  const r1 = exec(script, fx, env)
  assert.equal(r1.status, 0, r1.stderr + r1.stdout)
  const runs1 = r1.calls.match(/workflow run claude-auto\.yml.*/g) || []
  assert.equal(runs1.length, 1, '정확히 1건 착수')
  assert.match(runs1[0], /이슈 #950 /, '진행 중(#940)·닫힌(#930) 이슈는 건너뛰고 가장 오래된 대기 이슈')
  assert.match(runs1[0], /-f draft=true/, '결과는 Draft PR(승인 전 병합 없음)')
  assert.match(runs1[0], /-f issue=950/, '착수가 이슈 번호를 넘겨 PR 없이 끝나도 그 이슈에 결과 안내가 남음(Lee 2026-11-27)')
  assert.match(r1.calls, /label POST #950 ai-task-running/, '착수 표시로 중복 방지')
  assert.match(r1.calls, /comment #950 Claude 작업 시작 \(계기: 운영 검사 성공 커밋 ccccccc/, '착수 계기 기록')
  writeFileSync(join(r1.dir, 'calls.log'), '')
  const r2 = runShell(script, r1.dir, env)
  const runs2 = r2.calls.match(/workflow run claude-auto\.yml.*/g) || []
  assert.equal(runs2.length, 1); assert.doesNotMatch(runs2[0], /이슈 #950 /, '두 번째 이벤트: 이미 착수한 #950은 다시 안 집음')
  assert.match(runs2[0], /이슈 #960 .*-f draft=true/, 'needs-lee 이슈도 Draft PR 준비까지만(Ready·병합은 approval-gate·Lee Approve)')
  writeFileSync(join(r1.dir, 'calls.log'), '')
  const r3 = runShell(script, r1.dir, env)
  assert.doesNotMatch(r3.calls, /workflow run/, '대기 이슈가 없으면 아무것도 시작하지 않음')
  console.log('5 작업 큐: 다음 이슈 정확히 1건·중복 착수 없음·needs-lee는 Draft만 통과')
  // 5b. 의존성 없는 일 우선(Lee 2026-11-27): 막힌(needs-lee) 이슈가 더 오래돼도 막히지 않은 이슈를 먼저 집는다. 막히지 않은 것이 없으면 그때 막힌 것(Draft 준비)을 집는다.
  {
    const fxB = { issues: [issue(900, ['ai-team', 'ai-task', 'needs-lee']), issue(910, ['ai-team', 'ai-task']), issue(920, ['ai-team', 'ai-task', 'needs-lee'])] }
    const b1 = exec(script, fxB, env)
    assert.equal(b1.status, 0, b1.stderr + b1.stdout)
    const runsB1 = b1.calls.match(/workflow run claude-auto\.yml.*/g) || []
    assert.equal(runsB1.length, 1); assert.match(runsB1[0], /이슈 #910 /, '막히지 않은 #910을 먼저(오래된 needs-lee #900이 앞이어도)')
    writeFileSync(join(b1.dir, 'calls.log'), '')
    const b2 = runShell(script, b1.dir, env)
    const runsB2 = b2.calls.match(/workflow run claude-auto\.yml.*/g) || []
    assert.equal(runsB2.length, 1); assert.match(runsB2[0], /이슈 #900 /, '막히지 않은 것이 없으면 막힌 것 중 가장 오래된 #900')
    console.log('5b 작업 큐: 막히지 않은 이슈 우선, 없을 때만 막힌 이슈(Draft 준비)')
  }
  // 5c. 작업 그룹 판정(Lee 2026-12-04 「프로세스 통합 및 강제화」): 실행 가능 항목이 없는 그룹(대기만 남음)은 집지 않고 다음 후보를 집으며, 실행 가능 항목이 있는 그룹은 집는다. 판정기는 실제 scripts/ci/work-group.mjs.
  {
    const grp = (number, body) => issue(number, ['ai-task', 'work-group'], { title: `작업 그룹 ${number}`, body })
    const fxC = { issues: [grp(970, '- [x] 구현\n- [ ] 승인 (대기: 대표 #1394)'), issue(980, ['ai-task']), grp(985, '- [ ] 아직 할 일')] }
    const c1 = exec(script, fxC, env)
    assert.equal(c1.status, 0, c1.stderr + c1.stdout)
    const runsC1 = c1.calls.match(/workflow run claude-auto\.yml.*/g) || []
    assert.equal(runsC1.length, 1); assert.match(runsC1[0], /이슈 #980 /, '대기만 남은 그룹 #970은 건너뛰고(코드 5) 다음 후보 #980을 집음 — 하나가 막혀도 큐 전체는 멈추지 않음')
    writeFileSync(join(c1.dir, 'calls.log'), '')
    const c2 = runShell(script, c1.dir, env)
    const runsC2 = c2.calls.match(/workflow run claude-auto\.yml.*/g) || []
    assert.equal(runsC2.length, 1); assert.match(runsC2[0], /이슈 #985 /, '실행 가능 항목이 있는 그룹은 집음(#970은 계속 건너뜀)')
    console.log('5c 작업 큐: 대기만 남은 작업 그룹은 건너뛰고 실행 가능한 그룹·이슈를 집음')
  }
}

// ── 6. 보호 유지: 봇이 병합 직전 판정기·운영 잠금 재확인·sha 고정 병합을 그대로 거친다
{
  for (const must of ['node scripts/decision-approval-gate.mjs', '--merge-lock-check', '-f sha="$sha"', 'scripts/ci/merge-gate-ready.jq', 'scripts/ci/required-checks-pass.jq'])
    assert.ok(botNew.includes(must), `봇 병합 보호 단계 유지: ${must}`)
  assert.ok(existsSync(join(ROOT, 'scripts/ci/merge-reject-class.jq')))
  console.log('6 대표 승인·운영 잠금·필수 검사 보호 단계 유지 통과')
}
// ── 7. API 한도(#701 E, 2026-11-26): 검사 완료로 깨어난 실행은 그 커밋 PR만, 댓글·리뷰는 그 PR만 본다. 검사 안 끝난 PR은 파일 목록을 받지 않는다.
{
  const pending = green.map((c, i) => i === 0 ? { ...c, status: 'in_progress', conclusion: null } : c)
  const D = 'd'.repeat(40)
  // 파일 목록을 받으면 가짜 gh가 FAIL을 남긴다 — 검사 대기 PR에서 파일 조회가 생략되는지 본다.
  const fx = { prs: [prRow(901, false), { ...prRow(902, false), headRefOid: D }], pr: { 901: prData, 902: { ...prData, sha: D } }, checks: pending, headDate: iso(5),
    failPaths: ['/pulls/901/files', '/pulls/902/files'] }
  const out = (r) => r.stdout + r.calls
  const other = exec(botNew, fx, { TARGET_SHA: 'e'.repeat(40), TARGET_PR: '' })
  assert.equal(other.status, 0, other.stderr)
  assert.doesNotMatch(out(other), /검사: PR #90[12]/, '다른 커밋의 검사 완료로 깨어나면 어떤 PR도 보지 않음')
  const one = exec(botNew, fx, { TARGET_SHA: '', TARGET_PR: '901' })
  assert.equal(one.status, 0, one.stderr)
  assert.match(out(one), /검사: PR #901/, '댓글·리뷰로 깨어나면 그 PR을 본다')
  assert.doesNotMatch(out(one), /검사: PR #902/, '그 PR만')
  assert.doesNotMatch(one.calls, /FAIL GET .*\/files/, '필수 검사가 안 끝난 PR은 파일 목록을 받지 않음')
  const all = exec(botNew, fx)
  assert.match(out(all), /검사: PR #901[\s\S]*검사: PR #902/, '예약·수동 실행(대상 없음)은 열린 PR 전체를 본다')
  assert.doesNotMatch(all.calls, /FAIL GET .*\/files/, '전체를 볼 때도 검사 대기 PR은 파일 조회 생략')
  console.log('7 API 한도: 대상 PR만 조회·검사 대기 PR 파일 조회 생략·예약 실행은 전체 통과')
}

// 8 다시 확인 타이머(codex-wait-timer): 깨우기 호출이 한도·일시 오류로 실패해도 정해진 횟수까지 다시 부른다(2026-11-26 #1092: 05:37 403 → 재시도 없어 병합 정지). 영구 오류는 바로 실패.
{
  const w = wf('codex-wait-timer')
  const run = step(w, 'wait', '기다렸다가 봇 병합 부르기').run
  const dir = mkdtempSync(join(tmpdir(), 'cwt-'))
  writeFileSync(join(dir, 'sleep'), '#!/bin/sh\nexit 0\n'); chmodSync(join(dir, 'sleep'), 0o755)   // 대기는 건너뜀
  const gh = (mode) => `#!/bin/sh
n=$(cat "$CNT" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$CNT"
case "$MODE" in
  ok) exit 0 ;;
  rl2) [ "$n" -lt 3 ] && { echo "HTTP 403: API rate limit exceeded for installation" >&2; exit 1; }; exit 0 ;;
  e502) [ "$n" -lt 2 ] && { echo "HTTP 502: Bad Gateway" >&2; exit 1; }; exit 0 ;;
  perm) echo "HTTP 403: Resource not accessible by integration" >&2; exit 1 ;;
  nf) echo "HTTP 404: workflow bot-pr-automerge.yml not found" >&2; exit 1 ;;
  always) echo "HTTP 403: API rate limit exceeded for installation" >&2; exit 1 ;;
esac
`
  const go = (mode) => { const cnt = join(dir, `cnt-${mode}`); writeFileSync(cnt, '0'); writeFileSync(join(dir, 'gh'), gh(mode)); chmodSync(join(dir, 'gh'), 0o755)
    const r = spawnSync('bash', ['-c', run], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, MODE: mode, CNT: cnt, REPO, MINUTES: '6', RETRY_WAIT: '0' } })
    return { code: r.status, calls: Number(readFileSync(cnt, 'utf8').trim()), out: r.stdout + r.stderr } }
  let o = go('ok'); assert.deepEqual([o.code, o.calls], [0, 1], '첫 호출 성공은 한 번만')
  o = go('rl2'); assert.deepEqual([o.code, o.calls], [0, 3], '한도(403 rate limit)는 다시 불러 3번째에 성공')
  o = go('e502'); assert.deepEqual([o.code, o.calls], [0, 2], '5xx 일시 오류도 다시 부름')
  o = go('perm'); assert.deepEqual([o.code, o.calls], [1, 1], '권한 오류(403, 한도 아님)는 영구 — 재시도 없이 실패')
  assert.match(o.out, /일시 오류가 아니라 재시도하지 않음/)
  o = go('nf'); assert.deepEqual([o.code, o.calls], [1, 1], '없는 워크플로(404)도 영구 — 재시도 없이 실패')
  o = go('always'); assert.deepEqual([o.code, o.calls], [1, 6], '한도가 계속되면 6번까지만 부르고 실패(무제한 재시도 없음)')
  assert.match(o.out, /6회 안에 못 함/)
  assert.equal(w.jobs.wait['timeout-minutes'], 60, '기다림 35분 + 재시도 20분이 제한 시간 안에 들어감')
  console.log('8 타이머 재시도: 한도·5xx는 6회까지 다시 부름, 권한·404는 바로 실패, 무제한 재시도 없음')
}
console.log('automerge-recovery.test.mjs: 전부 통과')
