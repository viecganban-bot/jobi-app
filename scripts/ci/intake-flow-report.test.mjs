import test from 'node:test'
import assert from 'node:assert/strict'
import { renderIntakeFlowReport, summarizeIntakeFlow } from './intake-flow-report.mjs'

const NOW = '2026-12-12T13:00:00.000Z'
const at = (minutesAgo, plusSeconds = 0) => new Date(Date.parse(NOW) - minutesAgo * 60000 + plusSeconds * 1000).toISOString()
const collected = (m, sha, more = {}) => ({ at: at(m), stage: 'collected', route: 'intake', text_sha256: sha, read_at: at(m, -2), received_at: at(m), ...more })
const saved = (m, sha, outcome, more = {}) => ({ at: at(m, 5), stage: 'save', route: 'intake', text_sha256: sha, outcome, read_at: at(m, -2), received_at: at(m), ...more })
const n = (map) => [...map.values()].reduce((a, g) => a + g.n, 0)

test('결과 줄을 ①~⑥으로 가른다 — 3분 이내·지연·정상 제외·처리 실패', () => {
  const rows = [
    // 3분 안에 공개 조회에 나온 공고
    { name: 'a', history: [collected(60, 's1'), saved(60, 's1', 'ingested', { job_id: 1, published_at: at(60, 20), listed_at: at(60, 21) })] },
    // 공개 조회에 나오기까지 3분 넘김
    { name: 'b', history: [collected(50, 's2'), saved(50, 's2', 'ingested', { job_id: 2, published_at: at(50, 200), listed_at: at(50, 201) })] },
    // 받는 곳은 공개 못 했지만 등록 뒤 보충이 공개(지금 공개 중)
    { name: 'c', history: [collected(40, 's3'), saved(40, 's3', 'ingested', { job_id: 3, publish_reason: 'pay_time_ai_unavailable' })] },
    // 저장됐지만 아직 비공개(AI 장애) → 처리 실패
    { name: 'd', history: [collected(30, 's4'), saved(30, 's4', 'ingested', { job_id: 4, publish_reason: 'classify_ai_unavailable' })] },
    // 규정이 공개를 막음(공개 게이트) → 정상 제외
    { name: 'e', history: [collected(29, 's5'), saved(29, 's5', 'ingested', { job_id: 5, publish_reason: 'held_by_rule' })] },
    // 위치 못 찾아 제외 · 이미 있는 공고 · 회사 이름 없음(수집 금지)
    { name: 'f', history: [collected(28, 's6'), saved(28, 's6', 'rejected', { reason: 'not_found' })] },
    { name: 'g', history: [collected(27, 's7'), saved(27, 's7', 'existing', { reason: 'existing_job', job_id: 1 })] },
    { name: 'h', history: [collected(26, 's8'), saved(26, 's8', 'ingest_rejected', { reason: 'no_company' })] },
    // 지도 장애로 보류 중 → 처리 실패(보류로 돌려 달성률을 맞추지 않는다)
    { name: 'i', history: [collected(25, 's9'), saved(25, 's9', 'held', { reason: 'provider_failed' })] },
    // 공개됐다고 했는데 공개 조회에 없음(listed:false)·지금도 비공개 → 처리 실패
    { name: 'j', history: [collected(24, 's10'), saved(24, 's10', 'ingested', { job_id: 6, published_at: at(24, 20), listed: false })] },
  ]
  const s = summarizeIntakeFlow({ now: NOW, rows, active: [1, 2, 3] })
  assert.equal(s.collected, 10)
  assert.equal(s.fast, 1)
  assert.deepEqual([...s.late].map(([k, g]) => [k, g.n, g.ids]), [['3분 넘김', 1, [2]], ['뒤에 공개(등록 뒤 보충)', 1, [3]]])
  assert.deepEqual([...s.excluded.keys()].sort(), ['existing', 'rejected', '규정 비공개:held_by_rule', '수집 금지:no_company'])
  assert.deepEqual([...s.failed].map(([k, g]) => [k, g.n]).sort(), [['미공개 저장:classify_ai_unavailable', 1], ['미공개 저장:not_listed', 1], ['보류 중:provider_failed', 1]])
  const text = renderIntakeFlowReport({ now: NOW, rows, active: [1, 2, 3] })
  assert.match(text, /① 전체 수집: 원문 10건\(받음 10회\) · 결과 10줄/)
  assert.match(text, /② 정상 제외 4줄/)
  assert.match(text, /③ 공개 대상 6줄 = ④ 3분 이내 공개 1 \(16\.6%\) · ⑤ 지연 2 · ⑥ 처리 실패 3/)
  assert.match(text, /- 수집원 미상: ① 10 · ② 4 · ③ 6 = ④ 1 \(16\.6%\) · ⑤ 2 · ⑥ 3/)
})

