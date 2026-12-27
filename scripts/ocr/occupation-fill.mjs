// 공고 저장 뒤 직업분류 채우기 — 직업분류의 최종 판정 권한은 AI(read-occupation-ai.mjs) 한 곳이다(Lee 2026-12-09, 등록 경로와 무관).
// 수집 공고는 받는 곳(api/intake)이 같은 모듈로 판정한다. 웹(고용주 작성)·관리자 입력은 키워드 결과를 저장하지 않고(안내 표시만),
// 코드가 비어 저장된 공고를 이 단계가 같은 AI 모듈로 한 번 채운다. 이미 코드가 있는 공고는 건드리지 않는다(AI·사람이 정한 코드를 바꾸지 않음, 일괄 재분류 없음).
// 대상: 직업 코드가 없고 관리자 숨김이 아닌 공고 중 자동 처리 기준 시각 이후(autoScope, 기존 공고 보호 — 다른 자동 단계와 같은 한 줄). 같은 원문으로 '분류 불가'였으면 다시 하지 않는다.
// AI를 못 부르면(열쇠 없음·한도·장애) 판정하지 않고 건너뛴다 — 오류를 '분류 불가'로 기록하지 않아 다음 실행에서 다시 한다. 키워드로 대신 확정하지 않는다.
// 기록: 코드·근거는 ingest_job 한 입구(경로 이름은 공고 origin을 따름), 판정 기록은 ocr_check.occupation_ai(판정 칸 쓰기 입구).
// 필요 환경변수: SUPABASE_DB_URL, ANTHROPIC_API_KEY
import pg from 'pg'
import { storedPhotoClass } from '../../src/lib/photoClass.mjs'
import { pathToFileURL } from 'node:url'
import { OCCUPATION_READ_VERSION, readOccupationByAi, readPhotoClassByAi } from './read-occupation-ai.mjs'
import { asResultWriter } from './ocr-check-write.mjs'
import { intakeAskedSql } from './fill-scope.mjs'
import { NO_LIMITS, openLimits } from './ai-limits.mjs'

// 같은 글에서 나온 지점별 공고는 지점 주소·연락 줄 때문에 원문(source_text)이 조금씩 달라도 화면 본문(description, 모집 업무)은 같다 —
// 결과 공유 기준은 제목|본문이다(2026-12-10: 원문 전체 지문만 보던 때 #7545가 같은 글의 #7543·#7544와 다른 코드를 받음). 판정 기록(src_hash)은 그대로 원문 지문.
const GRP_SQL = `md5(coalesce(title, '') || '|' || coalesce(description, ''))`
const hasEvidence = (text, evidence) => !!evidence && String(text).toLowerCase().includes(String(evidence).toLowerCase())
const CHANNEL = { crawler: 'crawler_other', employer: 'employer' }  // 그 밖(관리자 등)은 admin

/** 대상 공고(코드 없음) 조회 — scope는 자동 처리 범위 SQL 조건 한 줄(auto-cutoff.autoScope). */
export async function pendingRows(client, scope) {
  const { rows } = await client.query(`
    select id, origin, title, coalesce(nullif(source_text, ''), description, '') as text, images,
           md5(coalesce(title, '') || '|' || coalesce(nullif(source_text, ''), description, '')) as src_hash,
           ${GRP_SQL} as grp, coalesce(description, '') as body,
           ocr_check->'occupation_ai'->>'src_hash' as tried, ${intakeAskedSql('local_jobs', 'occupation')} as intake_tried
    from public.local_jobs
    where occupation_code is null and not admin_hidden and ${scope}
    order by id`)
  // 같은 원문을 이 단계가 이미 판정했거나(tried) 받는 곳이 저장 전에 같은 원문으로 물어 '분류 불가'였으면(intake_tried) 다시 묻지 않는다.
  return rows.filter((r) => String(r.text).trim() && r.tried !== r.src_hash && r.intake_tried !== r.src_hash)
}

