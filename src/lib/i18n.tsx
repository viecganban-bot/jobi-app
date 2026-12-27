// 웹 3개 국어(베트남어·한국어·영어) — 대표 2026-12-13 확정 시안, 같은 날 "사이트 전체 화면 빠짐없이" 지시.
// 사전은 베트남어 원문 글자를 열쇠로 쓴다(사전에 없는 글자는 원문 그대로 — 회사 이름·주소·자유 서술은 사전에 넣지 않는다).
// 두 길이 같은 사전 한 곳을 쓴다: ① <T>·useT()로 감싼 글자 ② 화면 전체 글자 바꾸기(startDomTranslator) — 상수·오류 문구·수치 결합 문구처럼
// 감싸지 않은 글자도 화면에 나온 그대로 사전과 맞으면 바꾼다. translate="no" 영역(공고 원문·회사 이름·주소·게시글)과 '원문 보기' 영역은 바꾸지 않는다.
// 서버 그림(SSR)은 늘 베트남어로 그리고, 브라우저가 붙은 뒤 이 기기에 저장한 언어로 바꾼다(hydration 불일치 방지). 사전은 고른 언어만 늦게 불러온다.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { kvLocal } from './kvStore'

import { compileDict, lookupIn, onJobPairs, type Dict, type Lang } from './i18nLookup'
export { compileDict, lookupIn, localizeSalaryUnits, registerJobPairs } from './i18nLookup'
export type { Lang } from './i18nLookup'
export const LANGS: readonly { code: Lang; label: string; short: string }[] = [
  { code: 'vi', label: 'Tiếng Việt', short: 'VI' },
  { code: 'ko', label: '한국어', short: 'KO' },
  { code: 'en', label: 'English', short: 'EN' },
]
const LOADED: Partial<Record<Exclude<Lang, 'vi'>, Dict>> = {}
const STORE_KEY = 'vgb:lang'

async function loadDict(lang: Exclude<Lang, 'vi'>): Promise<void> {
  if (LOADED[lang]) return
  const raw = lang === 'ko' ? (await import('../data/i18n/ko')).KO : (await import('../data/i18n/en')).EN
  LOADED[lang] = compileDict(raw, lang)
}

export const lookup = (lang: Lang, text: string): string | null => lang === 'vi' ? null : lookupIn(LOADED[lang], text)

/** 사전 한 곳. vars는 {이름} 자리에 넣는다(사전 열쇠도 같은 {이름} 모양). */
export function translate(lang: Lang, vi: string, vars?: Record<string, string | number>): string {
  let s = lang === 'vi' ? vi : LOADED[lang]?.exact[vi] ?? vi
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v))
  return s
}

/** ' · '로 이은 구조화 값(업종 묶음·복리후생 목록)을 조각마다 사전으로 — 사전에 없는 조각은 그대로. */
export function translateJoined(lang: Lang, text: string, sep = ' · '): string {
  return lang === 'vi' ? text : text.split(sep).map((p) => translate(lang, p.trim())).join(sep)
}

/** lang = 이 화면 조각에 보이는 언어, selected = 사용자가 고른 언어('원문 보기' 안에서도 그대로). */
type Ctx = { lang: Lang; selected: Lang; setLang: (l: Lang) => void }
const LangContext = createContext<Ctx>({ lang: 'vi', selected: 'vi', setLang: () => {} })

// ── 화면 전체 글자 바꾸기 ─────────────────────────────────────────────
const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'] as const
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'NOSCRIPT', 'CODE', 'PRE'])
const SKIP_SEL = '[translate="no"],[data-lang-original],[contenteditable="true"]'
const skipped = (el: Element | null): boolean => !el || SKIP_TAGS.has(el.tagName) || !!el.closest(SKIP_SEL)

