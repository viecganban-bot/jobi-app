// 고객센터 1:1 문의 데이터(Lee 2026-11-08 6번, #1171 블록 10 회원·지원의 쓰기 입구 한 곳).
// 예전에는 웹 문의 화면(ServicePages)과 관리자 문의 목록(AdminInquiries)이 표를 직접 읽고 썼다. 접근 제어는 서버(RLS: 넣기는 누구나·읽기·처리는 관리자)가 지킨다.
import { supabase } from './supabase'

export type InquiryAudience = 'seeker' | 'employer'
export type InquiryStatus = 'new' | 'done'
export type Inquiry = { id: number; created_at: string; audience: InquiryAudience; category: string; name: string; contact: string; message: string; status: InquiryStatus; admin_note: string | null }

/** 문의 넣기(글자 길이는 서버 제약과 같은 기준으로 자름). 실패하면 오류를 돌려준다. */
export async function submitInquiry(input: { audience: InquiryAudience; category: string; name: string; contact: string; message: string }): Promise<{ error: Error | null }> {
  const { error } = await supabase.from('support_inquiries').insert({ audience: input.audience, category: input.category, name: input.name.trim().slice(0, 100), contact: input.contact.trim().slice(0, 200), message: input.message.trim().slice(0, 4000) })
  return { error: error ? new Error(error.message) : null }
}

/** 관리자 문의 목록(최근 200건). */
export async function listInquiries(): Promise<{ rows: Inquiry[]; error: string | null }> {
  const { data, error } = await supabase.from('support_inquiries').select('id,created_at,audience,category,name,contact,message,status,admin_note').order('created_at', { ascending: false }).limit(200)
  return error ? { rows: [], error: error.message } : { rows: (data ?? []) as Inquiry[], error: null }
}

/** 관리자 처리 상태 바꾸기. */
export async function setInquiryStatus(id: number, status: InquiryStatus): Promise<string | null> {
  const { error } = await supabase.from('support_inquiries').update({ status }).eq('id', id)
  return error ? error.message : null
}
