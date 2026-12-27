import { useEffect, useState } from 'react'
import { supabase } from './supabase'

/** 유료 공고 등급(대표 2026-12-23): A = 메인 맨 위 칸(기존), B = 이미지형, C = 기본형 */
export type PremiumTier = 'A' | 'B' | 'C'
export const PREMIUM_TIERS: readonly PremiumTier[] = ['A', 'B', 'C']
export type PremiumIds = Record<PremiumTier, string[]>
const NONE: PremiumIds = { A: [], B: [], C: [] }

/** 등급별 유료 공고 번호(최근 지정 순). 등급 칸이 아직 없는 DB(migration 적용 전)면 기존처럼 모두 A로 본다. */
export async function fetchPremiumJobIds(): Promise<PremiumIds> {
  const read = (columns: string) => supabase.from('job_premium').select(columns).is('ended_at', null).order('started_at', { ascending: false })
  let { data, error } = await read('job_id,tier')
  if (error?.code === '42703') ({ data, error } = await read('job_id'))
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as unknown as { job_id: number; tier?: PremiumTier }[]
  const of = (tier: PremiumTier) => rows.filter(row => (row.tier ?? 'A') === tier).map(row => `sb-${row.job_id}`)
  return { A: of('A'), B: of('B'), C: of('C') }
}

/** 조회에 실패하면 유료 없음으로 본다(A·B·C 칸 모두 일반 공고로 채워진다). */
export function usePremiumJobIds(): PremiumIds {
  const [ids, setIds] = useState<PremiumIds>(NONE)
  useEffect(() => {
    let cancelled = false
    fetchPremiumJobIds().then(next => { if (!cancelled) setIds(next) }).catch(() => {})
    return () => { cancelled = true }
  }, [])
  return ids
}