/** 한 건 판정·기록. 반환: 'set' | 'none' | 'error'. read는 시험에서 바꿔 넣는다. */
export async function fillOne(client, job, read = readOccupationByAi) {
  let got
  try { got = await read({ title: job.title, text: job.text }) }
  catch (e) { console.log(`#${job.id} 직업분류 AI 못 부름(${String(e.message).slice(0, 60)}) — 다음 실행에 다시`); return 'error' }
  // v = 판독기 판(지시문 지문) — 같은 판으로 정한 결과만 다른 공고가 재사용한다(fillOccupations). 판이 바뀐 뒤 예전 판독의 잘못된 코드가 새 공고로 퍼지지 않게(2026-12-16 ATINO).
  const record = { src_hash: job.src_hash, v: OCCUPATION_READ_VERSION, at: new Date().toISOString(), result: got.reason, calls: got.calls, tokens_in: got.tokens_in, tokens_out: got.tokens_out }
  // 코드 쓰기와 판정 기록을 한 트랜잭션으로, 후처리 자기 쓰기 표지를 걸고(DB 신호가 이 작업을 다시 부르지 않게)
  await asResultWriter(client, async () => {
    if (got.code && got.evidence) {
      const payload = { channel: CHANNEL[job.origin] ?? 'admin', job_id: job.id, refresh: true, update_fields: ['occupation_code', 'occupation_evidence'],
        source_text: job.text, images: job.images, occupation_code: got.code, occupation_evidence: got.evidence }
      const w = await client.query('select public.ingest_job($1::jsonb) as job_id', [JSON.stringify(payload)])
      if (Number(w.rows[0]?.job_id) !== Number(job.id)) throw new Error('ingest_job returned wrong id')
    }
    await client.query('select public.job_judgment_write($1, $2::jsonb)', [job.id, JSON.stringify({ merge: { occupation_ai: record } })])
    // 같은 AI 호출이 읽은 사진 분류(근무환경·생산 제품)도 함께 저장 — 이미 분류된 줄은 덮어쓰지 않는다(대표 2026-12-14).
    if (got.photo_class && (!got.photo_class.evidence || hasEvidence(job.text, got.photo_class.evidence))) await client.query('select public.job_judgment_write($1, $2::jsonb)', [job.id, JSON.stringify({ photo_class: storedPhotoClass(got.photo_class), only_if_no_photo_class: true })])
  })
  console.log(`#${job.id} 직업분류 AI: ${got.reason} ${got.code || '-'} (호출 ${got.calls}번·토큰 ${got.tokens_in}/${got.tokens_out})`)
  return got.code && got.evidence ? 'set' : 'none'
}

/** 사진 분류 채우기(대표 2026-12-14 "기존 공고도 같은 체계로"): 직업코드는 있는데 사진 분류(photo_class)가 비어 있는 공고를 같은 AI 모듈(read-occupation-ai.mjs)로 한 번 채운다.
 *  같은 글(제목|본문이 같은 지점별 공고)은 한 번만 읽고 결과를 공유한다. AI를 못 부르면 칸을 비워 두고 다음 실행에 다시(분류 불가로 기록하지 않음, 낱말 규칙으로 대신 채우지 않음).
 *  원문에 근거가 없으면 env·product가 null인 '미확인'으로 저장한다(다시 부르지 않음). 이미 분류된 줄은 덮어쓰지 않는다. */
