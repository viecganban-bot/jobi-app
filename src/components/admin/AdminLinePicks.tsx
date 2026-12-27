import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import type { AdminDuplicates } from '../../lib/adminJobSection'

type Pending = { jobId: number; title: string; line: string }
// 관리자 결정(대표 2026-12-17 관리자 분류 재사용): 이번 공고만(job) / 다음 공고에도(common) / 옮겨 단 기록(reused) — 수정·해제
type Decision = { jobId: number | null; title: string | null; line: string; field: string; code: string; scope: 'job' | 'common' | 'reused'; released: boolean; at: string | null; legacy: boolean }
const SCOPES = [['job', 'Chỉ tin này (이번 공고에만)'], ['common', 'Cả các tin sau (다음 공고에도)']] as const
const SCOPE_LABEL: Record<Decision['scope'], string> = { job: 'Chỉ tin này', common: 'Cả các tin sau', reused: 'Dùng lại từ lựa chọn chung' }
// 중복 의심(Lee 2026-11-07): 회사는 같은데 일·위치를 확정 못 한 새 공고(비공개 대기)
type DupSuspect = { jobId: number; title: string; company: string | null; reason: string | null; other: { jobId: number; title: string; company: string | null } | null }
const DUP_REASON: Record<string, string> = {
  job_unclear: 'chưa rõ công việc cụ thể (업무 불명확)',
  location_unclear: 'chưa xác định được vị trí chính xác (위치 불명확)',
  job_and_location_unclear: 'chưa rõ công việc và vị trí (업무·위치 불명확)',
  multiple_same: 'trùng với nhiều tin đang công khai (같은 공고 후보 여럿)',
  same_with_unclear: 'trùng một tin, còn tin khác chưa rõ (같은 공고 + 애매한 후보)',
  partial_role_overlap: 'chỉ trùng một phần vị trí — tin cũ còn vị trí khác (일부 직무만 겹침)',
  posted_unclear: 'không xác định được tin nào mới hơn — thiếu ngày đăng hoặc cùng ngày (게시일 불확실)',
}
// 사유 뒤의 덧붙임(':겹친 코드', ':admin_…')은 원래 글자 그대로 함께 보인다
const dupReason = (r: string | null) => { const [key, ...rest] = (r ?? '').split(':'); return DUP_REASON[key] ? [DUP_REASON[key], ...rest].join(' · ') : (r || '—') }
// 관리자 중복 게시판 3가지(대표 2026-12-18): 신규 유지 → 기존 비공개(신규가 실제로 공개된 뒤) / 기존 유지 → 신규 제외 / 중복 아님 → 모두 유지
type DupDecision = 'keep_new' | 'duplicate' | 'not_duplicate'
const DUP_DONE: Record<DupDecision, (id: number, r: unknown) => string> = {
  keep_new: (id, r) => r === 'replaces' ? `#${id}: giữ tin mới — đã công khai, tin cũ đã ẩn.` : `#${id}: giữ tin mới — chưa công khai được (quy tắc khác); tin cũ sẽ ẩn khi tin mới công khai.`,
  duplicate: (id) => `#${id}: giữ tin cũ — bỏ tin mới (giữ ẩn).`,
  not_duplicate: (id) => `#${id}: không trùng — giữ cả hai (các quy tắc công khai khác vẫn áp dụng).`,
}
const choices = [
  ['01','Công việc'],['02','Yêu cầu'],['03','Thời gian'],['04','Lương'],
  ['05','Phúc lợi'],['06','Ứng tuyển'],['07','Khác'],
  ['shuttle_bus','Xe đưa đón'],['dormitory','Ký túc xá'],['meal_provided','Ăn ca'],
  ['fuel','Xăng xe'],['housing','Nhà ở'],['attendance','Chuyên cần'],['productivity','Năng suất'],
] as const

