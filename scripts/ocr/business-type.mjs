// 업종으로 큰 분류 정하기 실행기 — Lee 2026-11-01 (#5247 Wallace). 규칙: src/lib/businessType.ts
// 대상: 기준 시각 이후 수집 공고 중 직업 코드가 없는 공고, 또는 업종 종류(kind) 기록 없이 코드 5가 된 공고(관리자 숨김 제외). 같은 원문으로 이미 시도했으면 다시 하지 않는다.
// 기록: 직업 코드·근거는 ingest_job 한 입구로, 판단 출처(이름/검색 URL·인용문)는 ocr_check.business_type에.
// 순서(Lee 2026-11-08): ① 업체 이름 → ② 위치 확인이 저장해 둔 Google 결과의 장소 종류(새 Google 검색 없음) → ③ Google이 장소를 모를 때만 AI 인터넷 검색.
// 같은 글의 지점(원문·회사가 같은 수집 공고)은 한 판정을 함께 쓴다(2026-12-16 Jollibee): 이미 정한 지점이 있으면 ②③을 부르지 않고, 이번 실행에서 뒤 지점이 정하면 앞 지점에도 쓴다.
// 필요 환경변수: SUPABASE_DB_URL (검색에는 ANTHROPIC_API_KEY — 없으면 이름·Google 단계만)
import pg from 'pg'
import { createHash } from 'node:crypto'
import { businessFromName, businessFromGoogle, businessFromSibling, buildWebPrompt, guardWebAnswer, parseWebResponse, streetOf, WEB_PROMPT_VERSION, businessAttempt } from '../../src/lib/businessType.ts'
import { cachedGooglePlace } from '../../src/lib/logoLookup.ts'
import { withinOriginalProvince } from '../../src/lib/administrativeArea.ts'
import { autoScope } from '../ops/auto-cutoff.mjs'
import { assignRepresentativeImages } from './assign-image.mjs'
import { asResultWriter } from './ocr-check-write.mjs'
import { openLimits } from './ai-limits.mjs'

const { SUPABASE_DB_URL, ANTHROPIC_API_KEY } = process.env
const MODEL = process.env.BUSINESS_AI_MODEL || 'claude-sonnet-5-5'  // 인터넷 검색 판정은 Haiku 비교 시험을 안 했으므로 그대로(PR #546은 칸·복리후생만 시험)
// Google 단계를 붙인 판(2026-11-08). 이미 시도한 공고도 이 단계로 한 번 다시 본다. 이 단계 규칙을 바꾸면 올린다.
const GOOGLE_STEP_VERSION = 'google-types-v1'
if (!SUPABASE_DB_URL) { console.error('SUPABASE_DB_URL 필요'); process.exit(1) }

async function webLookup(job) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, max_tokens: 1500, tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }],
      messages: [{ role: 'user', content: buildWebPrompt(job) }] }),
  })
  if (!r.ok) throw new Error(`검색 AI ${r.status}: ${(await r.text()).slice(0, 200)}`)
  return parseWebResponse(await r.json())
}

const client = new pg.Client({ connectionString: SUPABASE_DB_URL })
await client.connect()
// 저장된 줄 판정(detail_line_kinds: AI·Lee가 정한 칸) — 업무가 적혔는지(dutyStated)를 화면·상세 채우기와 같은 판정으로 본다(R2 #753). 못 읽으면 빈 판정으로 계속.
const kindRows = await client.query('select line_key, section, decided_by from public.detail_line_kinds').then((r) => r.rows, () => [])
const LINE_KINDS = Object.fromEntries(kindRows.map((r) => [r.line_key, { section: r.section, by: r.decided_by }]))

/** 위치 확인이 저장한 Google 결과(research_artifacts map-r1-query, auto-location-runtime과 같은 열쇠)만 읽는다. Google을 새로 부르지 않는다. */
async function googlePlaceFor(job) {
  const row = (await client.query("select snapshot, provider_result->'intake' as intake from public.map_r1_location_jobs where job_id = $1", [job.id])).rows[0]
  const st = row?.snapshot ?? {}
  const resolverJob = { id: job.id, intake: row?.intake === true, company: String(st.company ?? job.company ?? ''), location: String(st.location ?? job.location ?? ''),
    targets: (Array.isArray(st.targets) ? st.targets : []).map((t) => ({ address: String(t?.address ?? ''), workLocationId: null })) }
  const cached = async (key) => {
    const name = createHash('sha256').update(key).digest('hex')
    return (await client.query("select payload from public.research_artifacts where kind = 'map-r1-query' and name = $1", [name])).rows[0]?.payload?.data ?? null
  }
  const within = async (addresses, point) => withinOriginalProvince(addresses[0], addresses[1] || '', point) // 위치 확인 서버와 같은 '원래 성 안'
  return cachedGooglePlace(resolverJob, cached, within)
}

