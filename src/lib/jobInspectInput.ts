// 공고 한 줄 → 검사표 입력(#1503 5-1). 정기 검사표 실행기(scripts/ops/job-inspect.mjs)와 받는 곳(api/_lib/intake-finish.mjs)이 같은 식을 쓴다.
// 검사표 규칙 파일(jobInspect.ts)에 두지 않는 이유: 그 파일은 검사표 버전(job-inspect VERSION) 대상이라 한 줄만 바뀌어도 기존 공고가 모두 한 번 재검사된다.
// 이 식은 규칙이 아니라 DB 칸을 검사표 입력 이름에 맞추는 옮김일 뿐이다(옮기기 전 job-inspect.mjs에 있던 줄 그대로).
import type { InspectInput } from './jobInspect.ts'

/** DB에서 읽은 공고 한 줄 → 검사표 입력(사진 출처·화면 대조는 부르는 쪽이 붙인다).
 *  job = local_jobs 칸 + addresses(근무지 원본 주소)·pin·unlocated_reason·image_count·ocr_status·unclassified·still_missing. */
export function inspectInput(job: Record<string, any>): InspectInput {
  return {
    id: Number(job.id), title: job.title, company: job.company, contact_name: job.contact_name, salary: job.salary, description: job.description, source_text: job.source_text,
    // Lee 2026-11-06 "비워두고 공개해야지": 원문에 없는 필수 항목은 비워 둔 채 공개한다 — 누락은 경고만(모든 공고).
    // 고용형태는 employment_type이 없으면 원문에서 옮긴 work_period(화면 "Hình thức làm việc"와 같은 값)로 본다.
    postingFields: { hours: job.hours, employment_type: job.employment_type || job.work_period, application_deadline: job.application_deadline, num_hires: job.num_hires, reviewOnly: true },
    phones: [job.employer_phone, job.contact_zalo], addresses: [job.location, ...(job.addresses ?? [])],
    values: [job.age_requirement, job.gender_requirement, job.education, job.preference, job.num_hires, job.language_requirement, job.required_documents],
    valueGroups: [[job.hours, job.work_days]],
    category: job.category, occupation_code: job.occupation_code, active: job.active, admin_hidden: job.admin_hidden,
    image_count: job.image_count, ocr_status: job.ocr_status, pin: job.pin, unlocated_reason: job.unlocated_reason,
    shuttle_bus: job.shuttle_bus, dormitory: job.dormitory, meal_provided: job.meal_provided, unclassified_lines: job.unclassified,
    still_missing_lines: job.still_missing,
  }
}