test('수집원별로 한 줄씩 — 이름이 낱말 모양이 아니면 싣지 않는다', () => {
  const rows = [
    { name: 'a', source: 'muaban', history: [collected(60, 's1'), saved(60, 's1', 'ingested', { job_id: 1, published_at: at(60, 20), listed_at: at(60, 21) })] },
    { name: 'b', source: 'muaban', history: [collected(50, 's2'), saved(50, 's2', 'rejected', { reason: 'not_found' })] },
    { name: 'c', source: 'facebook', history: [collected(40, 's3'), saved(40, 's3', 'held', { reason: 'google_quota' })] },
    { name: 'd', source: 'Tuyển gấp 09xx', history: [collected(30, 's4'), saved(30, 's4', 'existing', { job_id: 1 })] },
  ]
  const text = renderIntakeFlowReport({ now: NOW, rows, active: [1] })
  assert.match(text, /- facebook: ① 1 · ② 0 · ③ 1 = ④ 0 \(0%\) · ⑤ 0 · ⑥ 1/)
  assert.match(text, /- muaban: ① 2 · ② 1 · ③ 1 = ④ 1 \(100%\) · ⑤ 0 · ⑥ 0/)
  assert.match(text, /- 수집원 미상: ① 1 · ② 1 · ③ 0 = ④ 0 · ⑤ 0 · ⑥ 0/)
  assert.doesNotMatch(text, /Tuyển gấp/)
})

test('지점별 독립 공고: 원문 줄의 수집 1건이 다른 줄(지점)의 결과로 이어지면 누락이 아니다', () => {
  const rows = [
    { name: 'post', history: [collected(20, 'm1'), { at: at(20, 3), stage: 'location', route: 'intake', text_sha256: 'm1', outcome: 'stores_not_found', reason: '1곳 위치 못 찾음', skipped: ['주소는 보고에 싣지 않는다'] }] },
    { name: 'branch-a', history: [saved(20, 'm1', 'ingested', { job_id: 11, published_at: at(20, 30), listed_at: at(20, 31) })] },
    { name: 'branch-b', history: [saved(20, 'm1', 'ingested', { job_id: 12, published_at: at(20, 32), listed_at: at(20, 33) })] },
  ]
  const s = summarizeIntakeFlow({ now: NOW, rows, active: [11, 12] })
  assert.deepEqual([s.collected, s.fast, n(s.excluded), n(s.failed)], [1, 2, 1, 0])
  assert.doesNotMatch(renderIntakeFlowReport({ now: NOW, rows, active: [] }), /주소는 보고에/)
})

test('수집 공고 누락: 받은 기록만 있고 결과가 없으면 처리 실패로 센다(받은 지 5분 안은 처리 중)', () => {
  const rows = [
    { name: 'lost', history: [collected(30, 'x1')] },
    { name: 'flying', history: [collected(2, 'x2')] },
    // 저장 오류(사유가 낱말이 아닌 오류 글) 뒤 수집기가 다시 보내 등록됨 → 결과 줄은 등록 하나
    { name: 'resent', history: [collected(40, 'x3'), saved(40, 'x3', 'ingest_rejected', { reason: 'TypeError: fetch failed' }), collected(38, 'x3'), saved(38, 'x3', 'ingested', { job_id: 21, published_at: at(38, 20), listed_at: at(38, 21) })] },
    // 저장 오류로 끝남(다시 온 기록 없음) → 처리 실패
    { name: 'broken', history: [collected(35, 'x4'), saved(35, 'x4', 'ingest_rejected', { reason: 'connection reset by peer' })] },
  ]
  const s = summarizeIntakeFlow({ now: NOW, rows, active: [21] })
  // 원문은 중복 없이 4건, 받은 횟수는 5회(resent를 두 번 받음)
  assert.deepEqual([s.collected, s.received, s.pending, s.fast], [4, 5, 1, 1])
  assert.deepEqual([...s.failed].map(([k, g]) => [k, g.n]).sort(), [['결과 없음(누락)', 1], ['등록 오류', 1]])
  assert.doesNotMatch(renderIntakeFlowReport({ now: NOW, rows, active: [21] }), /fetch failed|connection reset/)
})

