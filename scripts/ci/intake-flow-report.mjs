// 받는 곳(api/intake) 처리 집계 — 저녁 8시 보고의 한 줄 묶음(#1503 4-5b·7-4). 새 저장소·새 계측이 아니다:
// 받는 곳이 이미 남기는 원본 이력(research_artifacts crawl-source의 meta.history, api/_lib/intake-store.ts archiveSource)만 읽는다.
// 세는 단위 = 결과 줄(원문 글 × 지점, 접힌 이력 줄은 그 횟수만큼)과 원문(중복 없이 — 새 등록·기존 보완·보류·제외·다시 확인·공개). ① 전체 수집 ② 정상 제외 ③ 공개 대상 = ④ 3분 이내 공개 + ⑤ 지연 + ⑥ 처리 실패(결과 없는 글 = 누락 포함).
// 판정할 수 없는 것은 실패 쪽으로 센다(시간 초과·미확인을 정상 제외로 돌려 달성률을 맞추지 않는다). 보고에는 건수·사유 낱말·공고 번호만 싣는다(원문·주소·연락처 없음).
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'

export const WINDOW_HOURS = 24
// 읽은 시각(read_at) → 공개 조회 시각(listed_at). listed_at은 공개 직후 받는 곳이 비로그인 DB 공개 조회(select)에 처음 나온 것을 확인한 시각이다 —
// 실제 앱 화면에 보인 시각이 아니다(앱은 다음 다시 받기에서 받는다). 보고에도 그렇게 적는다.
export const PUBLIC_LIMIT_MS = 180_000
export const IN_FLIGHT_MS = 5 * 60_000  // 받은 지 이 안이면 아직 처리 중으로 본다(누락으로 세지 않음)

const ROUTES = new Set(['intake', 'intake-retry'])
// 규정대로 끝난 결과(공개 대상이 아니다): 이미 있는 공고·보완·제외·판단 보류·회사 이름 미확정·수집 금지·못 찾은 지점 기록.
const EXCLUDED = new Set(['existing', 'refreshed', 'rejected', 'review', 'unfound', 'stores_not_found', 'stores_over_limit', 'not_held_hidden'])
// 저장은 됐지만 규정이 공개를 막은 사유(공개 게이트·마감·포스터 불일치·직업분류 없음). 그 밖의 미공개 사유는 처리 실패다.
const RULE_PRIVATE = new Set(['held_by_rule', 'closed', 'ocr_mismatch', 'unclassified'])
const CODE = /^[a-z][a-z0-9_]{1,39}$/
const SOURCE = /^[a-z][a-z0-9_-]{1,39}$/

const ms = (v) => { const t = Date.parse(String(v ?? '')); return Number.isFinite(t) ? t : null }
const code = (v, fallback) => { const head = String(v ?? '').split(/[:\s]/)[0]; return CODE.test(head) ? head : fallback }
const bump = (map, key, id, n = 1) => { const g = map.get(key) ?? { n: 0, ids: [] }; g.n += n; if (id != null && g.ids.length < 10) g.ids.push(id); map.set(key, g) }
const list = (map) => [...map].sort(([a], [b]) => a.localeCompare(b)).map(([k, g]) => `${k} ${g.n}${g.ids.length ? ` [${g.ids.join(', ')}]` : ''}`).join(' · ')
// 원본 이력은 같은 사건이 이어지면 한 줄로 접고 count(횟수)·last_at(마지막 시각)을 단다(api/_lib/intake-store.ts foldEvent).
// 접힌 줄의 횟수: 첫 시각(at)이 창 안이면 전부, 마지막 시각만 창 안이면 창 안에 있었다고 확인되는 1번만 센다(창 경계에서 나뉜 횟수는 알 수 없다).
const times = (e, since) => {
  const n = Math.max(1, Math.floor(Number(e.count) || 1)), first = ms(e.at), last = ms(e.last_at) ?? first
  return first != null && first >= since ? n : last != null && last >= since ? 1 : 0
}
// 원문의 식별자: 조회가 준 원문 식별자(origin — 원문 주소 등, 보고에는 싣지 않음)가 있으면 그것, 없으면 그 줄 이름.
// 같은 원문 글자(text_sha256)로 다른 줄을 잇지 않는다 — 다른 주소의 같은 글(복사 글)의 결과가 이 원문 결과로 붙는 것을 막는다.
// 지점 줄(원문 주소|지점)은 origin이 같을 때만 원문 줄과 이어진다.
const originOf = (row) => (typeof row?.origin === 'string' && row.origin.trim() ? `o:${row.origin.trim()}` : `n:${row?.name}`)
const SAVE_EXCLUDED = new Set(['rejected', 'stores_not_found', 'stores_over_limit', 'not_held_hidden'])
const PENDING = new Set(['held', 'review', 'unfound', 'refresh_failed'])
const isError = (e) => e.outcome === 'ingest_rejected' && !CODE.test(String(e.reason ?? ''))  // 사유가 낱말이 아닌 오류 글 = 저장 오류(수집기가 다시 보냄)

