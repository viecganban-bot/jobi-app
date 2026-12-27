import { VN_DISTRICTS_BY_PROVINCE, VN_WARDS_BY_DISTRICT } from '../../data/vnDistricts'
import { VN_WARDS_BY_PROVINCE } from '../../data/vnWards'
import { validatePostForm, type PostFieldKey, type PostForm } from '../../lib/postJobSubmit'

// 공고 등록 6단계(V3 시안 d13)의 단계 이름·칸 배치·'다음 단계로 갈 수 있는가' 규칙 — 화면과 분리한 순수 함수.
// 필수 검사 규칙은 새로 만들지 않고 기존 validatePostForm(웹 공고 등록과 같은 검사)을 그대로 쓴다.
export const POST_STEPS = ['Nội dung tuyển dụng', 'Điều kiện làm việc', 'Nơi làm việc', 'Hạn nộp · Cách ứng tuyển', 'Người liên hệ', 'Mô tả chi tiết tuyển dụng'] as const
export const POST_STEP_COUNT = POST_STEPS.length

/** 필수 검사에서 걸리는 칸이 몇 단계 화면에 있는가(화면 배치와 같아야 한다). */
export const FIELD_STEP: Record<PostFieldKey, number> = {
  title: 1, employment: 1, hires: 1,
  salary: 2, time: 2,
  company: 3, street: 3,
  age: 4, deadline: 4,
  phone: 5, zalo: 5,
  description: 6,
}

export const clampStep = (n: number): number => Math.min(POST_STEP_COUNT, Math.max(1, Math.trunc(n) || 1))

/** 아직 나오지 않은 뒤 단계의 필수 칸을 '통과하는 값'으로 바꾼 사본 — 기존 검사가 현재 단계 칸만 보게 한다(원본 form은 바꾸지 않는다). */
export function patchLaterSteps(form: PostForm, step: number): PostForm {
  const f: PostForm = { ...form }
  if (step < FIELD_STEP.salary) { f.salaryNegotiable = true; f.hoursNegotiable = true }
  if (step < FIELD_STEP.company) { f.company = f.company.trim() || '-'; f.street = '-'; f.ward = '-'; f.province = '-' }
  if (step < FIELD_STEP.age) { f.ageMin = ''; f.ageMax = ''; f.ongoing = true }
  if (step < FIELD_STEP.phone) { f.employerPhone = '0912345678'; f.zaloSameAsPhone = true }
  if (step < FIELD_STEP.description) f.work = f.work.trim() || '-'
  return f
}

export type StepGate = { ok: true } | { ok: false; message: string; field: PostFieldKey; step: number }

/** 이 단계에서 '다음'으로 갈 수 있는가: 현재(또는 앞) 단계 필수 칸이 비어 있으면 그 칸·단계와 기존 안내 문구를 돌려준다. */
export function stepGate(form: PostForm, step: number): StepGate {
  const checked = validatePostForm(patchLaterSteps(form, step), false)
  if (checked.ok) return { ok: true }
  return { ok: false, message: checked.message, field: checked.field, step: FIELD_STEP[checked.field] }
}

// ── 근무지역 3단계(성/시 → 구/군(옛 군·구 생활권) → 동·사)와 지도 핀 — 화면과 분리한 순수 함수.
// 자료는 기존 웹 지역 목록(vnProvinces·vnWards·vnDistricts)을 그대로 쓴다. 구/군은 좁혀 고르는 중간 단계일 뿐 저장 칸은 늘리지 않는다(주소는 기존 composeLocation).
export const districtsOf = (province: string): string[] => (province ? VN_DISTRICTS_BY_PROVINCE[province] ?? [] : [])

/** 구/군을 골랐으면 그 구/군의 동·사만, 안 골랐으면 그 성/시의 동·사 전체. 구/군 이름이 목록에 없으면 전체로 되돌린다. */
export function wardsFor(province: string, district: string): string[] {
  if (!province) return []
  const all = VN_WARDS_BY_PROVINCE[province] ?? []
  if (!district) return all
  return VN_WARDS_BY_DISTRICT[province]?.[district] ?? all
}

export type PinPoint = { lat: number; lng: number }
/** 베트남 영토(섬 포함)를 넉넉히 덮는 범위 — 이 밖의 좌표는 핀으로 저장하지 않는다. */
const VN_BOX = { latMin: 8, latMax: 24, lngMin: 102, lngMax: 118 }

/** 작성자가 지도에서 직접 고른 좌표만 통과시킨다(숫자가 아니거나 베트남 밖이면 null). 어떤 좌표도 대신 만들지 않는다. */
export function cleanPin(pin: PinPoint | null | undefined): PinPoint | null {
  if (!pin || !Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) return null
  if (pin.lat < VN_BOX.latMin || pin.lat > VN_BOX.latMax || pin.lng < VN_BOX.lngMin || pin.lng > VN_BOX.lngMax) return null
  return { lat: pin.lat, lng: pin.lng }
}
