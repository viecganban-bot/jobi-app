// 급구 표시(urgent) 보완 — 수집 공고(crawler) 한정. 수집 때 급구 판정을 못 받은 공고(Chợ Tốt·Muaban이 판정 없이 false로 저장, #7520 "cần tuyển gấp")를
// 저장된 원문에서 다시 판정해 맞춘다. 판정 규칙은 수집기와 같은 한 가지: 제목·원문에 "tuyển gấp"(붙은 두 단어, crawler/job_quality.py detect_explicit_urgent_hiring).
// false → true만 한다(이미 true인 값·관리자·Lee 등록 공고는 바꾸지 않음). 쓰기는 ingest_job 한 입구(급여 refresh와 같은 방식).
import { bare } from '../../src/lib/jobDetailSections.ts'

const EXPLICIT_URGENT = /\btuyen gap\b/

export function planUrgentFill(job) {
  if (job.origin !== 'crawler' || job.urgent === true || !String(job.source_text ?? '').trim()) return false
  return EXPLICIT_URGENT.test(bare(`${job.title ?? ''} ${job.source_text}`))
}

export async function fillUrgent(client, job) {
  if (!planUrgentFill(job)) return false
  const payload = { channel: 'crawler_other', job_id: job.id, refresh: true, update_fields: ['urgent'], source_text: job.source_text, images: job.images ?? null, urgent: true }
  const written = await client.query('select public.ingest_job($1::jsonb) as job_id', [JSON.stringify(payload)])
  if (Number(written.rows[0]?.job_id) !== Number(job.id)) throw new Error('ingest_job urgent refresh returned wrong id')
  return true
}
