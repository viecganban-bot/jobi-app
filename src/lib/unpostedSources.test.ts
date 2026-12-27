import { isUnposted, unpostedReason, type SourceRow } from './unpostedSources.ts'
const eq = (a: unknown, b: unknown, name: string) => { if (a !== b) throw new Error(`${name}: expected ${String(b)}, got ${String(a)}`) }
const row = (x: Partial<SourceRow>): SourceRow => ({ name: 'a', source: 'facebook', title: 'T', firstAt: null, lastOutcome: null, lastReason: null, jobId: null, ...x })
eq(isUnposted(row({ lastOutcome: 'ingest_rejected', lastReason: 'no_company_text' })), true, '회사 이름 없음')
eq(isUnposted(row({ lastOutcome: 'review', lastReason: 'not_found' })), true, '위치 못 찾음')
eq(isUnposted(row({ lastOutcome: 'ingested', jobId: 7 })), false, '공고로 저장된 글')
eq(isUnposted(row({ lastOutcome: 'held', lastReason: 'x', jobId: 7 })), false, '예전에 공고가 나온 글')
eq(isUnposted(row({ lastOutcome: 'collected' })), false, '읽기만 한 글(아직 판정 전)')
eq(isUnposted(row({ lastOutcome: 'ingest_rejected', lastReason: 'park_unnamed' })), false, '어느 공단인지 모르는 글은 세지 않음')
eq(isUnposted(row({ lastOutcome: 'ingest_rejected', lastReason: 'not_job_posting' })), false, '채용 글 아님')
eq(unpostedReason('no_company_text'), 'Thiếu tên công ty', '이유: 회사 이름')
eq(unpostedReason('occupation_ai_unavailable'), 'Đang chờ kiểm tra lại', '이유: 지금 확인 못 함')
eq(unpostedReason(null), 'Lý do khác', '이유 없음')
console.log('unpostedSources ok')
