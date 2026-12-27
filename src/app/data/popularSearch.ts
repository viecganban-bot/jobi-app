import { supabase } from '../../lib/supabase'
import { normalizeSearchTerm } from './searchTermNormalize'

// 인기 검색어(이슈 #1225): 검색을 실행하면 정규화한 검색어를 익명으로 집계하고, 최근 기간 상위 목록을 읽는다.
// 서버(DB 함수 record_search_term / top_search_terms)가 같은 규칙으로 다시 검증한다 — 여기는 불필요한 호출을 줄이는 1차 걸러내기.
// 사용자·기기 식별 정보는 보내지 않는다(검색어 글자 하나만 보낸다).

/** 검색 실행 기록. 실패해도 검색 화면에는 영향이 없다(조용히 무시). */
export async function recordSearchTerm(raw: string): Promise<void> {
  const term = normalizeSearchTerm(raw)
  if (!term) return
  try { await supabase.rpc('record_search_term', { p_term: term }) } catch { /* 집계 실패는 검색을 막지 않는다 */ }
}

/** 최근 7일 상위 검색어(서버가 최소 횟수 미만·제외어를 이미 걸러 준다). 실패·빈 결과는 빈 목록 — 호출한 쪽이 업종 이름 대체를 유지한다. */
export async function fetchPopularSearchTerms(limit = 8): Promise<string[]> {
  try {
    const { data, error } = await supabase.rpc('top_search_terms', { p_limit: limit })
    if (error || !Array.isArray(data)) return []
    return (data as { term?: unknown }[]).map((r) => r.term).filter((t): t is string => typeof t === 'string' && t.length > 0).slice(0, limit)
  } catch { return [] }
}
