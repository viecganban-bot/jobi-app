import type { KoreaJob, KoreaJobWorkLocation } from '../types/koreaJob'

const SALARY_UNIT: Record<string, string> = {
  hourly: '/giờ', daily: '/ngày', monthly: '/tháng', annual: '/năm',
}

/** salary_min/max가 있으면 구조화된 값을 우선 쓰고, 없으면 원문 salary로 fallback. */
export function formatKoreaSalary(job: Pick<KoreaJob, 'salary' | 'salary_min' | 'salary_max' | 'salary_type'>): string | null {
  if (job.salary_min != null || job.salary_max != null) {
    const unit = job.salary_type ? SALARY_UNIT[job.salary_type] ?? '' : ''
    const min = job.salary_min != null ? job.salary_min.toLocaleString('ko-KR') : null
    const max = job.salary_max != null ? job.salary_max.toLocaleString('ko-KR') : null
    if (min && max && min !== max) return `${min} - ${max} KRW${unit}`
    if (min || max) return `${min ?? max} KRW${unit}`
  }
  return job.salary
}

export function koreaJobDisplayTitle(job: Pick<KoreaJob, 'title' | 'title_vi'>): string | null {
  return job.title_vi || job.title
}

export function koreaJobDisplayDescription(job: Pick<KoreaJob, 'description' | 'description_vi'>): string | null {
  return job.description_vi || job.description
}

export function koreaJobDisplayLocation(job: Pick<KoreaJob, 'province' | 'district' | 'region'>): string | null {
  return job.province ? [job.province, job.district].filter(Boolean).join(' ') : job.region
}

// local_jobs.id와 korea_jobs.id는 서로 다른 bigint 시퀀스라 같은 저장 목록에
// 그대로 섞으면 숫자가 우연히 겹칠 수 있다 — "저장한 공고"(storage.ts,
// vgb_saved_job_ids)는 두 출처를 구분 없이 문자열 id 하나로 저장하므로,
// korea_jobs 쪽만 이 접두사를 붙여 저장한다.
const KOREA_SAVED_ID_PREFIX = 'kr-'

export function koreaSavedId(jobId: number): string {
  return `${KOREA_SAVED_ID_PREFIX}${jobId}`
}

/** "kr-123" -> 123, 접두사가 없거나 뒤가 양의 정수가 아니면(로컬 공고 id 등) null. */
export function parseKoreaSavedId(savedId: string): number | null {
  if (!savedId.startsWith(KOREA_SAVED_ID_PREFIX)) return null
  const rest = savedId.slice(KOREA_SAVED_ID_PREFIX.length)
  if (!/^\d+$/.test(rest)) return null
  const n = Number(rest)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

/** 한국 상세 지도 점(#1171 블록화 12 한국 경계): 한국 근무지 좌표를 한국 영역 안에서 직접 지도 점으로 만든다.
 *  예전에는 베트남 전용 jobCoords.resolveMapLocations를 불렀는데, 그 함수는 베트남 좌표 범위(위도 8~24)와 pointKind가 있는 점만 인정해
 *  한국 좌표는 항상 빈 결과였고, 화면이 points[0]을 바로 읽어 좌표가 있는 한국 공고 상세에서 오류가 날 수 있었다.
 *  geocode된 값만 쓰고(대략 위치를 지어내지 않음) 한국 영역 밖 좌표는 버린다. 화면 문구("vị trí gần đúng")에 맞춰 근사 표시(precise:false). */
export interface KoreaMapPoint { lat: number; lng: number; label?: string; precise: false }
export function koreaMapView(locations: Array<Pick<KoreaJobWorkLocation, 'raw_address' | 'lat' | 'lng'>>): { points: KoreaMapPoint[]; zoom: number } | null {
  const points: KoreaMapPoint[] = []
  for (const l of locations) {
    const { lat, lng } = l
    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) continue
    if (lat < 32 || lat > 39.5 || lng < 124 || lng > 132) continue
    points.push({ lat, lng, label: l.raw_address || undefined, precise: false })
  }
  return points.length ? { points, zoom: points.length > 1 ? 11 : 14 } : null
}
