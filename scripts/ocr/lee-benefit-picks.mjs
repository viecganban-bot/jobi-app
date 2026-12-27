// 관리자가 고른 복리후생을 공고에 반영 — #1171 B단계 2차(대표 지시 2026-12-01).
// R7(판정 칸 ocr_check는 DB 소유자만): 관리자 API(api/_lib/admin-users.js line-pick)는 선택만 기존 기록 표 job_ai_suggestions(model 'lee', status 'suggested')에 남긴다.
// 이 함수는 DB 소유자로 도는 검사 작업(ai-classify, job-ocr-check.yml)에서 불려, 예전 API가 쓰려던 것과 같은 내용을 판정 칸 입구(job_judgment_write)로 쓴다:
//   ocr_check.lee_benefits(같은 줄은 새 선택으로 바꿈) + 공고 칸 3개(shuttle_bus·dormitory·meal_provided)는 true / 나머지는 benefit_tags에 표시 이름.
// 기준 시각과 무관(대표가 직접 고른 값). 공고 하나씩 한 트랜잭션, 실패하면 그 줄은 다음 실행에 다시.
import { BENEFIT_CODES } from '../../src/lib/aiClassifyGuard.ts'

const DEFAULT_FLAGS = { shuttle_bus: 'shuttle_bus', dormitory: 'dormitory', meal_provided: 'meal_provided' }

export async function applyLeeBenefitPicks(client, { flags = DEFAULT_FLAGS, log = console.log } = {}) {
  const picks = (await client.query(`select job_id, field, evidence from public.job_ai_suggestions where model = 'lee' and status = 'suggested' order by created_at, job_id`)).rows
  let applied = 0, rejected = 0, failed = 0
  for (const pk of picks) {
    try {
      await client.query('begin')
      const job = (await client.query('select ocr_check, benefit_tags from public.local_jobs where id = $1 for update', [pk.job_id])).rows[0]
      let status = 'rejected'
      if (job && pk.field in BENEFIT_CODES) {
        const lee = [...(job.ocr_check?.lee_benefits ?? []).filter((x) => x.line !== pk.evidence), { line: pk.evidence, code: pk.field, decided_by: 'lee' }]
        const write = flags[pk.field] ? { [flags[pk.field]]: true }
          : { benefit_tags: [...new Set([...(job.benefit_tags ?? []), BENEFIT_CODES[pk.field].label])] }
        await client.query('select public.job_judgment_write($1, $2::jsonb)', [pk.job_id, JSON.stringify({ ...write, merge: { lee_benefits: lee } })])
        status = 'applied_by_lee'
      }
      await client.query(`update public.job_ai_suggestions set status = $4 where job_id = $1 and field = $2 and evidence = $3 and model = 'lee'`, [pk.job_id, pk.field, pk.evidence, status])
      await client.query('commit')
      if (status === 'applied_by_lee') applied++; else rejected++
      log(`#${pk.job_id} 관리자 선택 복리후생 ${pk.field}: ${status}`)
    } catch (e) {
      await client.query('rollback').catch(() => {})
      failed++
      log(`::warning::#${pk.job_id} 관리자 선택 복리후생 반영 실패(다음 실행에 다시): ${String(e.message).slice(0, 200)}`)
    }
  }
  return { applied, rejected, failed }
}