function startDomTranslator(lang: Lang): () => void {
  const texts = new Map<Text, { orig: string; shown: string }>()
  const attrs = new Map<Element, Map<string, { orig: string; shown: string }>>()
  const doText = (n: Text) => {
    const cur = n.nodeValue ?? ''
    if (texts.get(n)?.shown === cur) return
    if (skipped(n.parentElement)) return
    const t = lookup(lang, cur)
    if (t === null) { texts.delete(n); return }
    const shown = (cur.match(/^\s*/)?.[0] ?? '') + t + (cur.match(/\s*$/)?.[0] ?? '')
    if (shown === cur) return
    texts.set(n, { orig: cur, shown })
    n.nodeValue = shown
  }
  const doAttrs = (el: Element) => {
    if (skipped(el)) return
    for (const a of ATTRS) {
      const cur = el.getAttribute(a)
      if (!cur || attrs.get(el)?.get(a)?.shown === cur) continue
      const t = lookup(lang, cur)
      if (t === null || t === cur) continue
      const m = attrs.get(el) ?? new Map<string, { orig: string; shown: string }>()
      m.set(a, { orig: cur, shown: t }); attrs.set(el, m)
      el.setAttribute(a, t)
    }
  }
  const walk = (root: Node) => {
    if (root.nodeType === Node.TEXT_NODE) { doText(root as Text); return }
    if (root.nodeType !== Node.ELEMENT_NODE) return
    const el = root as Element
    doAttrs(el)
    el.querySelectorAll('[placeholder],[title],[aria-label],[alt]').forEach(doAttrs)
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = w.nextNode(); n; n = w.nextNode()) doText(n as Text)
  }
  const restore = (only?: (n: Node) => boolean) => {
    texts.forEach((r, n) => { if (!only || only(n)) { if (n.nodeValue === r.shown) n.nodeValue = r.orig; texts.delete(n) } })
    attrs.forEach((m, el) => { if (!only || only(el)) { m.forEach((r, a) => { if (el.getAttribute(a) === r.shown) el.setAttribute(a, r.orig) }); attrs.delete(el) } })
  }
  const pending = new Set<Node>()
  let full = false
  let raf = 0
  const flush = () => {
    raf = 0
    if (full) {
      // '원문 보기' 켜고 끔: 그 영역 안에서 바꾼 글자를 되돌린 뒤 전체를 다시 본다
      full = false; pending.clear()
      restore((n) => n.isConnected && skipped(n.nodeType === Node.TEXT_NODE ? (n as Text).parentElement : n as Element))
      walk(document.body)
    } else {
      pending.forEach((n) => { if (n.isConnected) walk(n) })
      pending.clear()
    }
    restore((n) => !n.isConnected)
    obs.takeRecords()
  }
  const obs = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'attributes' && r.attributeName === 'data-lang-original') full = true
      else if (r.type === 'childList') r.addedNodes.forEach((n) => pending.add(n))
      else pending.add(r.target)
    }
    if (!raf) raf = requestAnimationFrame(flush)
  })
  const offPairs = onJobPairs(() => { walk(document.body); obs.takeRecords() })
  walk(document.body)
  obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS, 'data-lang-original'] })
  return () => { offPairs(); obs.disconnect(); if (raf) cancelAnimationFrame(raf); restore() }
}

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>('vi')
  const [ready, setReady] = useState<Lang>('vi')
  useEffect(() => {
    try { const v = kvLocal.get(STORE_KEY); if (v === 'ko' || v === 'en') setLangState(v) } catch { /* 저장소 없음 — 베트남어 */ }
  }, [])
  useEffect(() => {
    if (typeof document !== 'undefined') document.documentElement.lang = lang
    if (lang === 'vi') { setReady('vi'); return }
    let alive = true
    loadDict(lang).then(() => { if (alive) setReady(lang) }).catch(() => { /* 사전을 못 불러오면 베트남어 그대로 */ })
    return () => { alive = false }
  }, [lang])
  useEffect(() => {
    if (ready === 'vi' || ready !== lang || typeof document === 'undefined') return
    return startDomTranslator(ready)
  }, [ready, lang])
  const setLang = useCallback((l: Lang) => { setLangState(l); try { kvLocal.set(STORE_KEY, l) } catch { /* 저장 못 해도 이번 화면은 바뀜 */ } }, [])
  // 언어 버튼 글자는 고른 즉시(selected), 화면 글자는 사전이 준비된 뒤(lang) 바뀐다
  const shown: Lang = ready === lang ? lang : 'vi'
  const value = useMemo(() => ({ lang: shown, selected: lang, setLang }), [shown, lang, setLang])
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>
}

/** 상세 화면 '원문 보기': 그 안만 베트남어로 보여 준다(저장한 언어는 그대로). 화면 전체 바꾸기는 data-lang-original 영역을 건너뛴다. */
export function LangScope({ lang, children }: { lang: Lang; children: ReactNode }) {
  const outer = useContext(LangContext)
  const value = useMemo(() => ({ ...outer, lang }), [outer, lang])
  return <LangContext.Provider value={value}>
    <div style={{ display: 'contents' }} data-lang-original={lang === 'vi' && outer.selected !== 'vi' ? '' : undefined}>{children}</div>
  </LangContext.Provider>
}

export function useLang(): Ctx { return useContext(LangContext) }

export function useT() {
  const { lang } = useContext(LangContext)
  return useCallback((vi: string, vars?: Record<string, string | number>) => translate(lang, vi, vars), [lang])
}

/** 화면 글자 한 조각을 사전으로 — <T>Việc làm</T>. 글자가 아니면 그대로. */
export function T({ children }: { children?: ReactNode }) {
  const t = useT()
  return <>{typeof children === 'string' ? t(children) : children}</>
}
