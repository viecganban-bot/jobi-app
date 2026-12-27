// 근무일 AI 읽기(scripts/ocr/read-workdays-ai.mjs)를 운영 원문으로 다시 읽어 "지금 근무일 / 지금 기준 AI 결과"만 보여 준다(salary-reread와 같은 방식).
// 대표 2026-12-10: 근무일 AI가 급여·우대 줄을 근무일로 넣은 결함(#1487 → #1488 수정)의 운영 원문 정확성 확인. 읽기 전용 — DB를 바꾸지 않는다.
// 대상은 상세 보충(detail-fill)이 근무일을 채우는 범위(수집·관리자 공고, 기준 시각 이후) 중 근무일이 지금 채워져 있는 공고. 같은 원문은 한 번만 부른다.
// 원문은 찍지 않는다 — 근무일 칸 값(원문 조각)과 AI 답만.
import pg from 'pg'
import { createHash } from 'node:crypto'
import { readWorkDaysByAi } from '../ocr/read-workdays-ai.mjs'
import { afterCutoff } from './auto-cutoff.mjs'

const { SUPABASE_DB_URL, ANTHROPIC_API_KEY } = process.env
if (!SUPABASE_DB_URL || !ANTHROPIC_API_KEY) { console.error('SUPABASE_DB_URL 또는 ANTHROPIC_API_KEY 없음'); process.exit(1) }
const client = new pg.Client({ connectionString: SUPABASE_DB_URL })
await client.connect()
await client.query('begin read only')
const { rows } = await client.query(`
  select j.id, j.active, j.work_days, j.source_text,
         case when j.ocr_check->>'reader' = 'ai-v1' then j.ocr_text end as ocr_text
    from public.local_jobs j
   where j.origin in ('crawler','admin') and ${afterCutoff('j')} and coalesce(btrim(j.work_days), '') <> ''
   order by j.id`)
await client.query('commit')
await client.end()
const seen = new Map()
let asked = 0, reused = 0, failed = 0, same = 0
const out = []
for (const r of rows) {
  const text = [r.source_text, r.ocr_text].filter((x) => String(x ?? '').trim()).join('\n')
  const key = createHash('md5').update(text).digest('hex')
  let got
  if (seen.has(key)) { reused++; got = seen.get(key) }
  else {
    try { asked++; got = (await readWorkDaysByAi({ text })).work_days || '' } catch (e) { failed++; got = null; console.log(`- #${r.id} AI 못 부름: ${String(e?.message ?? '').slice(0, 60)}`) }
    seen.set(key, got)
  }
  if (got === null) continue
  if (got === r.work_days) { same++; continue }
  out.push(`- #${r.id}${r.active ? '' : ' (비공개)'} | 지금: ${r.work_days} | 지금 기준 AI: ${got || '(근무일 없음)'}`)
}
console.log(`대상 ${rows.length}건(근무일 채워진 공고): 같음 ${same} · 다름 ${out.length} · AI 호출 ${asked}번 · 같은 원문 재사용 ${reused}번 · 못 부름 ${failed}`)
console.log(out.join('\n'))
