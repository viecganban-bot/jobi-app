import { KOREA_SITE_URL } from './koreaSite.ts'

/** PC 메인 배너에 보이는 한국 일자리. 한국 사이트가 지금 공개된 글 중 급여·하는 일·곳이 적힌 것만 준다(korea-site api/hero-jobs). */
type Txt = { vi: string; ko: string; en: string }
export interface KoreaHeroJob { id: string; pay: { unit: 'hour' | 'day' | 'month'; min: number }; role: Txt; place: Txt }

const isTxt = (v: unknown): v is Txt => !!v && ['vi', 'ko', 'en'].every(l => typeof (v as Record<string, unknown>)[l] === 'string' && (v as Record<string, string>)[l].trim() !== '')

/** 모양이 맞는 글만 쓴다. 하나도 없으면 빈 목록(배너는 한국 일자리로 가는 버튼만 보인다). */
export function readHeroJobs(body: unknown): KoreaHeroJob[] {
  const jobs = (body as { jobs?: unknown } | null)?.jobs
  return (Array.isArray(jobs) ? jobs : []).filter((j): j is KoreaHeroJob =>
    /^[0-9a-f-]{36}$/.test(String(j?.id)) && ['hour', 'day', 'month'].includes(j.pay?.unit) && Number.isInteger(j.pay?.min) && j.pay.min > 0 && isTxt(j.role) && isTxt(j.place))
}

export async function fetchHeroJobs(): Promise<KoreaHeroJob[]> {
  try {
    const res = await fetch(`${KOREA_SITE_URL}/api/hero-jobs`, { signal: AbortSignal.timeout(20000) })
    return res.ok ? readHeroJobs(await res.json()) : []
  } catch { return [] }
}
