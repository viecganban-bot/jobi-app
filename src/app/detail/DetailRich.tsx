import type { ReactNode } from 'react'
import { Banknote, Bus, BedDouble, CalendarCheck, CheckCircle2, ChefHat, ChevronRight, ChartNoAxesColumnIncreasing, ClipboardCheck, Clock, Fuel, Gift, House, Mail, MessageCircle, Package, Phone, Settings, ShieldCheck, Sparkles, Truck, Users, Utensils } from 'lucide-react'
import type { DetailSection } from '../../lib/jobDetailSections'
import { richEmphasis, richLineIcon, richProcessSteps, type RichIcon } from '../../lib/detailRich'
import type { DetailBenefit } from './detailModel'

// 상세 ④ 꾸민 본문(웹 DetailRich와 같은 규칙: lib/detailRich의 줄 아이콘·채용 절차·상여 알약). 글·숫자는 원문 그대로, 지어내지 않는다.
const ICONS: Record<RichIcon, typeof Settings> = {
  operate: Settings, pack: Package, check: ClipboardCheck, clean: Sparkles, time: Clock, drive: Truck, cash: Banknote,
  serve: Utensils, cook: ChefHat, people: Users, chat: MessageCircle, mail: Mail, phone: Phone, dot: CheckCircle2,
}
const BENEFIT_ICONS: Record<string, typeof Settings> = { bus: Bus, dorm: BedDouble, meal: Utensils, attendance: CalendarCheck, housing: House, fuel: Fuel, performance: ChartNoAxesColumnIncreasing }

function emphasize(line: string): ReactNode {
  const { label, segments } = richEmphasis(line) // 조각 나누기는 lib/detailRich 공통(#1171), 화면은 클래스만 입힌다
  const money = segments.map((p, i) => (i % 2 ? <span key={i} className="app-rich__o">{p}</span> : p))
  return label ? <><span className="app-rich__b">{label}:</span> {money}</> : money
}

export default function DetailRich({ periodLabel, salaryText, overtimeNote, pill, sections, benefits, insurance }: {
  periodLabel?: string; salaryText?: string; overtimeNote?: string; pill?: string; sections: DetailSection[]; benefits: DetailBenefit[]; insurance: string[]
}) {
  const contact = sections.find((s) => s.label === 'Liên hệ')
  const body = sections.filter((s) => s !== contact)
  const tiles = [...benefits.filter((b) => b.active).map((b) => ({ key: b.key, label: b.label, Icon: BENEFIT_ICONS[b.key] ?? Gift })), ...(insurance.length ? [{ key: 'ins', label: insurance.join(' · '), Icon: ShieldCheck }] : [])]
  return (
    <div className="app-rich">
      {salaryText && (
        <div className="app-rich__hero">
          {periodLabel && <small>{periodLabel}</small>}
          <b>{salaryText}</b>
          {pill && <span className="app-rich__pill">{pill}</span>}
          {overtimeNote && <span className="app-rich__note">*{overtimeNote}</span>}
        </div>
      )}
      {body.map((sec) => {
        const steps = sec.key === '06' ? richProcessSteps(sec.lines) : []
        return (
          <section key={sec.key} className="app-rich__sec">
            <h3 className="app-rich__h">{sec.label}</h3>
            {steps.length >= 2 && <div className="app-rich__flow">{steps.map((s, i) => <span key={s} className="app-rich__step">{i > 0 && <ChevronRight size={14} aria-hidden />}{s}</span>)}</div>}
            {sec.lines.map((line, i) => { const Icon = ICONS[richLineIcon(line, sec.key)]; return <p key={i} className="app-rich__card"><Icon size={20} strokeWidth={1.8} aria-hidden /><span>{emphasize(line)}</span></p> })}
          </section>
        )
      })}
      {tiles.length > 0 && (
        <section className="app-rich__sec"><h3 className="app-rich__h">Phúc lợi</h3>
          <div className="app-rich__tiles">{tiles.map(({ key, label, Icon }) => <div key={key} className="app-rich__tile"><Icon size={26} strokeWidth={1.7} aria-hidden /><span>{label}</span></div>)}</div>
        </section>
      )}
      {/* 대표 2026-12-08: 하단 전화번호 노출 삭제 — 아래 Gọi ngay 전화 버튼(번호)을 두지 않는다. 연락은 하단 고정 바의 Gọi·Zalo 버튼으로만. */}
      {contact && contact.lines.length > 0 && (
        <section className="app-rich__sec"><h3 className="app-rich__h">Liên hệ</h3>
          {contact.lines.map((line, i) => <p key={i} className="app-rich__contact">{emphasize(line)}</p>)}
        </section>
      )}
    </div>
  )
}
