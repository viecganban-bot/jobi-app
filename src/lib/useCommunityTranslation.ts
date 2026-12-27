// 커뮤니티 글·댓글·평가의 저장된 번역을 읽는다(화면은 AI를 부르지 않음). 베트남어를 고르면 읽지 않고, 번역이 아직 없으면 원문 그대로.
import { useCallback, useEffect, useState } from 'react'
import { translateLines } from './communityText'
import { useLang } from './i18n'
import { supabase } from './supabase'

export type CommunityTr = (id: string, text: string) => string
export function useCommunityTranslation(kind: 'post' | 'comment' | 'review', ids: string[]): CommunityTr {
  const { lang } = useLang()
  const [rows, setRows] = useState<{ lang: string; pairs: Map<string, Record<string, string>> }>()
  const key = ids.slice(0, 100).join(',')
  useEffect(() => {
    if (lang === 'vi' || !key) return
    let alive = true
    supabase.from('community_translations').select('ref_id,pairs').eq('kind', kind).eq('lang', lang).in('ref_id', key.split(','))
      .returns<{ ref_id: string; pairs: Record<string, string> }[]>()
      .then(({ data }) => { if (alive && data) setRows({ lang, pairs: new Map(data.map((r) => [r.ref_id, r.pairs])) }) })
    return () => { alive = false }
  }, [kind, lang, key])
  return useCallback((id, text) => (rows?.lang === lang ? translateLines(text, rows.pairs.get(id)) : text), [rows, lang])
}