test('보류함 다시 확인: 보류됐다가 다시 확인으로 등록되면 보류 줄은 지나간 일, 결과는 지연 공개 하나', () => {
  const rows = [{ name: 'held', history: [collected(90, 'h1'), saved(90, 'h1', 'held', { reason: 'provider_failed' }),
    { at: at(50), stage: 'rechecked', route: 'intake-retry', text_sha256: 'h1' },
    { at: at(50, 5), stage: 'save', route: 'intake-retry', text_sha256: 'h1', outcome: 'ingested', job_id: 31, published_at: at(50, 20), listed_at: at(50, 21) }] }]
  const s = summarizeIntakeFlow({ now: NOW, rows, active: [31] })
  assert.deepEqual([s.collected, s.fast, n(s.failed)], [1, 0, 0])
  assert.deepEqual([...s.late].map(([k, g]) => [k, g.n]), [['다시 확인 뒤 공개', 1]])
})

test('창 밖 기록·옛 입구 기록은 세지 않고, 받은 글이 없으면 한 줄', () => {
  const old = { name: 'old', history: [collected(60 * 30, 'o1'), saved(60 * 30, 'o1', 'ingested', { job_id: 41, listed_at: at(60 * 30, 20) })] }
  const gateway = { name: 'gw', history: [{ at: at(10), stage: 'collected', route: 'gateway', text_sha256: 'g1' }, { at: at(10), stage: 'save', route: 'gateway', text_sha256: 'g1', outcome: 'ingested', job_id: 42 }] }
  assert.equal(renderIntakeFlowReport({ now: NOW, rows: [old, gateway], active: [] }), '받는 곳 처리 집계(최근 24시간, 결과 줄 = 원문 글 × 지점): 받은 글 없음')
  assert.throws(() => renderIntakeFlowReport({ rows: [] }), /형식 오류/)
  assert.throws(() => renderIntakeFlowReport({ now: 'x', rows: [], active: [] }), /기준 시각/)
})

test('원문별(중복 없이) — 새 등록·기존 보완·기존 그대로·보류·제외·다시 확인·공개를 가르고 공개는 공개 조회 시각 기준이라고 적는다', () => {
  const rows = [
    { name: 'new', origin: 'u1', history: [collected(60, 'a'), saved(60, 'a', 'ingested', { job_id: 1, published_at: at(60, 20), listed_at: at(60, 21) })] },
    { name: 'upd', origin: 'u2', history: [collected(50, 'b'), saved(50, 'b', 'refreshed', { job_id: 2 })] },
    { name: 'same', origin: 'u3', history: [collected(45, 'c'), saved(45, 'c', 'existing', { reason: 'existing_job', job_id: 3 })] },
    { name: 'hold', origin: 'u4', history: [collected(40, 'd'), saved(40, 'd', 'held', { reason: 'google_quota' })] },
    { name: 'rej', origin: 'u5', history: [collected(35, 'e'), saved(35, 'e', 'rejected', { reason: 'not_found' })] },
    // 보류됐다가 다시 확인(intake-retry)으로 등록·공개
    { name: 'retry', origin: 'u6', history: [collected(90, 'f'), saved(90, 'f', 'held', { reason: 'provider_failed' }),
      { at: at(30), stage: 'rechecked', route: 'intake-retry', text_sha256: 'f' },
      { at: at(30, 5), stage: 'save', route: 'intake-retry', text_sha256: 'f', outcome: 'ingested', job_id: 6, published_at: at(30, 20), listed_at: at(30, 21) }] },
    // 다시 확인했지만 또 보류
    { name: 'retry2', origin: 'u7', history: [
      { at: at(20), stage: 'rechecked', route: 'intake-retry', text_sha256: 'g' },
      { at: at(20, 5), stage: 'save', route: 'intake-retry', text_sha256: 'g', outcome: 'held', reason: 'provider_failed' }] },
  ]
  const s = summarizeIntakeFlow({ now: NOW, rows, active: [1, 6] })
  assert.deepEqual(s.originals, { total: 7, created: 2, refreshed: 1, existing: 1, held: 2, rejected: 1, retried: 2, published: 2, noResult: 0 })
  assert.deepEqual([...s.retry].map(([k, g]) => [k, g.n]).sort(), [['등록', 1], ['보류·오류', 1]])
  const text = renderIntakeFlowReport({ now: NOW, rows, active: [1, 6] })
  assert.match(text, /원문별\(중복 없이 7건.*\): 새 등록 2 · 기존 공고 보완 1 · 기존 공고 그대로 1 · 보류 중 2 · 제외 1 · 다시 확인 2 · 공개 2 · 결과 없음 0/)
  assert.match(text, /다시 확인\(보류함\) 결과 2줄: 등록 1 · 보류·오류 1/)
  assert.match(text, /공개 조회 시각\(listed_at.*\) 기준 — 실제 앱 화면 표시 시각이 아니다/)
  assert.doesNotMatch(text, /원문 식별자\(origin\)가 없는 줄/)
})

