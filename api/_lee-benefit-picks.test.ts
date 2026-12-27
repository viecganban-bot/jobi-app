// 관리자가 고른 복리후생 반영(#1171 B단계 2차, scripts/ocr/lee-benefit-picks.mjs): 기록 표의 대기 선택을 판정 칸 입구로 반영하고 상태를 바꾼다.
// 판정 칸 입구 자체는 supabase/tests/job_judgment_write_fill_benefits.local.sql이 실제 PostgreSQL로 시험한다.
import assert from 'node:assert/strict'
import { applyLeeBenefitPicks } from '../scripts/ocr/lee-benefit-picks.mjs'

type Row = { ocr_check: Record<string, unknown> | null; benefit_tags: string[] | null }
function fakeDb(picks: Array<{ job_id: number; field: string; evidence: string }>, jobs: Record<number, Row>, failJob?: number) {
  const writes: Array<[number, Record<string, unknown>]> = [], statuses: Array<[number, string, string]> = [], tx: string[] = []
  return { writes, statuses, tx, async query(sql: string, params: unknown[] = []) {
    if (/^(begin|commit|rollback)$/.test(sql)) { tx.push(sql); return { rows: [] } }
    if (sql.includes('from public.job_ai_suggestions')) return { rows: picks }
    if (sql.includes('for update')) return { rows: jobs[Number(params[0])] ? [jobs[Number(params[0])]] : [] }
    if (sql.includes('job_judgment_write')) {
      if (Number(params[0]) === failJob) throw new Error('db down')
      const p = JSON.parse(String(params[1])); writes.push([Number(params[0]), p])
      const j = jobs[Number(params[0])]; j.ocr_check = { ...(j.ocr_check ?? {}), ...p.merge }; if (p.benefit_tags) j.benefit_tags = p.benefit_tags
      return { rows: [{ job_judgment_write: 1 }] }
    }
    if (sql.includes('update public.job_ai_suggestions')) { statuses.push([Number(params[0]), String(params[1]), String(params[3])]); return { rows: [] } }
    throw new Error('unexpected sql: ' + sql.slice(0, 60))
  } }
}

const jobs: Record<number, Row> = {
  1: { ocr_check: { keep: 1, lee_benefits: [{ line: 'Có xe đưa đón', code: 'dormitory', decided_by: 'lee' }] }, benefit_tags: null },
  2: { ocr_check: null, benefit_tags: ['Xăng xe'] },
}
const db = fakeDb([
  { job_id: 1, field: 'shuttle_bus', evidence: 'Có xe đưa đón' },   // 같은 줄을 다시 고름 → 새 선택으로 바꿈, 공고 칸 true
  { job_id: 2, field: 'fuel', evidence: 'Hỗ trợ xăng' },             // 이미 있는 표시 이름은 한 번만
  { job_id: 2, field: 'attendance', evidence: 'Thưởng chuyên cần' },
  { job_id: 2, field: 'not_a_code', evidence: 'x' },                 // 목록 밖 → 반영 없이 rejected
  { job_id: 9, field: 'fuel', evidence: 'y' },                       // 없는 공고 → rejected
], jobs)
const out = await applyLeeBenefitPicks(db, { log: () => {} })
assert.deepEqual(out, { applied: 3, rejected: 2, failed: 0 })
assert.deepEqual(db.writes[0], [1, { shuttle_bus: true, merge: { lee_benefits: [{ line: 'Có xe đưa đón', code: 'shuttle_bus', decided_by: 'lee' }] } }])
assert.deepEqual(db.writes[1][1].benefit_tags, ['Xăng xe'])
assert.deepEqual(jobs[2].benefit_tags, ['Xăng xe', 'Chuyên cần'])
assert.deepEqual((jobs[2].ocr_check as { lee_benefits: Array<{ code: string }> }).lee_benefits.map((x) => x.code), ['fuel', 'attendance'])
assert.deepEqual(db.statuses.map((s) => s[2]), ['applied_by_lee', 'applied_by_lee', 'applied_by_lee', 'rejected', 'rejected'])
assert.equal(db.tx.filter((t) => t === 'commit').length, 5, '선택마다 한 트랜잭션')

// 쓰기가 실패하면 되돌리고 상태를 바꾸지 않는다(다음 실행에 다시)
const bad = fakeDb([{ job_id: 3, field: 'fuel', evidence: 'z' }], { 3: { ocr_check: null, benefit_tags: null } }, 3)
assert.deepEqual(await applyLeeBenefitPicks(bad, { log: () => {} }), { applied: 0, rejected: 0, failed: 1 })
assert.deepEqual(bad.tx, ['begin', 'rollback'])
assert.equal(bad.statuses.length, 0)
console.log('lee-benefit-picks: 대기 선택 반영·같은 줄 교체·표시 이름 중복 없음·목록 밖 거부·실패 되돌림 통과')
