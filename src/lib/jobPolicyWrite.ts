import type { SupabaseClient } from '@supabase/supabase-js'
import { assertJobPublishable, assertPublicJobWrite } from './jobPostingPolicy.mjs'

// App-side preflight only: separate read/write is NOT atomic DB enforcement.
export async function readJobForPolicy(client: SupabaseClient, id: string | number) {
  const { data, error } = await client.from('local_jobs')
    .select('title,company,category,salary,active,admin_hidden')
    .eq('id', id).single()
  if (error || !data) throw new Error(error?.message ?? 'Không đọc được tin để kiểm tra.')
  if (typeof data.active !== 'boolean' || typeof data.admin_hidden !== 'boolean')
    throw new Error('Không xác định được trạng thái công khai của tin.')
  // 설명은 기업 본인·관리자만 읽는 함수로(대표 2026-12-22). 못 읽으면 빈 글로 검사하지 않고 멈춘다.
  if ('description' in data) return data as typeof data & { description: string | null }
  const own = await client.rpc('job_private_fields', { p_ids: [Number(id)] })
  const row = own.data?.[0]
  if (own.error || !row) throw new Error('Không đọc được tin để kiểm tra.')
  return { ...data, description: row.description as string | null }
}
export async function checkedLocalJobUpdate(
  client: SupabaseClient, id: string | number, patch: Record<string, unknown>,
) {
  const previous = await readJobForPolicy(client, id)
  assertPublicJobWrite(previous, patch)
  return client.from('local_jobs').update(patch).eq('id', id)
}
// 공고 등록은 DB 입구 public.ingest_job 하나만 (Lee 2026-10-29). local_jobs에 직접 INSERT하면 DB가 거부한다.
// 원문(source_text): 붙여 넣은 글이 있으면 그 글, 없으면 입력한 칸을 그대로 묶은 글(Lee 2026-10-29 확인).
// 직업코드·근거 칸은 원문이 아니다(#717 B): 원문에 넣으면 근거가 '원문에 있음' 검사를 스스로 통과한다 — 근거는 제목·업무 내용 글자여야 한다.
const NOT_SOURCE = new Set(['guest_manage_token', 'employer_id', 'lat', 'lng', 'images', 'image_url', 'active', 'admin_hidden', 'origin', 'posted_at', 'occupation_code', 'occupation_evidence'])
export function ingestSourceText(fields: Record<string, unknown>, pastedText?: string): string {
  const pasted = pastedText?.trim()
  if (pasted) return pasted
  return Object.entries(fields)
    .filter(([key, value]) => !NOT_SOURCE.has(key) && value != null && String(value).trim() !== '')
    .map(([key, value]) => `${key}: ${String(value).trim()}`)
    .join('\n')
}
/** 등록 성공 화면 안내(#717 A안, Lee 2026-11-25): 저장 결과가 실제로 공개됐을 때만 '공개됨'.
 *  공개 판정(직업분류·연락처 등)은 DB가 정하므로, 공개되지 않았으면 확인 뒤 공개된다고 알린다(시간 약속 없음). 웹·앱 등록 화면이 같이 쓴다. */
export function publishedNotice(published: boolean): string {
  return published ? 'Tin của bạn đã hiển thị công khai ngay bây giờ.'
    : 'Tin của bạn đã được lưu. Tin sẽ hiển thị công khai sau khi được kiểm tra ngành nghề và thông tin liên hệ.'
}
type IngestChannel = 'admin' | 'employer'
// 돌려받는 열 목록이 변수라 supabase 타입 추론이 안 되므로 결과 모양을 직접 적는다.
type IngestResult = { data: Record<string, any> | null, error: { message: string } | null }
async function ingestJob(client: SupabaseClient, channel: IngestChannel, payload: Record<string, unknown>,
  options: { select: string, pastedText?: string }): Promise<IngestResult> {
  assertJobPublishable(payload)
  const p = { ...payload, channel, source_text: ingestSourceText(payload, options.pastedText) }
  const { data: id, error } = await client.rpc('ingest_job', { p })
  if (error) return { data: null, error }
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0)
    return { data: null, error: { message: 'Máy chủ chưa trả về mã tin đã lưu.' } }
  const { data, error: readError } = await client.from('local_jobs').select(options.select).eq('id', id).single()
  const token = payload.guest_manage_token
  if (data || typeof token !== 'string' || !token) return { data: (data ?? null) as Record<string, any> | null, error: readError }
  // 비회원 빠른 등록(#799): 공개 전 검사(inspect_hold) 대기 중인 공고는 RLS(local_job_is_visible)로 가려져 위 읽기가 비어 온다.
  // RLS는 그대로 두고, 이 공고의 관리 토큰을 아는 사람에게만 행을 돌려주는 기존 get_guest_job(SECURITY DEFINER)으로 다시 읽는다(없으면 오류).
  const guest = await client.rpc('get_guest_job', { p_job_id: id, p_token: token })
  const row = guest.data?.[0]
  return row ? { data: { ...row, admin_hidden: false }, error: null } : { data: null, error: guest.error ?? readError }
}
export async function checkedAdminCreateJob(client: SupabaseClient, payload: Record<string, unknown>, pastedText?: string) {
  return ingestJob(client, 'admin', payload, { select: 'id,active,admin_hidden', pastedText })
}
export async function checkedAdminUnhide(client: SupabaseClient, id: number, reason: string) {
  const previous = await readJobForPolicy(client, id)
  assertPublicJobWrite(previous, { admin_hidden: false })
  return client.rpc('admin_set_job_hidden', { target_job_id: id, hidden: false, reason })
}
export async function checkedGuestJobUpdate(client: SupabaseClient, params: Record<string, unknown>) {
  const { data, error } = await client.rpc('get_guest_job', {
    p_job_id: params.p_job_id, p_token: params.p_token,
  })
  const previous = data?.[0]
  if (error || !previous) throw new Error('Không đọc được tin để kiểm tra.')
  const patch: Record<string, unknown> = {}
  for (const field of ['title', 'company', 'category', 'salary', 'description', 'active']) {
    // update_guest_job COALESCE semantics: null does not clear existing fields.
    if (params['p_' + field] != null) patch[field] = params['p_' + field]
  }
  if (typeof previous.active !== 'boolean') throw new Error('Không xác định được trạng thái tin.')
  // Legacy token RPC omits admin_hidden. Check public membership rather than
  // inventing admin_hidden=false (which rejected edits to already hidden jobs).
  // No private columns/token are requested and no guest caller controls hidden.
  let currentlyPublic: boolean
  if (typeof previous.admin_hidden === 'boolean') {
    currentlyPublic = previous.active && !previous.admin_hidden
  } else {
    const { data: publicRow, error: publicError } = await client.from('local_jobs')
      .select('id').eq('id', params.p_job_id)
      .eq('active', true).eq('admin_hidden', false).maybeSingle()
    if (publicError) throw new Error('Không xác định được trạng thái công khai của tin.')
    currentlyPublic = publicRow != null
  }
  // Hidden edits preserve DB hidden state; explicit activation still requires
  // policy approval when legacy RPC cannot tell if hidden. Race/RPC bypass remains.
  const activating = params.p_active === true && previous.active === false
  if ((currentlyPublic && patch.active !== false) || activating)
    assertJobPublishable({ ...previous, ...patch })
  return client.rpc('update_guest_job', params)
}

export function checkedPublicJobInsert(client: SupabaseClient, payload: Record<string, unknown>, select = 'id,active,admin_hidden') {
  return ingestJob(client, 'employer', payload, { select })
}
