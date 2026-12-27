import { closedReason, jobSection, type AdminDuplicates, type AdminJobState } from './adminJobSection.ts'

const eq = (a: unknown, b: unknown, name: string) => { if (a !== b) throw new Error(`${name}: ${String(a)} ≠ ${String(b)}`) }
const DAY = '2026-12-26'
const job = (over: Partial<AdminJobState> = {}): AdminJobState => ({ id: 1, active: false, admin_hidden: false, application_deadline: null, created_at: '2026-12-25T03:00:00Z', ...over })
const dup: AdminDuplicates = { decided: new Set([1]), suspects: new Set([3]) }

eq(jobSection(job(), DAY), 'todo', '비공개 = 처리 필요')
eq(jobSection(job(), DAY, dup), 'closed', '결정이 끝난 중복 = 종료·숨김(대표 2026-12-26)')
eq(jobSection(job({ id: 2 }), DAY, dup), 'todo', '중복 의심(결정 전)은 처리 필요에 남는다')
eq(jobSection(job({ active: true }), DAY, dup), 'live', '공개 중인 공고는 운영 중')
eq(jobSection(job({ admin_hidden: true }), DAY), 'closed', '관리자 숨김')
eq(jobSection(job({ application_deadline: '2026-12-25' }), DAY), 'closed', '마감 지남')
eq(jobSection(job({ application_deadline: '2026-12-26' }), DAY), 'todo', '오늘 마감은 아직')
// 14일 지난 비공개(대표 2026-12-27)
const old = '2026-12-11T23:00:00Z'
eq(closedReason(job({ id: 2, created_at: old }), DAY, dup), 'stale', '15일째 비공개 = 종료·숨김')
eq(jobSection(job({ id: 2, created_at: '2026-12-12T00:00:00Z' }), DAY, dup), 'todo', '꼭 14일째는 아직')
eq(jobSection(job({ id: 3, created_at: old }), DAY, dup), 'todo', '중복 의심은 오래돼도 처리 필요')
eq(jobSection(job({ id: 2, active: true, created_at: old }), DAY, dup), 'live', '공개 중인 공고는 오래돼도 운영 중')
eq(jobSection(job({ id: 2, created_at: old }), DAY), 'todo', '중복 의심 목록을 못 읽었으면 14일 분류를 하지 않는다')
eq(jobSection(job({ id: 2, created_at: '' }), DAY, dup), 'todo', '등록일을 못 읽으면 그대로')
console.log('adminJobSection ok')
