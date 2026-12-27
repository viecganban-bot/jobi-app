import { supabase } from './supabase'
import { zaloMeUrl } from './jobUtils'
import { toDbJobId } from './jobId'
import type { Job } from '../types/job'

export type ContactKind = 'phone' | 'zalo'
type ContactJob = Pick<Job, 'id'> & Partial<Pick<Job, 'employerPhone' | 'zalo'>>

export const contactHref = (kind: ContactKind, value: string): string => kind === 'phone' ? `tel:${value.replace(/\s/g, '')}` : zaloMeUrl(value)

/** 이미 손에 있는 연락처(기업 본인·관리자 미리보기)만. 공개 공고에는 없다. */
export function ownContact(job: ContactJob, kind: ContactKind): string | undefined {
  const phone = job.employerPhone?.trim() || undefined
  return kind === 'phone' ? phone : job.zalo?.trim() || phone
}

/** 대표 2026-12-22 「버튼을 누른 뒤에만」: 누른 순간 공고 하나의 값 하나만 받아 전화·Zalo로 잇는다. 받은 번호는 화면·상태에 남기지 않는다. */
export async function openJobContact(job: Pick<Job, 'id'>, kind: ContactKind): Promise<boolean> {
  // 새 창은 누른 순간에 열어야 막히지 않는다(번호를 받은 뒤에 열면 브라우저가 팝업으로 막음).
  const win = kind === 'zalo' ? window.open('', '_blank') : null
  if (win) win.opener = null
  try {
    const { data, error } = await supabase.rpc('public_job_contact', { p_id: toDbJobId(job.id), p_kind: kind })
    if (error) throw error
    const value = typeof data === 'string' ? data.trim() : ''
    if (!value) throw new Error('no contact')
    const href = contactHref(kind, value)
    if (win) win.location.replace(href)
    else window.location.assign(href)
    return true
  } catch {
    win?.close()
    return false
  }
}
