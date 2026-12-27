// 공고 내용 번역 2단계(대표 2026-12-15): 저장된 번역(public.job_translations)을 화면에서 읽는다. 화면은 AI를 부르지 않는다.
// 베트남어를 고르면 아무것도 읽지 않는다. 번역이 없거나 읽기에 실패하면 원문 그대로(빈칸을 만들지 않음).
// 열쇠 규칙은 번역기와 같은 src/lib/jobTranslation.ts 한 곳. 읽은 짝은 화면 번역기(i18n)에도 올려, 공고 글을 자르거나 이어 그린 곳
// (급여 줄·근무조건 조각·복리후생 이름표·요약 칸)도 사전과 같은 길로 바뀐다. tr()은 짝 → 사전(조각·급여 단위) 순으로 찾는다.
import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'
import { lookup, registerJobPairs, useLang, type Lang } from './i18n'
import { translationLookup, type TrLang } from './jobTranslation'
import { toDbJobId } from './jobId'

const isTr = (l: Lang): l is TrLang => l === 'ko' || l === 'en'
const identity = (s: string) => s

// 상세: 공고 하나의 번역 짝(언어·공고마다 한 번 읽고 기억)
const pairsCache = new Map<string, Promise<Record<string, string> | null>>()
function loadPairs(jobId: number, lang: TrLang): Promise<Record<string, string> | null> {
  const key = `${lang}:${jobId}`
  let p = pairsCache.get(key)
  if (!p) {
    p = Promise.resolve(supabase.rpc('public_job_pairs', { p_id: jobId, p_lang: lang }))   // 번호·담당자 줄의 짝은 DB가 뺀다(대표 2026-12-22)
     
      .then(({ data, error }) => (error || !data ? null : (data as Record<string, string>)))
      .catch(() => null)
    p.then((v) => { if (v === null) pairsCache.delete(key) }) // 없음·실패는 다음 방문에 다시 읽음(번역은 주기적으로 생김)
    pairsCache.set(key, p)
  }
  return p
}

/** 이 공고의 화면 글자 번역기: tr(베트남어 글자) → 번역 또는 원문. */
export function useJobTranslation(id: number | string | undefined): (text: string) => string {
  const { lang } = useLang()
  const n = id === undefined ? NaN : toDbJobId(String(id))   // 화면 Job.id는 'sb-<번호>'(jobId.ts) — 번호가 아니면 읽지 않음
  const jobId = Number.isInteger(n) && n > 0 ? n : undefined
  const [pairs, setPairs] = useState<Record<string, string> | null>(null)
  useEffect(() => {
    setPairs(null)
    if (!jobId || !isTr(lang)) return
    let alive = true
    void loadPairs(jobId, lang).then((p) => { if (alive) setPairs(p) })
    return () => { alive = false }
  }, [jobId, lang])
  useEffect(() => (pairs && isTr(lang) ? registerJobPairs(lang, pairs) : undefined), [pairs, lang])
  return useMemo(() => {
    if (!isTr(lang)) return identity
    const look = translationLookup(pairs)
    return (text: string) => look(text) ?? lookup(lang, text) ?? text
  }, [pairs, lang])
}

// 목록: 카드 제목 번역 + 목록 화면 글자 짝(card: 제목·카드 급여 글자) 전체(언어마다 한 번). 상세 짝(pairs)은 읽지 않는다.
// card 짝은 화면 번역기에 올려 카드 급여·지도 목록 제목처럼 목록에 보이는 공고 글이 같은 길로 바뀐다(2026-12-15 운영 검증: 목록 글이 베트남어로 남음).
const titleCache = new Map<TrLang, Promise<Map<number, string>>>()
async function readTitles(lang: TrLang, cols: string): Promise<{ rows: { job_id: number; title: string | null; card?: Record<string, string> | null }[]; ok: boolean }> {
  const rows: { job_id: number; title: string | null; card?: Record<string, string> | null }[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('job_translations').select(cols).eq('lang', lang).range(from, from + 999)
    if (error) return { rows, ok: false }
    rows.push(...((data ?? []) as unknown as typeof rows))
    if (!data || data.length < 1000) return { rows, ok: true }
  }
}
function loadTitles(lang: TrLang): Promise<Map<number, string>> {
  let p = titleCache.get(lang)
  if (!p) {
    p = (async () => {
      let r = await readTitles(lang, 'job_id,title,card')
      if (!r.ok) r = await readTitles(lang, 'job_id,title')   // card 칸이 아직 없는 DB(배포 순서)면 제목만
      const out = new Map<number, string>()
      const card: Record<string, string> = {}
      for (const row of r.rows) {
        if (row.title) out.set(Number(row.job_id), String(row.title).replace(/^[\s\])】]+/u, ''))   // 회사 이름을 뗀 자리에 남은 닫는 괄호(예전 번역)
        Object.assign(card, row.card ?? {})
      }
      if (Object.keys(card).length) registerJobPairs(lang, card)   // 언어마다 한 번(캐시와 같은 수명)
      return out
    })().catch(() => new Map<number, string>())
    titleCache.set(lang, p)
  }
  return p
}

/** 카드 제목 번역: title(공고 번호) → 번역 또는 null(원문 그대로). */
export function useJobTitleTranslations(): (jobId: number | string) => string | null {
  const { lang } = useLang()
  const [titles, setTitles] = useState<Map<number, string> | null>(null)
  useEffect(() => {
    setTitles(null)
    if (!isTr(lang)) return
    let alive = true
    void loadTitles(lang).then((m) => { if (alive) setTitles(m) })
    return () => { alive = false }
  }, [lang])
  return useMemo(() => (jobId: number | string) => titles?.get(toDbJobId(String(jobId))) ?? null, [titles])
}