export async function fillPhotoClasses(client, scope, read = readPhotoClassByAi, limits = NO_LIMITS) {
  const { rows } = await client.query(`
    with targets as (
      select id, title, coalesce(nullif(source_text, ''), description, '') as text
      from public.local_jobs
      where photo_class is null and occupation_code is not null and not admin_hidden and ${scope}
    ), known as (
      select distinct on (source_text) source_text, photo_class
      from public.local_jobs
      where photo_class is not null and not admin_hidden and source_text in (select text from targets)
      order by source_text, id
    )
    select t.*, k.photo_class as previous from targets t left join known k on k.source_text = t.text order by t.id`)
  const count = { set: 0, shared: 0, error: 0, skipped: 0 }
  const shared = new Map()
  for (const job of rows) {
    if (!String(job.text).trim()) { count.skipped++; continue }
    const key = job.text
    if (shared.has(key) && !shared.get(key)) { count.error++; continue }
    let got = job.previous ? { photo_class: job.previous } : shared.get(key)
    if (got) count.shared++
    else {
      if (!(await limits.allow(job.id, 'photo-class', key))) continue
      try { got = await read({ title: job.title, text: job.text }) }
      catch (e) { shared.set(key, null); await limits.fail(job.id, 'photo-class', key, e); console.log(`#${job.id} 사진 분류 AI 못 부름(${String(e.message).slice(0, 60)}) — 다음 실행에 다시`); count.error++; continue }
      shared.set(key, got)
    }
    // 같은 글이어도 근거 구절이 이 공고 원문에 없으면 이 공고는 미확인으로(근거 없는 분류 금지)
    const pc = got.photo_class
    const ok = !pc.evidence || hasEvidence(job.text, pc.evidence)
    const value = ok ? pc : { env: null, product: null, evidence: null, v: pc.v }
    const w = await client.query('select public.job_judgment_write($1, $2::jsonb) as n', [job.id, JSON.stringify({ photo_class: storedPhotoClass(value), only_if_no_photo_class: true })])
    if (w.rows[0]?.n) { count.set++; console.log(`#${job.id} 사진 분류: ${value.env ?? '-'} / ${value.product ?? '-'}`) }
  }
  console.log(`사진 분류 채우기: 저장 ${count.set} · 같은 글 결과 재사용 ${count.shared} · 못 부름 ${count.error} · 원문 없음 ${count.skipped}`)
  return count
}

/** 같은 원문(제목|본문 전체가 같아 모집 업무도 같음)은 AI 판독을 한 번만 하고 결과를 공유한다 — 같은 글의 지점별 공고가 서로 다른 코드로 갈리지 않게(Lee 2026-12-09, Jollibee #7543·#7544·#7545).
 *  ① 같은 원문을 이 AI 판독이 같은 판독기 판(v)으로 정해 기록한 공고(ocr_check.occupation_ai: 같은 src_hash·결과 ok·같은 v)의 코드·근거만 재사용한다 — 판이 다르거나 없는 예전 기록은 퍼뜨리지 않는다 — 예전 키워드·사람이 넣은 코드(기록 없음)는 다른 공고로 퍼뜨리지 않는다.
 *  ② 이번 실행에서 먼저 읽은 결과는 같은 원문 공고가 재사용한다. 오류는 공유하지 않는다. */
