import { createClient } from '@supabase/supabase-js'
import { bearerToken, isAdmin, tokenUser } from './keyring.js'

// 수집 원본 관리자 조회(Lee 2026-12-05 「수집 원본 보존」): 수집기가 보관한 원본(research_artifacts 종류 crawl-source — 비공개, RLS로 공개 차단)을
// 관리자만 읽는다. 목록은 식별 칸·처리 이력 요약만, 원문 전문·원본 주소는 줄 하나를 지정했을 때만. 쓰기·삭제 없음(읽기 전용).
// 원본 주소는 관리자 내부 확인 용도(CLAUDE.md 「원본 채용사이트 연결 금지」 — 공개 화면·응답에는 넣지 않음).
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://edhuesdnuxlbcfephutq.supabase.co'
export const SOURCE_KIND = 'crawl-source'
const NAME = /^[0-9a-f]{64}$/


function runtimeDependencies() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw new Error('not_configured')
  const service = createClient(SUPABASE_URL, key, { auth: { persistSession: false, autoRefreshToken: false } })
  return {
    async verifyCaller(token) {
      return tokenUser(service, token)
    },
    async list(limit) {
      const { data, error } = await service.from('research_artifacts').select('name,payload,meta,created_at')
        .eq('kind', SOURCE_KIND).order('created_at', { ascending: false }).limit(limit)
      if (error) throw new Error('read_failed')
      return data || []
    },
    async one(name) {
      const { data, error } = await service.from('research_artifacts').select('name,payload,meta,created_at')
        .eq('kind', SOURCE_KIND).eq('name', name).limit(1)
      if (error) throw new Error('read_failed')
      return (data || [])[0] || null
    },
    async forJob(jobId) {
      const { data, error } = await service.from('research_artifacts').select('meta')
        .eq('kind', SOURCE_KIND).contains('meta', { history: [{ job_id: jobId }] }).limit(20)
      if (error) throw new Error('read_failed')
      return data || []
    },
  }
}

export function summarize(row) {
  const p = row?.payload || {}, m = row?.meta || {}, h = Array.isArray(m.history) ? m.history : []
  const last = h[h.length - 1] || {}
  return {
    name: row.name, source: p.source || '', sourceId: String(p.source_id ?? ''), title: p.title || '', company: p.company || '',
    textLength: String(p.source_text || '').length, firstAt: m.first_at || row.created_at || null, lastAt: m.last_at || null,
    lastOutcome: last.outcome || last.stage || null, lastReason: last.reason || null, jobId: [...h].reverse().find(e => e.job_id)?.job_id ?? null,
    events: h.length,
  }
}

/** 이 공고의 마지막 공개 실패 기록(받는 곳이 남긴 코드만 — 원문·주소 없음). 없으면 null. */
export function publishRecord(rows, jobId) {
  const events = (rows || []).flatMap(row => Array.isArray(row?.meta?.history) ? row.meta.history : [])
    .filter(e => Number(e?.job_id) === jobId && e.publish_reason)
    .sort((a, b) => String(a.saved_at || '').localeCompare(String(b.saved_at || '')))
  const last = events[events.length - 1]
  return last ? { reason: String(last.publish_reason), diag: last.publish_diag || {} } : null
}

export function createAdminCrawlSourceHandler(injected) {
  return async function adminCrawlSourceHandler(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
    const token = bearerToken(req)
    if (!token) return res.status(401).json({ error: 'Authentication required' })
    const query = req.query || {}
    const name = typeof query.name === 'string' ? query.name : ''
    if (name && !NAME.test(name)) return res.status(400).json({ error: 'Invalid name' })
    const jobId = query.job === undefined ? null : Number(query.job)
    if (jobId !== null && !(Number.isSafeInteger(jobId) && jobId > 0)) return res.status(400).json({ error: 'Invalid job' })
    const limit = Math.min(Math.max(Number.parseInt(String(query.limit || '200'), 10) || 200, 1), 1000)
    try {
      const deps = injected || runtimeDependencies()
      const caller = await deps.verifyCaller(token)
      if (!isAdmin(caller)) return res.status(403).json({ error: 'Admin access required' })
      if (jobId !== null) return res.status(200).json({ ok: true, publish: publishRecord(await deps.forJob(jobId), jobId) })
      if (name) {
        const row = await deps.one(name)
        if (!row) return res.status(404).json({ error: 'Not found' })
        return res.status(200).json({ ok: true, item: { ...summarize(row), payload: row.payload, meta: row.meta } })
      }
      return res.status(200).json({ ok: true, items: (await deps.list(limit)).map(summarize) })
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (message === 'Invalid access token') return res.status(401).json({ error: message })
      if (message === 'not_configured') return res.status(503).json({ error: message })
      console.error('api/admin crawl-source: failed', error instanceof Error ? error.name : 'error')
      return res.status(500).json({ error: 'Operation failed' })
    }
  }
}
