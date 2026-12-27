import { useEffect, useState } from 'react'
import { adminApi } from './AdminLinePicks'
import { isUnposted, unpostedReason, type SourceRow } from '../../lib/unpostedSources'

type Detail = { payload?: { source_text?: string }; meta?: { poster_reads?: Record<string, string> } }

/** 못 올린 글(대표 2026-12-25): 원문 보관함(관리자 전용 읽기 action=crawl-source)에서 공고로 저장되지 않은 글만 보여 준다. 보기만 — 등록·수정 없음, 원본 사이트 주소는 보이지 않는다. */
export function AdminUnposted() {
  const [rows, setRows] = useState<SourceRow[] | null>(null)
  const [open, setOpen] = useState<{ name: string; text: string; poster: string } | null>(null)
  const [error, setError] = useState('')
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'Lỗi tải danh sách')
  useEffect(() => {
    adminApi('GET', 'crawl-source&limit=500').then((r) => setRows((r.items as SourceRow[]).filter(isUnposted))).catch(fail)
  }, [])
  const view = (name: string) => {
    if (open?.name === name) { setOpen(null); return }
    setError('')
    adminApi('GET', `crawl-source&name=${name}`).then((r) => {
      const item = r.item as Detail
      setOpen({ name, text: item.payload?.source_text ?? '', poster: Object.values(item.meta?.poster_reads ?? {}).join('\n') })
    }).catch(fail)
  }
  const box = { whiteSpace: 'pre-wrap', margin: 0, maxHeight: 360, overflow: 'auto', background: '#f8fafc', padding: 12, borderRadius: 8 } as const
  return <section className="admin-panel">
    <h2>Bài đã thu thập nhưng chưa đăng được</h2>
    <p style={{ margin: '0 0 10px', fontSize: 13, color: '#7b8494' }}>Chỉ để xem. Bài đã lưu thành tin nhưng chưa công khai nằm ở mục Cần xử lý.</p>
    {error && <p className="admin-error" role="alert">{error}</p>}
    {!rows && !error && <p>Đang tải…</p>}
    {rows?.length === 0 && <p>Không có bài nào.</p>}
    {!!rows?.length && <div className="admin-table-wrap"><table className="admin-table">
      <thead><tr><th>Ngày</th><th>Nguồn</th><th>Tiêu đề</th><th>Lý do</th><th></th></tr></thead>
      <tbody>{rows.map((r) => [
        <tr key={r.name}>
          <td>{(r.firstAt ?? '').slice(0, 10)}</td><td translate="no">{r.source}</td>
          <td translate="no">{r.title || '—'}</td><td>{unpostedReason(r.lastReason)}</td>
          <td><button type="button" className="admin-action" aria-expanded={open?.name === r.name} onClick={() => view(r.name)}>{open?.name === r.name ? 'Đóng' : 'Xem bài gốc'}</button></td>
        </tr>,
        open?.name === r.name && <tr key={`${r.name}-text`}><td colSpan={5}>
          <pre translate="no" style={box}>{open.text || '—'}</pre>
          {open.poster && <><p style={{ margin: '10px 0 4px', fontWeight: 700 }}>Chữ trên ảnh</p><pre translate="no" style={box}>{open.poster}</pre></>}
        </td></tr>,
      ])}</tbody>
    </table></div>}
  </section>
}
