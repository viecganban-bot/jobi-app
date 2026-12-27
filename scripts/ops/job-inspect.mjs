// 공고 1개 자동 검사표 실행기(2026-10-25 Lee 결정). job-ocr-check.yml에서 OCR 대조·상세요강 만들기 뒤에 실행.
// 공고 내용이나 검사 규칙이 바뀐 공고만 다시 검사하고, 결과가 바뀌면 이슈 "공고 검사표"에 쉬운 말로 남긴다(Lee에게 메일·앱 알림).
// 결과는 local_jobs.ocr_check.inspect에 저장. 크롤링 시작 조건: 새 공고 연속 10개 통과("연속 통과 N/10").
// 필요 환경변수: SUPABASE_DB_URL, (알림용) GH_TOKEN·REPO
import pg from 'pg'
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { inspectJob, inspectReport, publishDecision, INSPECT_KEYS, INFO_ONLY, SCREEN_WAIT } from '../../src/lib/jobInspect.ts'
import { inspectInput } from '../../src/lib/jobInspectInput.ts'
import { auditTakedown } from '../../src/lib/screenAudit.ts'
import { afterCutoff } from './auto-cutoff.mjs'
import { settledSql, canSkipRecord, holdSql, OTHER_RULE_HOLD } from './inspect-scope.mjs'
import { INSPECT_RECORD_SQL, CLEAR_OCR_HOLD_SQL } from './job-inspect-write.mjs'
import { SCREEN_CANDIDATES } from './screen-collect.mjs'
import { photoSource } from '../../src/lib/logoLookup.ts'
import { assembleBrands } from '../../src/lib/brandRows.ts'

const { SUPABASE_DB_URL, GH_TOKEN, REPO } = process.env
if (!SUPABASE_DB_URL) { console.error('SUPABASE_DB_URL 필요'); process.exit(1) }
const RULES = ['jobInspect.ts', 'jobDetailSections.ts', 'jobDescriptionBuild.ts', 'jobDetailFill.ts', 'logoLookup.ts', 'companyLogo.ts'].map((f) => readFileSync(new URL(`../../src/lib/${f}`, import.meta.url), 'utf8')).join('\n')
const VERSION = 'inspect-v1:' + createHash('md5').update(RULES).digest('hex').slice(0, 8)
const STREAK_GOAL = 10
// 2026-12-09 구조 정상화: 새 공고 실행은 아직 정리되지 않은 공고만 검사하고, 이미 통과·공개된 공고의 전체 재검사와 '대상 밖 읽기 전용 검사'(기존 공고 전부)는
// 규칙 코드가 바뀐 실행(push, INSPECT_FULL=1)과 하루 한 번 안전망(베트남 05시 = UTC 22시대 첫 실행들)에만 한다 — 새 공고 실행 시간이 기존 공고 수에 비례하지 않게.
// 정리된 공고 = 검사 기록 버전·내용 지문이 지금과 같고, 통과(ok)·공개 중·검사 보류 아님. 그 밖의 공고(새 공고·실패·보류·내용 바뀜·규칙 바뀜)는 매번 본다.
const FULL = process.env.INSPECT_FULL === '1' || new Date().getUTCHours() === 22

