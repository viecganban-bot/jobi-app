// R7 실행기: images가 있는데 아직 OCR 대조를 안 했거나 images가 바뀐 공고를 찾아
// Supabase Storage에서 이미지를 받아 독립 AI 판독자(ai-reader.mjs, 결정 0004)로 읽고, ocr_text·ocr_check를 쓰고, 어긋나면 그 공고만 active=false(보류). 다시 공개하는 일은 검사표가 한다.
// GitHub Actions(.github/workflows/job-ocr-check.yml)에서만 실행. PC에 이미지·키를 저장하지 않는다(임시 폴더만 사용).
// 필요 환경변수: SUPABASE_DB_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY(비공개 bucket 다운로드용)
import pg from 'pg'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareIndependent, posterFields } from './ocr-compare.mjs'
import { ocrCheckUpdateSql, imageFetchPermanent } from './ocr-check-write.mjs'
import { fillSalary } from './salary-fill.mjs'
import { aiSalaryReader } from './read-pay-time-ai.mjs'
import { readImageAI, READER_ID } from './ai-reader.mjs'
import { posterSourceSql } from './fill-scope.mjs'
import { afterCutoff } from '../ops/auto-cutoff.mjs'
import { ocrGate } from './ai-reader-calibration.mjs'
import { openLimits } from './ai-limits.mjs'

