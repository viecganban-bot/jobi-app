const assert = {
  equal(a: unknown, b: unknown, note = '') { if (a !== b) throw new Error(`${note} ${String(a)} !== ${String(b)}`) },
  deepEqual(a: unknown, b: unknown, note = '') { this.equal(JSON.stringify(a), JSON.stringify(b), note) },
  ok(value: unknown, note = '') { if (!value) throw new Error(note || 'expected truthy value') },
}
import type { SupabaseClient } from '@supabase/supabase-js'
import { paidFirst, readBankAccount, transferCode, vietQrPayload } from './featuredPlacement.ts'
import { fetchJobsData } from './fetchJobsData.ts'

const now = Date.parse('2027-01-10T00:00:00Z')
const jobs = [{ id: 'a' }, { id: 'b', featuredUntil: '2027-01-09T00:00:00Z' }, { id: 'c', featuredUntil: '2027-01-11T00:00:00Z' }]
assert.deepEqual(paidFirst(jobs, now).map(j => j.id), ['c', 'a', 'b'], '노출 중인 공고만 앞으로, 끝난 공고는 제자리')
assert.equal(transferCode('sb-5942', 2), 'NB5942T2')

// NAPAS VietQR 규격 문서 예시(계좌 0011012345678, 970403)와 글자 하나까지 같아야 한다.
assert.equal(vietQrPayload({ bin: '970403', account: '0011012345678' }),
  '00020101021138570010A00000072701270006970403011300110123456780208QRIBFTTA53037045802VN63049E6F')
const paid = vietQrPayload({ bin: '970403', account: '0011012345678' }, 500000, 'NB5942T1')
assert.ok(paid.includes('5406500000') && paid.includes('62120808NB5942T1') && paid.startsWith('000201010212'), '금액·이체 내용')

assert.equal(readBankAccount({}), null)
const env = { VITE_PAY_BANK_BIN: '970403', VITE_PAY_BANK_NAME: 'Bank', VITE_PAY_ACCOUNT: '0011012345678', VITE_PAY_HOLDER: 'TEST' }
assert.equal(readBankAccount(env)?.account, '0011012345678')
assert.equal(readBankAccount({ ...env, VITE_PAY_HOLDER: '' }), null, '예금주가 없으면 QR을 보이지 않음')

// 공개 조회: 유료 자리 표가 있으면 표시, 표가 없거나 실패해도 공고 목록은 그대로 나온다.
const row = (id: number) => ({ id, active: true, admin_hidden: false, title: 'Nhân viên QC', company: 'Synthetic', description: 'Kiểm tra chất lượng sản phẩm.',
  category: 'san_xuat_xay_dung', salary: '25 triệu VND', posted_at: '2026-10-11', location: '', hours: '' })
const client = (placements: { data: unknown; error: unknown }) => ({ from: (table: string) => {
  const chain: Record<string, unknown> = {}
  for (const m of ['select', 'order', 'range', 'in', 'eq', 'gt']) chain[m] = () => chain
  chain.then = (resolve: (v: unknown) => unknown) => resolve(table === 'local_jobs' ? { data: [row(1), row(2)], error: null }
    : table === 'featured_placements' ? placements : { data: [], error: null })
  return chain
} }) as unknown as SupabaseClient
const until = new Date(Date.now() + 86_400_000).toISOString(), later = new Date(Date.now() + 2 * 86_400_000).toISOString()
const ok = await fetchJobsData(client({ data: [{ job_id: 2, ends_at: later }, { job_id: 2, ends_at: until }], error: null }))
assert.deepEqual(ok.jobs.map(j => j.featuredUntil), [undefined, later])
const missing = await fetchJobsData(client({ data: null, error: { message: 'relation does not exist' } }))
assert.ok(!missing.jobsError && missing.jobs.length === 2 && missing.jobs.every(j => !j.featuredUntil), '유료 자리 조회 실패는 목록을 막지 않음')

console.log('featuredPlacement: all assertions passed')
