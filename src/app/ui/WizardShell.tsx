import type { ReactNode } from 'react'
import { ChevronLeft } from 'lucide-react'

// 단계 마법사 공통 틀(V3 시안 d11 CV·d13 공고 등록): 상단 ← 제목 + n/N, 단계 막대, 'Bước n · 이름', 하단 고정 바.
// 스타일은 src/app/wizard.css(클래스 app-wz*). 입력 칸·검증·저장은 각 화면이 그대로 가진다.
export function WizardHeader({ title, step, total, onBack }: { title: string; step?: number; total?: number; onBack: () => void }) {
  return (
    <header className="app-wz__head">
      <button type="button" className="app-icon-btn" aria-label="Quay lại" onClick={onBack}><ChevronLeft size={24} aria-hidden /></button>
      <h1 className="app-wz__title">{title}</h1>
      {step !== undefined && total !== undefined && <span className="app-wz__count" aria-label={`Bước ${step} trên ${total}`}>{step}/{total}</span>}
    </header>
  )
}

export function WizardProgress({ step, total, label }: { step: number; total: number; label: string }) {
  return (
    <>
      <div className="app-wz__bars" aria-hidden>{Array.from({ length: total }, (_, i) => <i key={i} className={i < step ? 'app-on' : ''} />)}</div>
      <p className="app-wz__label" data-testid="app-wz-label"><b>Bước {step}</b> · {label}</p>
    </>
  )
}

/** 하단 고정 바: 왼쪽(선택) + 주 버튼. 하단 탭 대신 화면 아래에 붙는다. */
export function WizardBar({ children }: { children: ReactNode }) {
  return <div className="app-wz__bar">{children}</div>
}