const { SUPABASE_DB_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env
if (!SUPABASE_DB_URL || !SUPABASE_URL) { console.error('SUPABASE_DB_URL / SUPABASE_URL 필요'); process.exit(1) }
const BUCKET = 'job-images'

function imageUrls(images) {
  if (!Array.isArray(images)) return []
  return images.map((x) => (typeof x === 'string' ? x : x?.url ?? x?.path ?? null)).filter(Boolean).map((u) =>
    /^https?:\/\//.test(u) ? u : `${SUPABASE_URL.replace(/\/$/, '')}/storage/v1/object/${BUCKET}/${u.replace(/^\/+/, '')}`)
}

async function download(url) {
  const headers = SUPABASE_SERVICE_ROLE_KEY && url.startsWith(SUPABASE_URL) ? { Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}` } : {}
  const r = await fetch(url, { headers })
  if (!r.ok) { const e = new Error(`이미지 다운로드 HTTP ${r.status}`); e.permanent = imageFetchPermanent(r.status, url, SUPABASE_URL); throw e }
  return Buffer.from(await r.arrayBuffer())
}

const client = new pg.Client({ connectionString: SUPABASE_DB_URL })
await client.connect()
const { rows: targets } = await client.query(`
  select id, images, employer_phone, contact_zalo, salary, salary_min, salary_max, salary_currency, salary_negotiable, contact_name, company, age_min, age_max, active,
    occupation_code, occupation_evidence, source_text,
    origin, publish_gate_reason, admin_hidden, created_at, application_deadline,
    ${posterSourceSql('local_jobs')} as from_poster
  from public.local_jobs
  where jsonb_typeof(images) = 'array' and jsonb_array_length(images) > 0
    -- 고용주·legacy 공고는 검사 대기(inspect_hold)인 것만 포함(job-inspect.mjs SCOPE와 같은 기준, Codex #797)
    and ((origin in ('crawler','admin')
          and (created_at >= '2026-10-13' or active = false)   -- 기존 공개 공고를 일괄 보류하지 않는다
          and ${afterCutoff()})   -- Lee 2026-11-01: 기존 공고는 건드리지 않는다
         or (origin in ('employer','legacy') and coalesce(ocr_check->>'inspect_hold', '') = 'true'))
    and (ocr_check is null or ocr_check->>'images_hash' is distinct from md5(images::text)
         -- 판독자가 바뀌면(결정 0004: AI 독립 판독 ai-v1) 예전 판독자로 보류된 공고를 한 번 다시 읽는다
         or (ocr_check->>'status' in ('mismatch','unreadable') and ocr_check->>'reader' is distinct from 'ai-v1')
         -- A new source-aware comparator rechecks only held jobs, not all existing public jobs.
         or (active = false and ocr_check->>'compare_version' is distinct from 'source-aware-v3')   -- v3: 범위 금액 앞 숫자 단위(#480) 반영해 보류 공고만 다시 대조
         or ((active = false or ocr_check ? 'compared_hash') and ocr_check->>'compared_hash' is distinct from md5(to_jsonb(array[
           employer_phone, contact_zalo, salary, contact_name, company,
           age_min::text, age_max::text
         ])::text)))
  order by id limit 500`)
// 1회 건수·실패 횟수 상한(대표 2026-12-27) — 관문 앞에서 골라, 물을 공고가 없으면 교정 판독도 하지 않는다
const limits = openLimits(client)
const rows = []
for (const job of targets) if (await limits.allow(job.id, 'ocr', JSON.stringify(job.images))) rows.push(job)
console.log(`OCR 대상 ${targets.length}건 · 이번에 읽음 ${rows.length}건`)
limits.report('OCR')
// AI 호출 관문: 대상 0건이면 호출 0회, 있으면 판독 직전에 교정 1회(실패하면 판독 안 함 — 아무것도 쓰지 않으므로 보류 공고는 그대로). 뒤 단계는 !cancelled()라 계속 진행.
const gate = await ocrGate(rows)
if (gate !== 'go') { await client.end(); process.exit(gate === 'none' ? 0 : 1) }

const dir = mkdtempSync(join(tmpdir(), 'ocr-'))
let ok = 0, held = 0, failed = 0
try {
  for (const job of rows) {
    try {
      const texts = [], files = []
      let gone = 0   // 영구 접근 거부(만료·삭제)로 읽을 수 없는 사진 수
      for (const [i, url] of imageUrls(job.images).entries()) {
        const f = join(dir, `${job.id}-${i}`)
        let bytes
        try { bytes = await download(url) } catch (e) { if (e.permanent) { gone++; console.log(`사진 읽을 수 없음 #${job.id}[${i}]: ${e.message} — 영구 접근 거부라 건너뜀`); continue } throw e }
        writeFileSync(f, bytes)
        files.push(f)
        texts.push(await readImageAI(f))   // 독립 AI 판독(결정 0004). 입력값은 보내지 않는다
      }
      const text = texts.join('\n')
      // 급여 칸은 급여 읽는 곳 하나(readSalary)로만 채운다 — 2026-11-01 Lee "읽는 규칙을 하나로".
      // 수집기는 급여를 읽지 않으므로 새 공고는 여기서(포스터 글자까지 본 뒤) 채운다. 이미 값이 있으면 바꾸지 않는다.
      // 기록은 ingest_job 한 입구로만(직접 SQL 금지).
      let checkedJob = job
      // 급여는 AI가 원문·포스터 글자를 읽는다(Lee 2026-12-10, read-pay-time-ai — 원문 글자 그대로만 인정). AI를 못 부르면 급여만 건너뛰고(OCR 기록은 그대로) 상세 채우기가 다음에 다시 읽는다.
      const aiRead = aiSalaryReader()
      let aiFailed = null
      const filled = await fillSalary(client, job, text, 'empty', async (src, poster) => { try { return await aiRead(src, poster) } catch (e) { aiFailed = e; return null } })
      if (aiFailed) console.log(`#${job.id} 급여 AI 읽기 못 함: ${String(aiFailed?.message ?? '').slice(0, 60)} — 칸 그대로, 상세 채우기가 다시 읽음`)
      if (filled) { checkedJob = { ...job, salary: filled.salary }; console.log('급여 칸 채움 #' + job.id + ': ' + filled.salary) }
      // 원문이 사진 판독에서 온 공고는 원문을 근거로 치지 않고 이번 판독과 맞춰 본다. 방금 이 글자에서 채운 급여가 원문에 없으면 같은 글자끼리 맞추지 않게 한 번 더 읽는다(대표 2026-12-23).
      const again = filled && !job.from_poster && posterFields(checkedJob).includes('salary')
      const check2 = again ? (await Promise.all(files.map((f) => readImageAI(f)))).join('\n') : null
      const res = compareIndependent(checkedJob, { read: text, check: check2, fromPoster: job.from_poster === true })
      const check = { status: res.status, reader: READER_ID, compare_version: 'source-aware-v3', checked_at: new Date().toISOString(), ...(gone ? { unavailable_images: gone } : {}), images_hash: createHash('md5').update(JSON.stringify(job.images)).digest('hex'), mismatches: res.mismatches }
      // images_hash는 DB의 md5(images::text)와 같아야 재처리 루프가 생기지 않으므로 DB에서 계산한다.
      const hold = res.status === 'mismatch'
      await client.query(
        ocrCheckUpdateSql(hold),
        [job.id, text, JSON.stringify(check)])
      if (hold) { held++; console.log(`보류 #${job.id}: ${res.mismatches.map((m) => m.field).join(', ')}`); console.log(`::warning title=R7 보류 #${job.id}::불일치 항목 ${res.mismatches.map((m) => m.field).join(', ')}`) } else ok++
      // 재공개는 여기서 하지 않는다 — 공개 여부를 올리는 쓰기는 검사표(job-inspect.mjs publishDecision) 한 곳이다(#728 R4 4단계).
      // OCR은 불일치 보류(내림)와 증거(ocr_text·ocr_check) 기록만 한다. 내리는 쓰기는 안전한 방향이라 여기 남긴다.
    } catch (e) {
      failed++
      await limits.fail(job.id, 'ocr', JSON.stringify(job.images), e)
      console.error(`#${job.id} 실패: ${e.message}`)   // 다음 실행에서 다시 시도한다(ocr_check를 쓰지 않음)
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
  await client.end()
}
console.log(`OCR 완료: 통과/읽기불가 ${ok} · 보류 ${held} · 실패 ${failed}`)
if (failed) process.exit(2)