const client = new pg.Client({ connectionString: SUPABASE_DB_URL })
await client.connect()
const reports = []
try {
  // 규정 = 검사(2026-11-01): 규정 표가 가리키는 검사표 항목이 실제로 있는지 매번 확인. 없으면 실패(빨간불).
  const refs = await client.query(`select rule_key, ref from public.job_posting_rules, unnest(coalesce(check_ref, '{}')) as ref where ref like 'inspect:%'`).then((r) => r.rows, () => [])
  const missing = refs.filter((r) => !INSPECT_KEYS.includes(r.ref.slice(8)))
  if (missing.length) { console.error('::error::규정이 가리키는 검사표 항목 없음: ' + missing.map((m) => `${m.rule_key}→${m.ref}`).join(', ')); process.exitCode = 3 }

  // 대표 사진·로고 출처(Lee 2026-11-07): 화면과 같은 브랜드 목록
  const brands = assembleBrands(
    (await client.query(`select id,name,slug,category,domain,logo_url,initial,color,active,featured from public.job_brands where active`)).rows,
    (await client.query(`select brand_id,alias,is_primary from public.job_brand_aliases where active`)).rows)
  const selectJobs = (where) => client.query(`
    select public.job_inspect_content_hash(j) as content_hash,
           -- 공개를 다시 시도할 자격: 검사 대기·OCR 내림 표지, 검사 실패로 내린 공고, 검사 통과 뒤 다른 공개 규정이 막은 수집 공고(감사 F7) — inspect-scope.mjs holdSql 한 곳
           ${holdSql} as hold,
           j.origin, j.application_deadline, j.employment_type, j.work_period, j.id, j.title, j.contact_name, j.company, j.salary, j.employer_phone, j.contact_zalo, j.location, j.description, j.source_text,
           j.category, j.occupation_code, j.active, j.admin_hidden, j.shuttle_bus, j.dormitory, j.meal_provided,
           j.age_requirement, j.gender_requirement, j.education, j.preference, j.num_hires, j.language_requirement, j.required_documents, j.hours, j.work_days,
           coalesce(jsonb_array_length(case when jsonb_typeof(j.images) = 'array' then j.images end), 0) as image_count,
           j.ocr_check->>'status' as ocr_status,
           j.image_url, j.images, j.company_domain, j.logo_lookup->>'result' as logo_result, j.created_at,
           coalesce(j.ocr_check->'detail_fill'->'unclassified', '[]'::jsonb) as unclassified,
           coalesce(j.ocr_check->'detail_fill'->'still_missing', '[]'::jsonb) as still_missing,
           j.ocr_check->'inspect' as prev, j.ocr_check->'screen_audit' as screen_audit,
           coalesce((select array_agg(w.raw_address) from public.job_work_locations w where w.job_id = j.id), '{}') as addresses,
           -- 2026-11-07 수평 전개(#5599): 화면(src/lib/jobCoords.ts precise·mapR1 locationPoints)과 같은 기준.
           -- 정확한 위치 = 핀 종류 exact + 확인됨(location_verified). 좌표만 있다고 정확한 위치가 아니다(대략 위치에도 좌표가 있음, 10-28 핀 무조건).
           coalesce((select case when bool_or(w.point_kind = 'exact' and w.location_verified) then 'exact'
                        when bool_or(w.point_kind = 'gate') then 'gate'
                        when bool_or(w.point_kind in ('exact','area') and w.lat is not null) then 'area' end
              from public.job_work_locations w where w.job_id = j.id)
           , (select s.result->>'kind' from public.map_r1_location_jobs s where s.job_id = j.id and s.result->>'kind' in ('gate','area'))) as pin,
           (select u.reason from public.map_r1_unlocated u where u.job_id = j.id) as unlocated_reason
    from public.local_jobs j
    where ${where}
    order by j.id`).then((r) => r.rows)
  // 자동 작업 대상: 수집·관리자 공고 중 기준 시각 이후(Lee 2026-11-01: 기존 공고는 건드리지 않는다)
  // 승인 대기 짝 변경(supabase/pending/20261113000000_inspect_gate_employer_legacy.sql, #728 R2 A4): DB가 공개 시작을 막아 inspect_hold를 건 고용주·legacy 공고도 검사 대상.
  // hold가 걸린 것만 — 고용주가 직접 내린 공고(hold 없음)는 검사기가 다시 올리지 않는다(publishDecision은 hold가 있는 공고만 공개).
  const SCOPE = `((j.origin in ('crawler','admin') and ${afterCutoff('j')}) or (j.origin in ('employer','legacy') and coalesce(j.ocr_check->>'inspect_hold', '') = 'true'))`
  const t0 = Date.now()
  const rows = await selectJobs(FULL ? SCOPE : `${SCOPE} and not ${settledSql(VERSION)}`)
  console.log(`검사 대상 ${rows.length}건 (${FULL ? '전체 범위 — 규칙 변경·하루 안전망' : '정리 안 된 공고만'}) · 고르는 데 ${Date.now() - t0}ms`)
  if (!FULL) {
    // 정리 안 된 이유별 건수(기존 로그에 한 줄만 더함): 왜 매번 같은 공고가 고르는 단계에 남는지 운영 로그에서 바로 보이게.
    const why = {}
    for (const job of rows) {
      const k = !job.prev ? '검사 기록 없음' : job.prev.version !== VERSION ? '규칙 버전 다름' : job.prev.content_hash !== job.content_hash ? '내용 지문 바뀜'
        : job.active ? '공개 중인데 보류 표지 남음' : job.admin_hidden ? '관리자 숨김(정리 조건 불일치)' : '비공개(검사 보류·공개 대기)'
      why[k] = (why[k] ?? 0) + 1
    }
    console.log('정리 안 된 이유: ' + (Object.entries(why).map(([k, n]) => `${k} ${n}건`).join(' · ') || '없음'))
  }
  let skippedSame = 0, rechecked = 0
  const toInput = (job) => ({
    ...inspectInput(job),   // 공고 줄 → 검사표 입력(받는 곳과 같은 식, src/lib/jobInspectInput.ts)
    photo: photoSource({ company: job.company ?? '', title: job.title ?? '', imageUrl: job.image_url ?? undefined, companyDomain: job.company_domain ?? undefined,
      images: Array.isArray(job.images) ? job.images.map((x) => (typeof x === 'string' ? x : x?.url ?? x?.path ?? '')).filter(Boolean) : undefined,
      lookupResult: job.logo_result, createdAt: job.created_at instanceof Date ? job.created_at.toISOString() : job.created_at }, brands),
    screen: screenState(job),
  })
  // 화면 대조(#646): 같은 내용 지문의 기록만 쓴다. 비공개 공고는 대조 전이면 대기, 이미 공개 중이면 공개 유지(대조 기록 없음).
  function screenState(job) {
    const a = job.screen_audit
    if (a && a.content_hash === job.content_hash) {
      const sure = (a.findings ?? []).filter((f) => f.sure)
      return sure.length ? { state: 'fail', detail: sure.slice(0, 3).map((f) => `[${f.device}] ${f.detail}`).join(' / ') }
        : { state: 'ok', unsure: (a.findings ?? []).length }
    }
    return { state: job.active ? 'none' : 'pending' }
  }
  for (const job of rows) {
    // Do not retroactively withdraw postings that were already public when this
    // new check first ran. Persist the rollout mode; new/held postings stay strict.
    const requiredFieldsEnforced = job.prev?.required_fields_enforced ?? !job.active
    const input = toInput(job)
    const r0 = inspectJob(input)
    // 공개 여부(public 항목)는 검사 결과가 아니라 이 판정의 결과다. 나머지 항목이 전부 통과해야 공개할 수 있다.
    // 공개 뒤 화면 감사(#1503 5-2): 받는 곳이 공개한 공고가 전화번호 노출·상세 화면 안 뜸으로 확정됐을 때만 내린다(screenAudit.auditTakedown) — 그 밖의 확정 오류·예전 경로 공고는 기존대로 알리기만
    const d = auditTakedown(publishDecision(r0, { active: job.active, admin_hidden: job.admin_hidden, hold: job.hold, application_deadline: job.application_deadline }),
      { active: job.active, screen_after: job.prev?.screen_after, content_hash: job.content_hash, audit: job.screen_audit })
    const items = r0.items.map((i) => i.key !== 'public' ? i
      : { ...i, ok: d.active && !job.admin_hidden, detail: job.admin_hidden ? '관리자가 숨김' : d.active ? undefined : d.publishable ? '비공개' : '검사 실패로 비공개 보류' })
    const r = { ok: items.every((i) => i.ok || INFO_ONLY.includes(i.key)), items }
    const hash = createHash('md5').update(VERSION + JSON.stringify(r)).digest('hex')
    // 결과 지문이 같아도 공고 내용 지문이 바뀌었거나 공개 상태를 바꿔야 하면 반드시 다시 기록한다.
    if (canSkipRecord({ prevHash: job.prev?.hash, hash, prevContent: job.prev?.content_hash, content: job.content_hash, decidedActive: d.active, active: job.active, hold: job.hold, adminHidden: !!job.admin_hidden })) { skippedSame++; continue }
    rechecked++
    // 화면 대조만 남은 비공개 공고 = 대조 대상(detail-read.mjs SCREEN_CANDIDATES가 읽음)
    const screenWaitOnly = !d.publishable && !job.admin_hidden && r0.items.some((i) => i.key === 'screen' && i.detail === SCREEN_WAIT) &&
      publishDecision({ ...r0, items: r0.items.filter((i) => i.key !== 'screen') }, { active: job.active, admin_hidden: job.admin_hidden, hold: job.hold, application_deadline: job.application_deadline }).publishable
    const inspect = { version: VERSION, hash, content_hash: job.content_hash, required_fields_enforced: requiredFieldsEnforced, publishable: d.publishable, ok: r.ok, checked_at: new Date().toISOString(), items: r.items, ...(screenWaitOnly ? { screen_wait: true } : {}),
      ...(job.prev?.screen_after ? { screen_after: true } : {}) }   // 받는 곳이 공개한 공고 표시(공개 뒤 화면 감사 대상, screen-collect SCREEN_AFTER_PUBLISH) — 다시 검사해도 이어 간다
    // 고용주·legacy 공고는 검사 대기 표지(inspect_hold)가 범위 조건이라, 아직 공개 못 한 동안(화면 대조 대기 포함) 유지해야 다음 단계(화면 대조·재검사)에 닿는다.
    // 공개되거나 관리자가 숨기면 제거(소유자가 직접 내린 공고는 hold가 없어 애초에 범위 밖).
    const keepHold = ['employer', 'legacy'].includes(job.origin) && !d.active && !job.admin_hidden
    // 기록·OCR 내림 표지 삭제·거부 보정을 한 트랜잭션으로 묶는다: 첫 UPDATE가 잡은 행 잠금이 커밋까지 유지되므로 그 사이 OCR·관리자·소유자 쓰기는 기다렸다 새 상태에서 실행된다.
    let recorded
    await client.query('begin')
    try {
      recorded = await client.query(INSPECT_RECORD_SQL,
        [job.id, JSON.stringify(inspect), d.active, job.content_hash, keepHold, !!job.admin_hidden, job.active, job.ocr_status])
      if (recorded.rowCount === 1) {
        // 실제로 공개된 것이 확인된 뒤에만 OCR 내림 표지를 지운다(트리거가 거부하면 표지를 남겨 원인 수정 뒤 다시 공개되게).
        if (recorded.rows[0].active) await client.query(CLEAR_OCR_HOLD_SQL, [job.id])
        // 다른 공개 규정(R4·R7·R8 트리거)이 공개를 막았으면 기록도 실제 상태로 맞춘다.
        if (recorded.rows[0].active !== d.active) {
          const pub = items.find((i) => i.key === 'public')
          pub.ok = false; pub.detail = OTHER_RULE_HOLD
          r.ok = false
          const holdAgain = ['employer', 'legacy'].includes(job.origin) && !job.admin_hidden
          await client.query('select public.job_judgment_write($1, $2::jsonb)',   // 판정 칸 쓰기 입구(#1171 B단계)
            [job.id, JSON.stringify({ merge: { inspect: { ...inspect, ok: false, items }, ...(holdAgain ? { inspect_hold: true } : {}) } })])
        }
      }
      await client.query('commit')
    } catch (e) {
      await client.query('rollback')
      throw e
    }
    if (recorded.rowCount !== 1) {
      console.warn(`#${job.id} 검사 중 공고 내용 변경: 다음 실행에서 재검사`)
      continue
    }
    // 관리자가 숨긴 공고는 알림하지 않는다(Lee가 이미 뺀 공고). 화면 대조 대기만 남은 공고는 같은 실행에서 대조 뒤 다시 검사하므로 그때 알린다.
    // 결과·내용이 지난번과 같으면(검사 보류 공고는 공개 재시도로 매번 다시 기록된다) 같은 검사표를 또 알리지 않는다 — 2026-11-26 #237에 같은 검사표 113번.
    const sameAsLast = job.prev?.hash === hash && job.prev?.content_hash === job.content_hash
    if (!screenWaitOnly && !job.admin_hidden && !sameAsLast) reports.push(inspectReport({ id: job.id, title: job.title }, r))
    console.log(`#${job.id} ${r.ok ? '통과' : '문제 ' + r.items.filter((i) => !i.ok).length + '개'}`)
  }
  console.log(`검사표 기록: 다시 검사 ${rechecked}건 · 결과 같아 건너뜀 ${skippedSame}건`)
  // 연속 통과: 최근 공고부터(숨긴 공고 제외) 통과가 몇 개 이어지는지
  const { rows: recent } = await client.query(`
    select (ocr_check->'inspect'->>'ok')::boolean as ok from public.local_jobs
    where origin in ('crawler','admin') and not admin_hidden order by created_at desc, id desc limit 50`)
  let streak = 0
  for (const x of recent) { if (x.ok) streak++; else break }
  console.log(`연속 통과 ${streak}/${STREAK_GOAL}`)
  // 화면 대조 대상(#646): 화면 대조만 남은 비공개 공고 + 확정 오류로 막힌 지 3시간 지난 공고(화면 코드가 고쳐졌을 수 있어 다시 대조)
  const screenWait = Number((await client.query(`select count(*)::int as n from public.local_jobs j where ${SCREEN_CANDIDATES}`)).rows[0].n)
  console.log(`화면 대조 대기 ${screenWait}건`)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `screen_wait=${screenWait}\n`)
  // 읽기 전용 검사(Lee 2026-11-09): 자동 작업 대상 밖 공고(고용주 직접 등록·기준 시각 이전 등)에도 같은 검사(inspectJob)를 돌려 결과만 알린다.
  // DB에는 아무것도 쓰지 않는다 — 공고 내용·공개 상태·검사 기록 그대로, 과거 공고 자동 수정 없음. 관리자가 숨긴 공고는 제외.
  const outside = FULL ? await selectJobs(`not (${SCOPE}) and not j.admin_hidden`) : null
  const outsideBad = []
  for (const job of outside ?? []) {
    let bad
    // 읽기 전용 검사가 실패해도 위의 본 검사 결과에는 영향 없게(경고만, 다음 실행에 다시)
    try { bad = inspectJob(toInput(job)).items.filter((i) => i.key !== 'public' && !i.ok && !INFO_ONLY.includes(i.key)) }
    catch (e) { console.log(`::warning::#${job.id} 읽기 전용 검사 실패: ${e.message}`); continue }
    if (bad.length) outsideBad.push(`- #${job.id} (${job.origin ?? '?'}·${job.active ? '공개' : '비공개'}) ${String(job.title ?? '').slice(0, 50)}: ${bad.map((i) => i.label + (i.detail ? ` — ${i.detail}` : '')).join(' / ')}`)
  }
  if (FULL) console.log(`읽기 전용 검사(대상 밖) ${outside.length}건, 문제 있음 ${outsideBad.length}건`)
  else console.log('읽기 전용 검사(대상 밖) 건너뜀 — 새 공고 실행에서는 기존 공고를 다시 읽지 않는다(규칙 변경 실행·하루 안전망에서 함)')
  for (const line of outsideBad) console.log(line)
  const gh = (args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim()
  const title = '공고 검사표'
  const issue = () => gh(['issue', 'list', '--repo', REPO, '--state', 'open', '--search', `"${title}" in:title`, '--json', 'number', '--jq', '.[0].number // empty'])
  const post = (body) => { const num = issue(); if (num) gh(['issue', 'comment', num, '--repo', REPO, '--body', body]); else gh(['issue', 'create', '--repo', REPO, '--title', title, '--body', body]) }
  if (reports.length && GH_TOKEN && REPO) {
    post(`${reports.join('\n\n')}\n\n**연속 통과 ${streak}/${STREAK_GOAL}** ${streak >= STREAK_GOAL ? '— 크롤링 시작 조건 충족' : '(10개가 되면 크롤링 시작 조건 충족)'}`)
  }
  // 대상 밖 결과는 지난번 알림과 달라졌을 때만 남긴다(기록은 이슈 댓글로만 — DB에 쓰지 않음). 읽지 않은 실행(FULL 아님)은 알림 비교도 하지 않는다.
  if (FULL && GH_TOKEN && REPO) {
    const marker = '<!-- readonly-inspect'
    const digest = createHash('md5').update(VERSION + outsideBad.join('\n')).digest('hex').slice(0, 12)
    const num = issue()
    // 이슈가 없어서 처음 결과를 이슈 본문으로 만든 경우도 있으므로 본문 + 댓글을 순서대로 본다(Codex #593 지적).
    // 댓글 전체를 받으면 너무 커서 실패한다(2026-11-09 ENOBUFS) → 표시가 든 댓글 본문만 한 줄씩(JSON 글자) 받는다.
    const found = num ? gh(['api', `repos/${REPO}/issues/${num}/comments?per_page=100`, '--paginate', '--jq', `.[] | select(.body | contains("${marker}")) | .body | @json`]) : ''
    const issueBody = num ? gh(['api', `repos/${REPO}/issues/${num}`, '--jq', '.body // ""']) : ''
    const last = [issueBody, ...found.split('\n').filter(Boolean).map((l) => JSON.parse(l))].filter((b) => b.includes(marker)).at(-1) ?? ''
    if (!last.includes(digest) && (outsideBad.length || last)) {
      post(`**읽기 전용 검사 — 자동 작업 대상 밖 공고(고용주 직접 등록·기준 시각 이전 등) ${outside.length}건 중 문제 ${outsideBad.length}건**\n` +
        `공고 내용·공개 상태는 바꾸지 않았습니다(표시만). 공개 판정은 기존대로입니다.\n\n${outsideBad.join('\n') || '문제 없음'}\n\n${marker} ${digest} -->`)
    }
  }
} finally {
  await client.end()
}
