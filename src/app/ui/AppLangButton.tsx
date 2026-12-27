import { useEffect, useRef, useState } from 'react'
import { LANGS, useLang } from '../../lib/i18n'

// 앱 언어 버튼(대표 2026-12-22): 웹과 같은 언어 목록·같은 저장 값(lib/i18n — 웹 LangSwitcher와 같은 사전·같은 화면 글자 바꾸기). 모양만 앱 것.
export default function AppLangButton() {
  const { selected, setLang } = useLang()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  const cur = LANGS.find((l) => l.code === selected) ?? LANGS[0]
  return (
    <div className="app-lang" ref={ref}>
      <button type="button" className="app-lang__btn" aria-haspopup="listbox" aria-expanded={open} aria-label="Ngôn ngữ / 언어 / Language" onClick={() => setOpen((o) => !o)}>
        <span aria-hidden>🌐</span> {cur.short}
      </button>
      {open && (
        <ul className="app-lang__menu" role="listbox">
          {LANGS.map((l) => (
            <li key={l.code} role="option" aria-selected={l.code === selected}>
              <button type="button" className={l.code === selected ? 'app-on' : ''} onClick={() => { setLang(l.code); setOpen(false) }}>{l.label}{l.code === selected && ' ✓'}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
