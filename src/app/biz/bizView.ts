// 기업 화면 공통 계산(순수 함수, 시험 대상). 자료는 웹 기업 대시보드와 같은 lib(applicationsStorage·jobRows).
import type { ApplicationStatus, JobApplication } from '../../lib/applicationsStorage'
import { isJobOpen } from '../../lib/jobDetailView'

/** 내 공고에 들어온 지원만 남긴다(웹 대시보드와 같은 기준: 공고 번호가 내 공고 목록에 있는 지원). */
export function applicationsOfMyJobs(applications: JobApplication[], myJobIds: Iterable<string>): JobApplication[] {
  const ids = new Set(myJobIds)
  return applications.filter((a) => ids.has(a.jobId))
}

export function countByJob(applications: JobApplication[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const a of applications) counts[a.jobId] = (counts[a.jobId] ?? 0) + 1
  return counts
}

/** 검토 대기 = 제출됨 또는 검토 중 (웹 "Chờ xét duyệt"과 같은 기준). */
export function pendingApplications(applications: JobApplication[]): JobApplication[] {
  return applications.filter((a) => a.status === 'submitted' || a.status === 'reviewing')
}

/** 기업이 고를 수 있는 상태: 이미 '제출됨'인 지원도 다시 '제출됨'으로는 못 돌린다(웹 선택지와 같음). */
export const SELECTABLE_STATUSES: readonly ApplicationStatus[] = ['reviewing', 'interview', 'accepted', 'rejected']

export function filterByJob(applications: JobApplication[], jobId: string): JobApplication[] {
  return jobId === 'all' ? applications : applications.filter((a) => a.jobId === jobId)
}

export function recentApplications(applications: JobApplication[], limit: number): JobApplication[] {
  return [...applications].sort((a, b) => b.appliedAt.localeCompare(a.appliedAt)).slice(0, limit)
}

/** 공고 관리 탭(V3): 모집 중 / 공개 대기(검사 대기·비공개·관리자 숨김) / 마감. 마감 판정은 공개 목록과 같은 isJobOpen(lib/jobDetailView) 한 곳. */
export type JobBucket = 'live' | 'pending' | 'closed'
export function jobBucket(j: { active?: boolean; adminHidden?: boolean; applicationDeadline?: string | null }, today?: string): JobBucket {
  if (!isJobOpen(j.applicationDeadline, today)) return 'closed'
  if (j.adminHidden || j.active === false) return 'pending'
  return 'live'
}

/** 지원 상태 → V3 배지 색 번호(s1 제출 · s2 검토 · s3 면접 · s4 합격 · s5 거절). */
export const STATUS_TONE: Record<ApplicationStatus, 's1' | 's2' | 's3' | 's4' | 's5'> = { submitted: 's1', reviewing: 's2', interview: 's3', accepted: 's4', rejected: 's5' }

/** 지원자 한 줄 요약(V3 기업 홈): 지원 때 저장한 CV의 학력·경력만 쓴다. CV가 없으면 빈 글자(화면이 지원 날짜로 대신한다). */
export function applicantSummary(cv: unknown): string {
  const c = cv as { education?: { degree?: string; school?: string }[]; experiences?: { role?: string; company?: string }[] } | null
  if (!c) return ''
  const edu = c.education?.find((e) => e.degree?.trim() || e.school?.trim())
  const exp = (c.experiences ?? []).filter((e) => e.role?.trim() || e.company?.trim()).length
  const parts = [edu ? (edu.degree?.trim() || edu.school?.trim()) : '', exp > 0 ? `${exp} kinh nghiệm` : edu ? 'Chưa có kinh nghiệm' : ''].filter(Boolean)
  return parts.join(' · ')
}