test('접힌 이력 줄(count)은 그 횟수만큼 센다 — 창 경계에 걸치면 창 안에서 확인되는 1번만', () => {
  const folded = (m, sha, outcome, count, more = {}) => ({ ...saved(m, sha, outcome, more), count, last_at: at(m - 5) })
  const rows = [
    // 원문 줄: 세 번 받음(지점 줄에만 결과가 가서 받은 줄이 이어져 접힘)
    { name: 'post', origin: 'u1', history: [{ ...collected(60, 'a'), count: 3, last_at: at(20) }] },
    // 지점 줄: 받을 때마다 '이미 있는 공고'가 세 번
    { name: 'post|b1', origin: 'u1', history: [folded(59, 'a', 'existing', 3, { job_id: 9 })] },
    // 창 밖에서 시작해 창 안에서 끝난 접힌 줄 → 1번만
    { name: 'edge', origin: 'u2', history: [{ ...collected(60 * 30, 'b'), count: 4, last_at: at(30) }, { ...saved(60 * 30, 'b', 'rejected', { reason: 'not_found' }), count: 4, last_at: at(30, 5) }] },
  ]
  const s = summarizeIntakeFlow({ now: NOW, rows, active: [] })
  assert.equal(s.received, 4)
  assert.equal(s.collected, 2)
  assert.equal(s.results, 4)
  assert.deepEqual([...s.excluded].map(([k, g]) => [k, g.n]).sort(), [['existing', 3], ['rejected', 1]])
  assert.equal(n(s.failed), 0)
})

test('같은 글자(text_sha256)라도 다른 원문의 결과로 잇지 않는다 — 원문 식별자로만 잇는다', () => {
  const rows = [
    // 다른 주소에 올라온 같은 글(복사 글): 결과가 있어도 이 원문의 결과가 아니다
    { name: 'copy-a', origin: 'u1', history: [collected(30, 'same')] },
    { name: 'copy-b', origin: 'u2', history: [saved(29, 'same', 'ingested', { job_id: 5, published_at: at(29, 20), listed_at: at(29, 21) })] },
    // 같은 원문의 지점 줄(origin 같음)은 잇는다
    { name: 'post', origin: 'u3', history: [collected(25, 'p')] },
    { name: 'post|b', origin: 'u3', history: [saved(25, 'p', 'ingested', { job_id: 7, published_at: at(25, 20), listed_at: at(25, 21) })] },
  ]
  const s = summarizeIntakeFlow({ now: NOW, rows, active: [5, 7] })
  assert.deepEqual([...s.failed].map(([k, g]) => [k, g.n]), [['결과 없음(누락)', 1]])
  assert.equal(s.originals.noResult, 1)
  // 원문 식별자가 없으면 줄 이름으로만 센다고 보고에 적는다
  const bare = renderIntakeFlowReport({ now: NOW, rows: rows.map(({ origin: _o, ...r }) => r), active: [5, 7] })
  assert.match(bare, /원문 식별자\(origin\)가 없는 줄 4개/)
})
