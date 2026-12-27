// 언어 버튼(대표 2026-12-13 확정 시안): PC는 로그인 버튼 왼쪽 '🌐 한국어 ▾', 모바일 웹은 검색 아이콘 왼쪽(대표 12-13 후속: 버튼 글자는 고른 언어 이름 그대로). 누르면 3개 언어 목록.
import { useEffect, useRef, useState } from 'react'
import { LANGS, useLang } from '../lib/i18n'
import './LangSwitcher.css'

export function LangSwitcher({ compact = false }: { compact?: boolean }) {
  const { selected: lang, setLang } = useLang()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  const cur = LANGS.find((l) => l.code === lang) ?? LANGS[0]
  return <div className={`lang-switch${compact ? ' lang-switch--compact' : ''}`} ref={ref}>
    <button type="button" className="lang-switch__btn" aria-haspopup="listbox" aria-expanded={open} aria-label="Ngôn ngữ / 언어 / Language" onClick={() => setOpen((o) => !o)}>
      <span aria-hidden>🌐</span> {cur.label}{!compact && <span className="lang-switch__caret" aria-hidden>▾</span>}
    </button>
    {open && <ul className="lang-switch__menu" role="listbox">
      {LANGS.map((l) => <li key={l.code} role="option" aria-selected={l.code === lang}>
        <button type="button" className={l.code === lang ? 'is-current' : ''} onClick={() => { setLang(l.code); setOpen(false) }}>{l.label}{l.code === lang && ' ✓'}</button>
      </li>)}
    </ul>}
  </div>
}
