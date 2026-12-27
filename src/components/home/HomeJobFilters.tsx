import { useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import { parseJobSearchParamsFromQueryString } from '../../lib/jobSearch'

/** 메뉴 링크(?duration=·?pledge=1)의 거르기 조건. 메인의 조건 칸은 Lee 2026-12-20 지시로 뺐다. */
export function useHomeJobConditions() {
  const { search } = useLocation()
  return useMemo(() => {
    const { jobDurations, pledgeOnly } = parseJobSearchParamsFromQueryString(search)
    return { jobDurations, pledgeOnly }
  }, [search])
}