/** data = { now, rows: [{ name, source, origin?, history }], active: [공개 중 공고 번호] } → 집계. */
export function summarizeIntakeFlow(data, { hours = WINDOW_HOURS } = {}) {
  if (!data || !Array.isArray(data.rows) || !Array.isArray(data.active)) throw new Error('받는 곳 집계 조회 결과 형식 오류')
  const now = ms(data.now)
  if (now == null) throw new Error('받는 곳 집계 조회 결과에 기준 시각 없음')
  const since = now - hours * 3600_000, active = new Set(data.active.map(Number))
  const collected = [], results = [], rechecked = []
  for (const row of data.rows) {
    const history = Array.isArray(row?.history) ? row.history : [], origin = originOf(row)
    history.forEach((e, i) => {
      if (!e || !ROUTES.has(e.route)) return
      const at = ms(e.at) ?? ms(e.last_at), n = times(e, since)
      if (at == null) return
      const item = { row: row.name, origin, i, at, n, e }
      if (e.stage === 'collected') collected.push(item)
      else if (e.stage === 'rechecked') rechecked.push(item)
      else if (e.outcome && e.outcome !== 'branches_scanned') results.push(item)
    })
  }
  const later = (r) => results.some((x) => x.row === r.row && x.i > r.i)  // 같은 줄에 그 뒤 결과가 있으면 앞의 실패는 지나간 일이다
  const isListed = (e) => e.outcome === 'ingested' && (ms(e.listed_at) != null || (/^\d+$/.test(String(e.job_id ?? '')) && active.has(Number(e.job_id))))
  const out = { collected: 0, received: 0, results: 0, excluded: new Map(), fast: 0, late: new Map(), failed: new Map(), pending: 0,
    rowsWithoutOrigin: 0, originals: { total: 0, created: 0, refreshed: 0, existing: 0, held: 0, rejected: 0, retried: 0, published: 0, noResult: 0 },
    retry: new Map() }
  // ① 받은 기록 — 같은 원문의 결과가 있으면(같은 줄의 뒤 결과, 또는 같은 원문 식별자의 다른 줄(지점)에서 받은 뒤 결과) 누락이 아니다
  for (const c of collected.filter((x) => x.n > 0)) {
    out.received += c.n
    if (results.some((r) => (r.row === c.row && r.i > c.i) || (r.row !== c.row && r.origin === c.origin && r.at >= c.at))) continue
    if (now - (ms(c.e.last_at) ?? c.at) <= IN_FLIGHT_MS) out.pending += c.n
    else bump(out.failed, '결과 없음(누락)', null, c.n)
  }
  // ②~⑥ 결과 줄 — 접힌 결과 줄은 그 횟수만큼(같은 결과가 여러 번 났다)
  for (const r of results.filter((x) => x.n > 0)) {
    const e = r.e, id = /^\d+$/.test(String(e.job_id ?? '')) ? Number(e.job_id) : null
    if (e.route === 'intake-retry') bump(out.retry, e.outcome === 'ingested' ? '등록' : PENDING.has(e.outcome) || isError(e) ? '보류·오류' : '제외', null, r.n)
    if (e.outcome === 'ingested') {
      out.results += r.n
      const read = ms(e.read_at), listed = ms(e.listed_at)
      if (e.route === 'intake' && read != null && listed != null && listed - read <= PUBLIC_LIMIT_MS) out.fast += r.n
      else if (isListed(e)) bump(out.late, listed != null && read != null ? '3분 넘김' : listed != null ? '다시 확인 뒤 공개' : '뒤에 공개(등록 뒤 보충)', id, r.n)
      else if (RULE_PRIVATE.has(e.publish_reason)) bump(out.excluded, `규정 비공개:${e.publish_reason}`, null, r.n)
      else bump(out.failed, `미공개 저장:${code(e.publish_reason, e.published_at ? 'not_listed' : 'not_attempted')}`, id, r.n)
    } else if (e.outcome === 'held' || e.outcome === 'refresh_failed' || isError(e)) {
      if (later(r)) continue  // 다시 받거나 다시 확인해 결과가 난 것은 그 결과 줄로 센다
      out.results += r.n
      bump(out.failed, e.outcome === 'held' ? `보류 중:${code(e.reason, 'unknown')}` : e.outcome === 'refresh_failed' ? '보완 실패' : '등록 오류', null, r.n)
    } else if (EXCLUDED.has(e.outcome) || e.outcome === 'ingest_rejected') {
      out.results += r.n
      bump(out.excluded, e.outcome === 'ingest_rejected' ? `수집 금지:${e.reason}` : e.outcome, null, r.n)
    } else {
      out.results += r.n
      bump(out.failed, `모르는 결과:${code(e.outcome, 'unknown')}`, null, r.n)
    }
  }
  // 원문별(중복 없이) — 한 원문(지점 줄 포함)이 어떤 결과를 냈는지. 지점마다 결과가 다르면 한 원문이 여러 칸에 든다.
  const byOrigin = new Map()
  for (const x of [...collected, ...rechecked, ...results].filter((y) => y.n > 0)) byOrigin.set(x.origin, [...(byOrigin.get(x.origin) ?? []), x])
  const o = out.originals
  for (const items of byOrigin.values()) {
    o.total += 1
    const res = items.filter((x) => results.includes(x))
    // 지점 줄마다 마지막 결과(같은 줄의 앞 보류·오류는 지나간 일)
    const last = [...new Map(res.sort((a, b) => a.i - b.i).map((x) => [x.row, x])).values()]
    if (!res.length) o.noResult += 1
    if (res.some((x) => x.e.outcome === 'ingested')) o.created += 1
    if (res.some((x) => x.e.outcome === 'refreshed')) o.refreshed += 1
    if (res.some((x) => x.e.outcome === 'existing')) o.existing += 1
    if (last.some((x) => PENDING.has(x.e.outcome) || isError(x.e))) o.held += 1
    if (res.some((x) => SAVE_EXCLUDED.has(x.e.outcome) || (x.e.outcome === 'ingest_rejected' && !isError(x.e)))) o.rejected += 1
    if (items.some((x) => x.e.route === 'intake-retry')) o.retried += 1
    if (res.some((x) => isListed(x.e))) o.published += 1
  }
  out.rowsWithoutOrigin = data.rows.filter((row) => !(typeof row?.origin === 'string' && row.origin.trim())).length
  out.collected = new Set(collected.filter((x) => x.n > 0).map((x) => x.origin)).size
  return out
}

