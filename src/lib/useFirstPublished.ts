import { useEffect, useState } from 'react'
import type { FirstPublished } from './firstPublished'
import { supabase } from './supabase'

const EMPTY: FirstPublished = new Map()
let loaded: Promise<FirstPublished> | null = null

/** 최근에 처음 공개된 순으로 1,000건. 더 오래된 공고는 최신순 정렬에서 게시 날짜를 쓴다. */
async function load(): Promise<FirstPublished> {
  const { data, error } = await supabase.from('job_first_published').select('job_id,published_at').order('published_at', { ascending: false }).limit(1000)
  if (error) throw new Error(error.message)
  return new Map((data ?? []).map(row => [`sb-${row.job_id}`, row.published_at as string]))
}

/** 조회에 실패하면 비어 있다 — 신규 칸은 숨고 최신순은 게시 날짜로 정렬된다. */
export function useFirstPublished(): FirstPublished {
  const [value, setValue] = useState<FirstPublished>(EMPTY)
  useEffect(() => {
    let cancelled = false
    loaded ??= load()
    loaded.then(next => { if (!cancelled) setValue(next) }).catch(() => { loaded = null })
    return () => { cancelled = true }
  }, [])
  return value
}