/** 관리자 서버 요청 한 곳(로그인 확인 포함) — 못 올린 글 목록(AdminUnposted)도 같이 쓴다. path = action 이름과 조건. */
export async function adminApi(method: 'GET' | 'POST', path: string, body?: object) {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('Phiên đăng nhập đã hết hạn')
  const res = await fetch(`/api/admin?action=${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const response = await res.json()
  if (!res.ok) throw new Error(response.error || 'Không thể tải dữ liệu')
  return response
}
const api = (method: 'GET' | 'POST', body?: object, query = '') => adminApi(method, `users&operation=line-picks${query}`, body)

/** onDuplicates = 결정이 끝난 중복(처리 필요에서 뺌, 대표 2026-12-26)과 아직 고르지 않은 중복 의심(오래돼도 처리 필요에 둠) 번호를 공고 목록에 알린다 — 게시판에서 결정하면 다시 읽으며 바로 갱신된다. */
export function AdminLinePicks({ onDuplicates }: { onDuplicates?: (d: AdminDuplicates) => void }) {
  const [items, setItems] = useState<Pending[]>([])
  const [dups, setDups] = useState<DupSuspect[]>([])
  const [decisions, setDecisions] = useState<Decision[]>([])
  const [selected, setSelected] = useState<Record<string,string>>({})
  const [scopes, setScopes] = useState<Record<string,string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  // 결정 목록 찾기(#1633 보완 ①): 줄 글자 검색·자동 적용 중인 공통만·페이지(100건씩) — 쌓인 건수와 관계없이 모든 결정을 찾는다
  const [search, setSearch] = useState('')
  const [view, setView] = useState({ q: '', common: false, page: 0 })
  const [more, setMore] = useState(false)
  const load = async (v = view) => {
    const query = `&page=${v.page}${v.q ? `&q=${encodeURIComponent(v.q)}` : ''}${v.common ? '&scope=common' : ''}`
    try { const r = await api('GET', undefined, query); setItems(r.pending); setDups(r.duplicates ?? []); onDuplicates?.({ decided: new Set<number>(r.decidedDuplicates ?? []), suspects: new Set<number>((r.duplicates ?? []).map((d: DupSuspect) => d.jobId)) }); setDecisions(r.decisions ?? []); setMore(!!r.decisionPage?.more); setError('') }
    catch (e) { setError(e instanceof Error ? e.message : 'Lỗi tải danh sách') }
  }
  const go = (v: typeof view) => { setView(v); void load(v) }
  useEffect(() => { void load() }, [])
  const save = async (item: Pending) => {
    const key = `${item.jobId}:${item.line}`
    const code = selected[key]
    if (!code || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await api('POST', { action:'line-pick', jobId:item.jobId, line:item.line, code, scope: scopes[key] || 'job' })
      setNotice(result.rebuild_required
        ? 'Đã lưu lựa chọn. Đang chờ hệ thống tạo lại nội dung từ bài gốc.'
        : 'Đã lưu phúc lợi từ bài gốc.')
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể lưu') }
    finally { setBusy(false) }
  }
  const change = async (d: Decision, release: boolean) => {
    const key = `d:${d.jobId}:${d.field}:${d.line}`
    const code = selected[key] || d.code
    if (busy || (d.jobId == null && !d.legacy)) return
    setBusy(true); setError(''); setNotice('')
    // 공고 번호 없는 예전 칸(대표 2026-12-18 #1633 최종 수정): legacy로 보내면 서버가 어떤 공고에도 붙이지 않고 결정 자체를 고친다
    const target = d.jobId == null ? { jobId: null, legacy: true } : { jobId: d.jobId }
    try {
      await api('POST', release
        ? { action:'line-pick-release', ...target, line:d.line, field:d.field }
        : { action:'line-pick', ...target, line:d.line, code, scope: scopes[key] || (d.scope === 'common' ? 'common' : 'job') })
      setNotice(release ? 'Đã bỏ áp dụng. Các tin đã công khai không bị đổi hàng loạt.' : 'Đã sửa lựa chọn. Áp dụng từ lần xét tiếp theo.')
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể lưu') }
    finally { setBusy(false) }
  }
  const decide = async (d: DupSuspect, decision: DupDecision) => {
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const got = await api('POST', { action: 'duplicate-decision', jobId: d.jobId, decision }) as { result?: unknown } | undefined
      setNotice(DUP_DONE[decision](d.jobId, got?.result))
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : 'Không thể lưu') }
    finally { setBusy(false) }
  }
  return <section className="admin-panel" style={{borderRadius:0}}>
    <h2>Chọn mục cho dòng chưa xác định</h2>
    <p>Chỉ chọn từ danh sách. Nội dung gốc không được chỉnh sửa.</p>
    {error && <p className="admin-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {items.length === 0 && <p>Không có dòng nào cần chọn.</p>}
    {items.map(item => {
      const key = `${item.jobId}:${item.line}`
      return <div key={key} style={{borderTop:'1px solid #ddd',padding:'12px 0'}}>
        <p><a href={`/viec-lam/sb-${item.jobId}`} target="_blank" rel="noreferrer">#{item.jobId} — {item.title}</a></p>
        <p style={{whiteSpace:'pre-wrap'}}>{item.line}</p>
        <select aria-label={`Chọn loại cho tin ${item.jobId}`} value={selected[key] || ''}
          onChange={e=>setSelected(prev=>({...prev,[key]:e.target.value}))}>
          <option value="">Chọn một mục</option>
          {choices.map(([value,label])=><option key={value} value={value}>{value} — {label}</option>)}
        </select>
        <select aria-label={`Phạm vi áp dụng cho tin ${item.jobId}`} value={scopes[key] || 'job'}
          onChange={e=>setScopes(prev=>({...prev,[key]:e.target.value}))}>
          {SCOPES.map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select>
        <button className="admin-action" disabled={!selected[key] || busy} onClick={()=>void save(item)}>Lưu lựa chọn</button>
      </div>
    })}
    <div style={{borderTop:'2px solid #ddd',marginTop:'8px',paddingTop:'8px'}}>
      <h3>Lựa chọn đã lưu — sửa hoặc bỏ áp dụng (trang {view.page + 1})</h3>
      <p>Chỉ dùng lại khi câu giống hệt (số, dấu, phủ định giữ nguyên). Bỏ áp dụng không đổi hàng loạt các tin đã công khai.</p>
      <form onSubmit={e=>{e.preventDefault();go({ ...view, q: search.trim(), page: 0 })}}>
        <input aria-label="Tìm lựa chọn đã lưu" placeholder="Tìm theo nội dung dòng" value={search} onChange={e=>setSearch(e.target.value)} />
        <button className="admin-action" type="submit" disabled={busy}>Tìm</button>{' '}
        <label><input type="checkbox" checked={view.common} onChange={e=>go({ ...view, common: e.target.checked, page: 0 })} /> Chỉ lựa chọn chung đang áp dụng</label>
      </form>
      {decisions.length === 0 && <p>Không có lựa chọn nào.</p>}
      {decisions.map(d => {
        const key = `d:${d.jobId}:${d.field}:${d.line}`
        return <div key={key} style={{borderTop:'1px solid #ddd',padding:'12px 0'}}>
          <p>{d.jobId != null ? <a href={`/viec-lam/sb-${d.jobId}`} target="_blank" rel="noreferrer">#{d.jobId}{d.title ? ` — ${d.title}` : ''}</a> : <span>(không gắn tin)</span>}
            {' · '}{SCOPE_LABEL[d.scope]}{d.legacy ? ' · lựa chọn cũ' : ''}{d.released ? ' · ĐÃ BỎ ÁP DỤNG' : ''}</p>
          <p style={{whiteSpace:'pre-wrap'}}>{d.line} → <b>{d.code}</b></p>
          {(d.jobId != null || d.legacy) && <>
            <select aria-label={`Sửa loại cho tin ${d.jobId}`} value={selected[key] || d.code}
              onChange={e=>setSelected(prev=>({...prev,[key]:e.target.value}))}>
              {(d.jobId == null ? choices.filter(([value]) => /^0/.test(value)) : choices).map(([value,label])=><option key={value} value={value}>{value} — {label}</option>)}
            </select>
            {d.jobId != null ? <select aria-label={`Sửa phạm vi cho tin ${d.jobId}`} value={scopes[key] || (d.scope === 'common' ? 'common' : 'job')}
              onChange={e=>setScopes(prev=>({...prev,[key]:e.target.value}))}>
              {SCOPES.map(([value,label])=><option key={value} value={value}>{label}</option>)}
            </select> : <span> (lựa chọn chung — áp dụng cho các tin sau)</span>}
            <button className="admin-action" disabled={busy} onClick={()=>void change(d,false)}>Sửa</button>{' '}
            {!d.released && <button className="admin-action" disabled={busy} onClick={()=>void change(d,true)}>Bỏ áp dụng</button>}
          </>}
        </div>
      })}
      <p>
        <button className="admin-action" disabled={busy || view.page === 0} onClick={()=>go({ ...view, page: view.page - 1 })}>← Trang trước</button>{' '}
        <button className="admin-action" disabled={busy || !more} onClick={()=>go({ ...view, page: view.page + 1 })}>Trang sau →</button>
      </p>
    </div>
    {dups.length > 0 && <div style={{borderTop:'2px solid #ddd',marginTop:'8px',paddingTop:'8px'}}>
      <h3>🔁 Nghi trùng lặp ({dups.length})</h3>
      {dups.map(d => <div key={d.jobId} style={{borderTop:'1px solid #ddd',padding:'12px 0'}}>
        <p><a href={`/viec-lam/sb-${d.jobId}`} target="_blank" rel="noreferrer">#{d.jobId} — {d.title}</a> <span>(tin mới, đang ẩn)</span></p>
        {d.other && <p><a href={`/viec-lam/sb-${d.other.jobId}`} target="_blank" rel="noreferrer">#{d.other.jobId} — {d.other.title}</a> <span>(tin đã công khai)</span></p>}
        <p>Lý do: {dupReason(d.reason)}</p>
        <button className="admin-action" disabled={busy || !d.other} onClick={()=>void decide(d,'keep_new')}>Giữ tin mới → Ẩn tin cũ</button>{' '}
        <button className="admin-action" disabled={busy} onClick={()=>void decide(d,'duplicate')}>Giữ tin cũ → Bỏ tin mới</button>{' '}
        <button className="admin-action" disabled={busy} onClick={()=>void decide(d,'not_duplicate')}>Không trùng → Giữ cả hai</button>
      </div>)}
    </div>}
  </section>
}