export async function fillOccupations(client, scope, read = readOccupationByAi, limits = NO_LIMITS) {
  const count = { set: 0, none: 0, error: 0 }
  const stats = { asked: 0, reused: 0, api: 0, tokens_in: 0, tokens_out: 0 }  // asked = 원문 판독 횟수, api = 실제 AI API 호출 수(판독 1번 = 큰 묶음·세부 코드 2번 호출)
  const jobs = await pendingRows(client, scope)
  const shared = new Map()
  const grpOf = (j) => (j.body && j.body.trim() ? j.grp : null)
  if (jobs.length) {
    // 같은 원문(전체 지문, 기존 기준) 또는 같은 글의 지점(제목|본문 묶음)으로 AI가 이미 정해 기록한 공고의 코드·근거(둘 다 이 AI 판독이 정한 것만 — 기록 없는 예전 코드는 안 퍼짐).
    const { rows } = await client.query(`
      select distinct on (h) md5(coalesce(title, '') || '|' || coalesce(nullif(source_text, ''), description, '')) as h, ${GRP_SQL} as g, occupation_code, occupation_evidence
      from public.local_jobs
      where occupation_code is not null and occupation_evidence is not null
        and ocr_check->'occupation_ai'->>'result' = 'ok'
        and ocr_check->'occupation_ai'->>'v' = $3
        and ((ocr_check->'occupation_ai'->>'src_hash' = md5(coalesce(title, '') || '|' || coalesce(nullif(source_text, ''), description, ''))
              and md5(coalesce(title, '') || '|' || coalesce(nullif(source_text, ''), description, '')) = any($1::text[]))
             or (coalesce(description, '') <> '' and ${GRP_SQL} = any($2::text[])))
      order by h, id`, [[...new Set(jobs.map((j) => j.src_hash))], [...new Set(jobs.map(grpOf).filter(Boolean))], OCCUPATION_READ_VERSION])
    for (const r of rows) {
      if (!r.occupation_code || !r.occupation_evidence) continue
      const got = { code: r.occupation_code, evidence: r.occupation_evidence, reason: 'shared', calls: 0, tokens_in: 0, tokens_out: 0 }
      shared.set(r.h, got)
      if (r.g && !shared.has(r.g)) shared.set(r.g, got)
    }
  }
  for (const job of jobs) {
    const grp = grpOf(job)
    const hit = shared.get(job.src_hash) ?? (grp ? shared.get(grp) : undefined)
    // 공유 결과의 근거 구절이 이 공고 원문에도 있을 때만 재사용(DB 공개 게이트와 같은 기준) — 아니면 이 공고 원문을 AI가 직접 읽는다.
    // 이번 실행에서 같은 원문(전체 지문이 같음)을 읽어 '분류 불가'로 답한 결과도 그대로 쓴다 — 같은 글을 지점마다 다시 물어 결과가 갈리지 않게(2026-12-16 Jollibee 7802·7803·7805: 같은 원문을 3번 물음).
    const sameNone = hit && !hit.code && !hit.evidence && hit.src_hash === job.src_hash
    const reuse = hit && (sameNone || hasEvidence(job.text, hit.evidence)) ? hit : null
    if (reuse) stats.reused++
    else if (!(await limits.allow(job.id, 'occupation', job.src_hash))) continue
    const once = reuse ? async () => reuse : async (x) => { stats.asked++; const got = await read(x).catch(async (e) => { await limits.fail(job.id, 'occupation', job.src_hash, e); throw e }); stats.api += got.calls ?? 0; stats.tokens_in += got.tokens_in ?? 0; stats.tokens_out += got.tokens_out ?? 0; const kept = { ...got, src_hash: job.src_hash }; shared.set(job.src_hash, kept); if (grp && (got.code || !shared.has(grp))) shared.set(grp, kept); return got }
    count[await fillOne(client, job, once)]++
  }
  console.log(`직업분류 채우기: 정함 ${count.set} · 분류 불가 ${count.none} · 못 부름 ${count.error} · AI 판독 ${stats.asked}번(API 호출 ${stats.api}번·토큰 ${stats.tokens_in}/${stats.tokens_out}) · 같은 글 결과 재사용 ${stats.reused}번(API 호출 0번)`)
  return count
}

/** 같은 글의 지점별 공고가 서로 다른 AI 코드를 가진 경우(결과 공유가 생기기 전에 각각 읽은 공고)의 맞춤 — 기존 재처리 경로(이 단계) 안에서 한다.
 *  대상: 같은 제목|본문 묶음 안에서 AI가 정한 코드(occupation_ai 기록 있음)가 둘 이상으로 갈린 묶음만. 사람·관리자가 정한 코드(AI 기록 없음)는 건드리지 않는다.
 *  묶음마다 화면 본문(지점 주소가 섞이지 않은 모집 업무)을 AI가 한 번만 읽어 그 결과를 다른 코드를 가진 지점에 같은 입구(ingest_job)로 쓴다 — 어느 코드가 맞는지는 원문 판독이 정하며 우리가 고르지 않는다.
 *  AI를 못 부르거나 분류 불가·근거 구절이 지점 원문에 없으면 그 묶음은 그대로 두고 다음 실행에 다시. */