let set = 0, none = 0
const limits = openLimits(client)   // 1회 건수 상한(대표 2026-12-27) — 실패 횟수는 businessAttempt가 센다
try {
  const { rows } = await client.query(`
    select id, title, company, location, source_text, images, md5(coalesce(source_text,'') || '|' || coalesce(company,'') || '|' || coalesce(location,'') || '|' || $1::text) as src_hash,
           coalesce((ocr_check->'business_type'->>'attempts')::int, 0) as attempts
    from public.local_jobs
    where origin = 'crawler' and not admin_hidden and (occupation_code is null or (occupation_code = '5' and ocr_check->'business_type'->>'kind' is null)) and coalesce(source_text,'') <> ''
      -- 같은 입력으로 이미 판정한 공고는 조회 단계에서 뺀다(예전엔 대상 건수에 세고 건너뛰어 '매 실행 같은 1건'으로 보였음). 일시 오류로 끝난 것은 지문이 없어 다시 들어온다.
      and ocr_check->'business_type'->>'src_hash' is distinct from md5(coalesce(source_text,'') || '|' || coalesce(company,'') || '|' || coalesce(location,'') || '|' || $1::text)
      and ${autoScope()}
    order by id`, [`${WEB_PROMPT_VERSION}|${GOOGLE_STEP_VERSION}`])
  console.log(`업종 확인 대상 ${rows.length}건`)
  const groupKey = (job) => `${job.company ?? ''}\u0000${job.source_text ?? ''}`
  const groupFound = new Map()  // 이번 실행에서 같은 글의 지점이 정한 판정
  /** 같은 글(원문·회사 같음)의 다른 수집 공고가 이미 정한 업종 판정 — 새 검색 없음. */
  async function siblingFound(job) {
    const r = (await client.query(`select company, source_text, ocr_check->'business_type' as found from public.local_jobs
      where origin = 'crawler' and id <> $1 and company = $2 and source_text = $3 and occupation_code = '5' and ocr_check->'business_type'->>'code' = '5'
      order by id limit 1`, [job.id, job.company ?? '', job.source_text ?? ''])).rows[0]
    return businessFromSibling(job, r) ?? businessFromSibling(job, groupFound.get(groupKey(job)))
  }
  const decided = []
  for (const job of rows) {
    job.lineKinds = LINE_KINDS
    let found = businessFromName(job)
    let note = found ? 'name' : 'name:none'
    let place = null
    if (!found) {
      found = await siblingFound(job)
      if (found) note = `sibling(${found.method})`
    }
    if (!found) {
      try { place = await googlePlaceFor(job) } catch (e) { note += ' google:error ' + String(e.message).slice(0, 80) }
      // 예전에 저장된 Google 결과에는 장소 종류가 없다 → 종류를 모르면 Google이 모르는 것과 같이 본다(AI 검색으로).
      if (place && !place.primaryType && !place.types.length) { note += ' google:no-types'; place = null }
      else {
        found = businessFromGoogle(job, place)
        note = found ? `google(${found.google_types?.join(',')})` : place ? `${note} google:not-shop(${[place.primaryType, ...place.types].filter(Boolean).slice(0, 4).join(',')})` : `${note} google:no-place`
      }
    }
    // Google이 장소를 알면(가게가 아니라고 나와도) 그 판정을 따르고 AI 검색을 하지 않는다. Google이 모를 때만 AI 검색.
    if (!found && !place && ANTHROPIC_API_KEY && streetOf(job.location)) {
      if (!(await limits.allow(job.id, 'business-type', job.src_hash))) continue   // 기록하지 않고 다음 실행으로
      try {
        const { answer, citations } = await webLookup(job)
        found = guardWebAnswer(job, answer, citations)
        note = found ? 'web' : `web:none(${answer?.type ?? 'no-answer'}, 인용 ${citations.length}: ${citations.slice(0, 3).map((c) => String(c.cited_text ?? '').slice(0, 80)).join(' / ')})`
      } catch (e) { note = 'web:error ' + String(e.message).slice(0, 120) }
    } else if (!found && !place) note += streetOf(job.location) ? ' web:no-key' : ' web:no-street'
    if (found && !groupFound.has(groupKey(job))) groupFound.set(groupKey(job), { company: job.company, source_text: job.source_text, found })
    decided.push({ job, found, note })
  }
  for (const d of decided) {
    // 앞 지점이 못 정했는데 이번 실행의 뒤 지점이 정했으면 같은 판정을 쓴다(지점 위치 차이로 갈리지 않게).
    if (!d.found) { const f = businessFromSibling(d.job, groupFound.get(groupKey(d.job))); if (f) { d.found = f; d.note += ` → sibling(${f.method})` } }
    const { job, found, note } = d
    const attempt = businessAttempt(note, !!found, job.attempts)
    // 일시 오류(settled=false)는 지문을 찍지 않아 다음 실행에 다시, 오류 없이 못 정했으면 지문으로 끝낸다.
    const record = { ...(attempt.settled ? { src_hash: job.src_hash } : {}), attempts: attempt.attempts, at: new Date().toISOString(), result: note, ...(found ?? {}) }
    // 코드 쓰기와 판정 기록을 한 트랜잭션으로, 후처리 자기 쓰기 표지를 걸고(DB 신호가 이 작업을 다시 부르지 않게)
    await asResultWriter(client, async () => {
      if (found) {
        const payload = { channel: 'crawler_other', job_id: job.id, refresh: true, update_fields: ['occupation_code', 'occupation_evidence'],
          source_text: job.source_text, images: job.images, occupation_code: found.code, occupation_evidence: found.evidence }
        const w = await client.query('select public.ingest_job($1::jsonb) as job_id', [JSON.stringify(payload)])
        if (Number(w.rows[0]?.job_id) !== Number(job.id)) throw new Error('ingest_job returned wrong id')
      }
      await client.query('select public.job_judgment_write($1, $2::jsonb)', [job.id, JSON.stringify({ merge: { business_type: record } })])   // 판정 칸 쓰기 입구(#1171 B단계)
    })
    if (found) set++
    else none++
    console.log(`#${job.id} 업종: ${note}${found ? ` → ${found.code} (${found.duty})${found.url ? ' ' + found.url : ''}` : ''}`)
  }
  limits.report('업종')
  console.log(`업종 확인: 정함 ${set} · 못 정함 ${none}`)
  // 대표 이미지 고정 배정(Lee 2026-11-27): 같은 DB 연결·같은 대상 범위(기준 시각 이후)에서 새 공고에 이미지 번호를 한 번 정한다.
  await assignRepresentativeImages(client)
} finally { await client.end() }
