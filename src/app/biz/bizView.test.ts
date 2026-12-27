import { applicantSummary, applicationsOfMyJobs, countByJob, filterByJob, jobBucket, pendingApplications, recentApplications, SELECTABLE_STATUSES, STATUS_TONE } from './bizView.ts'
import type { JobApplication } from '../../lib/applicationsStorage.ts'

function assert(c: unknown, m: string): asserts c { if (!c) throw new Error('FAIL: ' + m) }
const a = (jobId: string, status: JobApplication['status'], appliedAt: string): JobApplication => ({ jobId, jobTitle: 't', company: 'c', appliedAt, status })
const apps = [a('sb-1', 'submitted', '2026-11-01'), a('sb-1', 'accepted', '2026-11-03'), a('sb-2', 'reviewing', '2026-11-02'), a('sb-9', 'submitted', '2026-11-04')]
const mine = applicationsOfMyJobs(apps, ['sb-1', 'sb-2'])
assert(mine.length === 3, '내 공고 지원만')
assert(JSON.stringify(countByJob(mine)) === JSON.stringify({ 'sb-1': 2, 'sb-2': 1 }), '공고별 지원자 수')
assert(pendingApplications(mine).length === 2, '대기 = 제출됨 + 검토 중')
assert(filterByJob(mine, 'sb-2').length === 1 && filterByJob(mine, 'all').length === 3, '공고 필터')
assert(recentApplications(mine, 2).map((x) => x.appliedAt).join() === '2026-11-03,2026-11-02', '최근순')
assert(!SELECTABLE_STATUSES.includes('submitted') && SELECTABLE_STATUSES.length === 4, '선택 가능한 상태')
assert(jobBucket({ active: true, applicationDeadline: '2026-12-31' }, '2026-11-29') === 'live', '모집 중')
assert(jobBucket({ active: true, applicationDeadline: '' }, '2026-11-29') === 'live', '상시 모집은 모집 중')
assert(jobBucket({ active: true, applicationDeadline: '2026-11-29' }, '2026-11-29') === 'live', '마감 당일은 모집 중')
assert(jobBucket({ active: false, applicationDeadline: '2026-12-31' }, '2026-11-29') === 'pending', '공개 대기')
assert(jobBucket({ active: true, adminHidden: true, applicationDeadline: '2026-12-31' }, '2026-11-29') === 'pending', '관리자 숨김은 대기')
assert(jobBucket({ active: true, applicationDeadline: '2026-11-28' }, '2026-11-29') === 'closed', '마감일 지남')
assert(Object.keys(STATUS_TONE).length === 5 && STATUS_TONE.rejected === 's5', '상태 배지 색 5단계')
assert(applicantSummary({ education: [{ degree: 'THPT' }], experiences: [{ role: 'Phục vụ' }] }) === 'THPT · 1 kinh nghiệm', '학력·경력 요약')
assert(applicantSummary({ education: [{ school: 'Cao đẳng A' }], experiences: [] }) === 'Cao đẳng A · Chưa có kinh nghiệm', '경력 없음')
assert(applicantSummary(null) === '' && applicantSummary({}) === '', 'CV 없으면 빈 글자')
console.log('app bizView: 내 공고 지원·공고별 수·대기·필터·최근순·공고 탭·상태 색·요약 통과')