export function renderIntakeFlowReport(data, opt = {}) {
  const hours = opt.hours ?? WINDOW_HOURS, s = summarizeIntakeFlow(data, { hours })
  const count = (map) => [...map.values()].reduce((n, g) => n + g.n, 0)
  const excluded = count(s.excluded), late = count(s.late), failed = count(s.failed), target = s.fast + late + failed
  const head = `받는 곳 처리 집계(최근 ${hours}시간, 결과 줄 = 원문 글 × 지점)`
  if (!s.collected && !s.results && !failed && !s.originals.total) return `${head}: 받은 글 없음`
  const o = s.originals, retry = count(s.retry)
  const lines = [head,
    `① 전체 수집: 원문 ${s.collected}건(받음 ${s.received}회) · 결과 ${s.results + (s.failed.get('결과 없음(누락)')?.n ?? 0)}줄${s.pending ? ` · 처리 중 ${s.pending}건(5분 이내)` : ''}`,
    `② 정상 제외 ${excluded}줄${excluded ? ` — ${list(s.excluded)}` : ''}`,
    `③ 공개 대상 ${target}줄 = ④ 3분 이내 공개 ${s.fast}${target ? ` (${Math.floor((s.fast * 1000) / target) / 10}%)` : ''} · ⑤ 지연 ${late} · ⑥ 처리 실패 ${failed}`]
  if (late) lines.push(`⑤ 내역: ${list(s.late)}`)
  if (failed) lines.push(`⑥ 내역: ${list(s.failed)}`)
  lines.push(`원문별(중복 없이 ${o.total}건, 지점마다 결과가 다르면 한 원문이 여러 칸에 든다): 새 등록 ${o.created} · 기존 공고 보완 ${o.refreshed} · 기존 공고 그대로 ${o.existing} · 보류 중 ${o.held} · 제외 ${o.rejected} · 다시 확인 ${o.retried} · 공개 ${o.published} · 결과 없음 ${o.noResult}`)
  if (retry) lines.push(`다시 확인(보류함) 결과 ${retry}줄: ${list(s.retry)}`)
  lines.push('※ 공개·3분 = 공개 조회 시각(listed_at: 공개 직후 비로그인 DB 공개 조회에 처음 나온 시각) 기준 — 실제 앱 화면 표시 시각이 아니다')
  if (s.rowsWithoutOrigin) lines.push(`※ 원문 식별자(origin)가 없는 줄 ${s.rowsWithoutOrigin}개는 줄 이름으로만 셌다 — 지점 줄이 원문 줄과 이어지지 않아 원문 줄이 누락으로 보일 수 있다`)
  // 수집원별 한 줄씩(같은 원문의 지점 줄은 같은 수집원이라 수집원끼리 나눠 세도 누락 검사가 같다). 이름은 낱말 모양만 싣는다.
  const sources = new Map()
  for (const row of data.rows) {
    const name = SOURCE.test(String(row?.source ?? '')) ? String(row.source) : '수집원 미상'
    sources.set(name, [...(sources.get(name) ?? []), row])
  }
  for (const [name, rows] of [...sources].sort(([a], [b]) => a.localeCompare(b))) {
    const p = summarizeIntakeFlow({ ...data, rows }, { hours }), pl = count(p.late), pf = count(p.failed), pt = p.fast + pl + pf
    if (!p.collected && !p.results && !pf && !p.originals.total) continue
    lines.push(`- ${name}: ① ${p.collected} · ② ${count(p.excluded)} · ③ ${pt} = ④ ${p.fast}${pt ? ` (${Math.floor((p.fast * 1000) / pt) / 10}%)` : ''} · ⑤ ${pl} · ⑥ ${pf}`)
  }
  return lines.join('\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(renderIntakeFlowReport(JSON.parse(readFileSync(0, 'utf8'))))
}