export async function alignSiblingCodes(client, scope, read = readOccupationByAi, limits = NO_LIMITS) {
  const { rows } = await client.query(`
    select id, origin, title, coalesce(nullif(source_text, ''), description, '') as text, coalesce(description, '') as body, images, occupation_code,
           ${GRP_SQL} as grp, md5(coalesce(title, '') || '|' || coalesce(nullif(source_text, ''), description, '')) as src_hash,
           ocr_check->'occupation_align'->>'grp' as align_tried
    from public.local_jobs
    where origin = 'crawler' and not admin_hidden and ${scope} and occupation_code is not null
      and ocr_check->'occupation_ai'->>'result' = 'ok' and coalesce(description, '') <> ''
    order by id`)
  const groups = new Map()
  for (const r of rows) groups.set(r.grp, [...(groups.get(r.grp) ?? []), r])
  const out = { groups: 0, changed: 0, asked: 0, skipped: 0, api: 0, shared: 0 }  // asked = 묶음 판독 횟수, api = 실제 AI API 호출 수, shared = 그 판독 결과를 받은 공고 수
  for (const members of groups.values()) {
    if (new Set(members.map((m) => m.occupation_code)).size < 2) continue
    if (members.every((m) => m.align_tried === m.grp)) continue  // 같은 묶음을 AI가 이미 읽고도 못 정했으면 다시 부르지 않는다(묶음의 본문이 바뀌면 grp가 달라져 다시)
    out.groups++
    if (!(await limits.allow(members[0].id, 'occupation-align', members[0].grp))) { out.skipped++; continue }
    let got
    try { got = await read({ title: members[0].title, text: members[0].body }); out.asked++; out.api += got.calls ?? 0 }
    catch (e) { await limits.fail(members[0].id, 'occupation-align', members[0].grp, e); console.log(`직업분류 맞춤: ${members.map((m) => '#' + m.id).join('·')} AI 못 부름(${String(e.message).slice(0, 60)}) — 다음 실행에 다시`); out.skipped++; continue }
    if (!got.code || !got.evidence) {
      console.log(`직업분류 맞춤: ${members.map((m) => '#' + m.id).join('·')} 분류 불가(${got.reason}) — 그대로 둠`); out.skipped++
      for (const m of members) await client.query('select public.job_judgment_write($1, $2::jsonb)', [m.id, JSON.stringify({ merge: { occupation_align: { grp: m.grp, at: new Date().toISOString(), result: got.reason } } })])
      continue
    }
    for (const m of members) {
      if (m.occupation_code === got.code) continue
      if (!hasEvidence(m.text, got.evidence)) { console.log(`직업분류 맞춤: #${m.id} 근거 구절이 이 공고 원문에 없음 — 그대로 둠`); out.skipped++; continue }
      await fillOne(client, m, async () => ({ ...got, calls: 0, tokens_in: 0, tokens_out: 0 }))
      out.changed++
      out.shared++
    }
  }
  console.log(`직업분류 맞춤: 갈린 묶음 ${out.groups} · 코드 바꿈 ${out.changed} · AI 판독 ${out.asked}번(API 호출 ${out.api}번) · 같은 판독 결과로 고친 공고 ${out.shared}건(API 호출 0번) · 그대로 둠 ${out.skipped}`)
  return out
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { SUPABASE_DB_URL } = process.env
  if (!SUPABASE_DB_URL) { console.error('SUPABASE_DB_URL 필요'); process.exit(1) }
  const { autoScope } = await import('../ops/auto-cutoff.mjs')
  const client = new pg.Client({ connectionString: SUPABASE_DB_URL })
  await client.connect()
  const limits = openLimits(client)   // 1회 건수·실패 횟수 상한(대표 2026-12-27)
  try { await fillOccupations(client, autoScope(), undefined, limits); await fillPhotoClasses(client, autoScope(), undefined, limits); await alignSiblingCodes(client, autoScope(), undefined, limits); limits.report('직업분류·사진 분류') } finally { await client.end() }
}
