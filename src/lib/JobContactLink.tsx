import { useState, type ReactNode } from 'react'
import { contactHref, openJobContact, ownContact, type ContactKind } from './jobContact'
import type { Job } from '../types/job'

/** 전화·Zalo 단추 공용 부품(웹·앱). 번호는 링크·초기 HTML에 없고 누른 순간에만 받는다(대표 2026-12-22). 모양은 부르는 쪽 className 그대로. */
export default function JobContactLink({ job, kind, className, title, label, children }: {
  job: Pick<Job, 'id'> & Partial<Pick<Job, 'employerPhone' | 'zalo'>>
  kind: ContactKind
  className?: string
  title?: string
  label?: string
  children: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const own = ownContact(job, kind)   // 기업 본인·관리자 화면처럼 번호를 이미 받은 경우만 보통 링크
  if (own) return <a href={contactHref(kind, own)} {...(kind === 'zalo' ? { target: '_blank', rel: 'noopener noreferrer' } : {})} data-contact={kind} className={className} title={title} aria-label={label}>{children}</a>
  return (
    <a href="#" role="button" data-contact={kind} className={className} title={title} aria-label={label} aria-busy={busy || undefined}
      onClick={(e) => {
        e.preventDefault()
        if (busy) return
        setBusy(true)
        void openJobContact(job, kind).then((ok) => {
          setBusy(false)
          if (!ok) window.alert('Chưa lấy được thông tin liên hệ. Vui lòng thử lại.')
        })
      }}>
      {children}
    </a>
  )
}
