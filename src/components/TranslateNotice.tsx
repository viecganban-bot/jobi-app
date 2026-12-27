// 상세 화면 번역 안내 1줄(대표 2026-12-13 확정 시안, 12-15 번역 2단계: 공고 글은 저장된 AI 번역이라 'AI 번역'으로 표시) — 베트남어가 아닐 때만. '원문 보기'는 상세 안을 베트남어로 바꿔 보여 주고 다시 누르면 돌아온다.
import { useLang } from '../lib/i18n'
import './LangSwitcher.css'

export function TranslateNotice({ original, onToggle }: { original: boolean; onToggle: () => void }) {
  const { selected: lang } = useLang()
  if (lang === 'vi') return null
  const ko = lang === 'ko'
  return <p className="jd2-translate-note" role="note">
    ⓘ {ko ? 'AI 번역' : 'AI translation'}
    <button type="button" onClick={onToggle}>{original ? (ko ? '번역 보기' : 'View translation') : (ko ? '원문 보기' : 'View original')}</button>
  </p>
}
