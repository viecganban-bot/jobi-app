import { resolveMapLocations } from '../../lib/jobCoords'
import { provinceShortName } from '../../lib/jobArea'
import type { Job } from '../../types/job'
import type { AppJobAreas } from '../filters/applyFilters'

// 인기 지역 알바(핫플 알바) 집계 — 새 표 없이 이미 받아 온 공개 공고에서 계산한다(#1224).
// 지도 위치 절대 원칙: 확정 좌표(resolveMapLocations = 웹·앱 지도 핀과 같은 판정)가 있고 주소 글자도 있는 공고만 센다.
// 동·시 중심 같은 대략 위치로 채우지 않고, 지역 이름은 기존 행정구역 판정(lib/jobAreaWards.resolveJobArea)이 준 값만 쓴다.
export interface HotArea { key: string; label: string; province: string; ward: string | null; count: number }

export const HOT_AREA_LIMIT = 6
/** 상위 지역 건수가 이 값 미만이면 화면이 "아직 공고가 많지 않음" 안내를 덧붙인다(가짜 지역을 채우지 않고 있는 그대로 보여 줌). */
export const HOT_AREA_FEW = 3

/** 확정 좌표와 주소가 모두 있는 공고인가 — 지역 계산 대상. */
export function hasConfirmedPlace(job: Job): boolean {
  const addressed = !!job.location?.trim() || (job.workLocations ?? []).some((l) => !!l.rawAddress?.trim())
  return addressed && resolveMapLocations(job).points.length > 0
}

/** 지역 하나당 공고는 한 번만 센다. 동이 하나로 정해지면 동, 아니면 성·시(성이 하나일 때만). 그 밖은 지역 없음 → 집계 제외. */
export function computeHotAreas(jobs: readonly Job[], areas: AppJobAreas, limit = HOT_AREA_LIMIT): HotArea[] {
  const buckets = new Map<string, HotArea>()
  for (const job of new Map(jobs.map((j) => [j.id, j])).values()) {
    if (!hasConfirmedPlace(job)) continue
    const a = areas.get(job.id)
    if (!a || a.provinces.length !== 1) continue
    const province = a.provinces[0]
    const ward = a.wards.length === 1 ? a.wards[0] : null
    const short = provinceShortName(province)
    const key = ward ? province + '|' + ward : province
    const hit = buckets.get(key)
    if (hit) hit.count += 1
    else buckets.set(key, { key, label: ward ? ward + ' · ' + short : short, province, ward, count: 1 })
  }
  // 건수 많은 순, 동률은 이름순(새로고침마다 순서가 바뀌지 않게)
  return [...buckets.values()].sort((x, y) => y.count - x.count || x.label.localeCompare(y.label, 'vi')).slice(0, limit)
}
