// 직업분류 채우기 시험 — AI가 정한 것만 저장하고, 키워드·기존 코드는 건드리지 않는다. 실제 DB·AI 없이 가짜 연결·가짜 AI로.
import assert from 'node:assert/strict'
import { fillOne, fillOccupations, pendingRows } from './occupation-fill.mjs'
import { OCCUPATION_READ_VERSION } from './read-occupation-ai.mjs'
import { alignSiblingCodes, fillPhotoClasses } from './occupation-fill.mjs'

const calls = []
const client = (rows = []) => ({ async query(sql, args) {
  calls.push({ sql, args })
  if (/from public\.local_jobs/.test(sql)) return { rows }
  if (/ingest_job/.test(sql)) return { rows: [{ job_id: JSON.parse(args[0]).job_id }] }
  return { rows: [] }
} })
const job = { id: 7, origin: 'employer', title: 'Nhân viên bán hàng', text: 'Bán hàng tại cửa hàng', images: [], src_hash: 'h1', tried: null }

// ① AI가 코드를 정하면 입구(ingest_job)로 코드·근거만 고치고(update_fields) 판정 기록을 남긴다. 경로 이름은 공고 origin을 따른다.
calls.length = 0
assert.equal(await fillOne(client(), job, async () => ({ code: '52', evidence: 'Bán hàng', reason: 'ok', calls: 2, tokens_in: 1, tokens_out: 1 })), 'set')
const door = JSON.parse(calls.find((c) => /ingest_job/.test(c.sql)).args[0])
assert.deepEqual([door.channel, door.job_id, door.update_fields, door.occupation_code, door.occupation_evidence], ['employer', 7, ['occupation_code', 'occupation_evidence'], '52', 'Bán hàng'])
assert.ok(calls.some((c) => /job_judgment_write/.test(c.sql) && /occupation_ai/.test(c.args[1])))
// 판정 기록에 판독기 판(v)을 남긴다 — 다른 공고는 같은 판으로 정한 결과만 재사용(2026-12-16 ATINO 오분류 전파 방지)
assert.equal(JSON.parse(calls.find((c) => /job_judgment_write/.test(c.sql)).args[1]).merge.occupation_ai.v, OCCUPATION_READ_VERSION)

// ② 분류 불가는 코드를 쓰지 않고 기록만(같은 원문은 다시 하지 않음). 키워드로 대신 채우지 않는다.
calls.length = 0
assert.equal(await fillOne(client(), { ...job, origin: 'crawler' }, async () => ({ code: '', evidence: '', reason: 'ai_none', calls: 1, tokens_in: 1, tokens_out: 1 })), 'none')
assert.ok(!calls.some((c) => /ingest_job/.test(c.sql)) && calls.some((c) => /occupation_ai/.test(c.args?.[1] ?? '')))

// ③ AI 오류(열쇠·한도·장애)는 '분류 불가'로 기록하지 않는다 — 아무것도 쓰지 않고 다음 실행에 다시.
calls.length = 0
assert.equal(await fillOne(client(), job, async () => { throw new Error('ai_http_529') }), 'error')
assert.equal(calls.length, 0)

// ④ 대상: 같은 원문으로 이미 판정한 줄·빈 원문은 제외. 쿼리는 코드 없는 줄만 본다(이미 코드가 있는 공고는 대상이 아님).
const rows = await pendingRows(client([job, { ...job, id: 8, tried: 'h1' }, { ...job, id: 9, text: ' ' }]), 'created_at > now()')
assert.deepEqual(rows.map((r) => r.id), [7])
assert.match(calls.at(-1).sql, /occupation_code is null/)
// ④-1 받는 곳이 저장 전에 같은 원문으로 물어 '분류 불가'였던 수집 공고(원본 기록 _ai_reads.occupation = 같은 지문)는 다시 묻지 않는다. 원문이 바뀌면(지문 다름) 다시 묻는다.
const afterIntake = await pendingRows(client([{ ...job, intake_tried: 'h1' }, { ...job, id: 10, intake_tried: 'old' }]), 'true')
assert.deepEqual(afterIntake.map((r) => r.id), [10])
assert.match(calls.at(-1).sql, /_ai_reads'->>'occupation'/)

// ⑤ 한 번 돌리면 건수 요약.
const count = await fillOccupations(client([job]), 'true', async () => ({ code: '52', evidence: 'Bán hàng', reason: 'ok', calls: 2, tokens_in: 1, tokens_out: 1 }))
assert.deepEqual(count, { set: 1, none: 0, error: 0 })

// ⑥ 같은 원문 공고(Jollibee 사례)는 AI를 한 번만 부르고 같은 코드를 쓴다 — 같은 실행 안에서도, 이미 코드가 정해진 같은 원문 공고가 있을 때도.
const same = [{ ...job, id: 11 }, { ...job, id: 12 }, { ...job, id: 13 }]
const codes = []
const siblingSql = []
const sharedClient = (siblings) => ({ async query(sql, args) {
  const isDoor = /ingest_job/.test(sql)
  const isSibling = /occupation_code is not null/.test(sql)
  siblingSql.push(...(isSibling ? [sql] : []))
  const p = isDoor ? JSON.parse(args[0]) : {}
  codes.push(...(isDoor ? [p.occupation_code] : []))
  const rows = isDoor ? [{ job_id: p.job_id }] : isSibling ? siblings : /from public\.local_jobs/.test(sql) ? same : []
  return { rows }
} })
let asked = 0
assert.deepEqual(await fillOccupations(sharedClient([]), 'true', async () => { asked++; return { code: asked === 1 ? '9401' : '51200', evidence: 'Bán hàng', reason: 'ok', calls: 2, tokens_in: 1, tokens_out: 1 } }), { set: 3, none: 0, error: 0 })
assert.equal(asked, 1)
assert.deepEqual(codes, ['9401', '9401', '9401'])
codes.length = 0; asked = 0
await fillOccupations(sharedClient([{ h: 'h1', occupation_code: '9401', occupation_evidence: 'Bán hàng' }]), 'true', async () => { asked++; return { code: '51200', evidence: 'x', reason: 'ok', calls: 2, tokens_in: 1, tokens_out: 1 } })
assert.equal(asked, 0)
assert.deepEqual(codes, ['9401', '9401', '9401'])
// 재사용 대상은 이 AI 판독이 같은 원문으로 정해 기록한 공고뿐 — 기록 없는 예전 코드(키워드·사람)는 다른 공고로 퍼지지 않는다.
assert.ok(siblingSql.length >= 2 && siblingSql.every((q) => /occupation_ai'->>'result' = 'ok'/.test(q) && /occupation_ai'->>'src_hash' = md5/.test(q)))
// 재사용은 같은 판독기 판(v)으로 정한 기록만 — 판이 없거나 다른 예전 기록(지시문이 바뀌기 전 오분류)은 새 공고로 퍼지지 않는다.
assert.ok(siblingSql.every((q) => /occupation_ai'->>'v' = \$3/.test(q)))
{
  let versionArg
  await fillOccupations({ async query(sql, args) {
    if (/occupation_code is not null/.test(sql)) { versionArg = args[2]; return { rows: [] } }
    if (/from public\.local_jobs/.test(sql)) return { rows: [{ ...job, id: 31 }] }
    return { rows: [] }
  } }, 'true', async () => ({ code: '', evidence: '', reason: 'ai_none', calls: 1, tokens_in: 1, tokens_out: 1 }))
  assert.equal(versionArg, OCCUPATION_READ_VERSION)
}
// ⑥-2 같은 원문을 '분류 불가'로 답했으면 이번 실행의 다른 지점도 그 답을 쓴다 — 지점마다 다시 물어 결과가 갈리지 않게(2026-12-16 Jollibee 7802·7803·7805, 같은 원문 3번 물음).
codes.length = 0; asked = 0
assert.deepEqual(await fillOccupations(sharedClient([]), 'true', async () => { asked++; return asked === 1 ? { code: '', evidence: '', reason: 'ai_none', calls: 2, tokens_in: 1, tokens_out: 1 } : { code: '51200', evidence: 'Bán hàng', reason: 'ok', calls: 2, tokens_in: 1, tokens_out: 1 } }), { set: 0, none: 3, error: 0 })
assert.equal(asked, 1)
console.log('occupation-fill: 6 tests passed')

// ⑦ 같은 글의 지점별 공고는 원문(주소 줄)이 달라도 본문(모집 업무)이 같으면 같은 묶음 — AI를 한 번만 부르고 같은 코드(#7543·#7544·#7545 사례).
const body = 'Công việc: sơ chế, chế biến món ăn'
const branches = [{ ...job, id: 21, text: body + '\nĐịa chỉ A', body, grp: 'g1', src_hash: 'a' }, { ...job, id: 22, text: body + '\nĐịa chỉ B', body, grp: 'g1', src_hash: 'b' },
  { ...job, id: 23, text: body + '\nĐịa chỉ C + thêm', body, grp: 'g1', src_hash: 'c' }]
const written = []
const branchClient = { async query(sql, args) {
  if (/ingest_job/.test(sql)) {
    const p = JSON.parse(args[0]); written.push([p.job_id, p.occupation_code])
    return { rows: [{ job_id: p.job_id }] }
  }
  if (/occupation_code is not null/.test(sql)) {
    return { rows: [] }
  }
  if (/from public\.local_jobs/.test(sql)) {
    return { rows: branches }
  }
  return { rows: [] }
} }
let asks = 0
await fillOccupations(branchClient, 'true', async () => { asks++; return { code: asks === 1 ? '9401' : '51200', evidence: 'sơ chế', reason: 'ok', calls: 2, tokens_in: 1, tokens_out: 1 } })
assert.equal(asks, 1, '본문이 같은 지점별 공고는 원문이 조금 달라도 AI를 한 번만 부른다')
assert.deepEqual(written, [[21, '9401'], [22, '9401'], [23, '9401']])
// 공유 결과의 근거 구절이 그 공고 원문에 없으면 재사용하지 않고 그 공고를 직접 읽는다.
written.length = 0; asks = 0
await fillOccupations(branchClient, 'true', async () => { asks++; return { code: asks === 1 ? '9401' : '51200', evidence: asks === 1 ? 'không có trong 22' : 'sơ chế', reason: 'ok', calls: 2, tokens_in: 1, tokens_out: 1 } })
assert.equal(asks, 2, '근거 구절이 원문에 없으면 그 공고는 직접 읽고(둘째 호출), 그 결과가 셋째 공고에 공유됨')

// ⑧ 이미 갈린 코드 맞춤: 같은 묶음에서 AI 코드가 둘 이상이면 본문을 한 번만 읽어 다른 코드를 가진 지점에 쓴다. 한 코드뿐이면 AI를 부르지 않는다.
const split = [{ ...job, id: 31, text: body, body, grp: 'g2', occupation_code: '9401', align_tried: null }, { ...job, id: 32, text: body, body, grp: 'g2', occupation_code: '9401', align_tried: null },
  { ...job, id: 33, text: body + ' x', body, grp: 'g2', occupation_code: '51200', align_tried: null }, { ...job, id: 34, text: 'khác', body: 'khác', grp: 'g3', occupation_code: '52', align_tried: null }]
const alignWrites = []
const alignClient = (rows) => ({ async query(sql, args) {
  if (/ingest_job/.test(sql)) {
    const p = JSON.parse(args[0]); alignWrites.push([p.job_id, p.occupation_code])
    return { rows: [{ job_id: p.job_id }] }
  }
  if (/job_judgment_write/.test(sql)) alignWrites.push(['judg', args[0], Object.keys(JSON.parse(args[1]).merge)[0]])
  if (/occupation_code is not null/.test(sql)) {
    return { rows }
  }
  return { rows: [] }
} })
let readCount = 0
const out = await alignSiblingCodes(alignClient(split), 'true', async () => { readCount++; return { code: '9401', evidence: 'sơ chế', reason: 'ok' } })
assert.equal(readCount, 1)
assert.deepEqual(alignWrites.filter((w) => w[0] !== 'judg' && w[2] !== 'occupation_ai').map((w) => w[0] + ':' + w[1]), ['33:9401'])
assert.deepEqual([out.groups, out.changed], [1, 1], '한 코드뿐인 묶음(g3)은 대상 아님')
// AI가 못 정하면 그대로 두고 같은 묶음을 다음 실행에 다시 부르지 않는다(기록).
alignWrites.length = 0
await alignSiblingCodes(alignClient(split), 'true', async () => ({ code: '', evidence: '', reason: 'ai_none' }))
assert.ok(!alignWrites.some((w) => w[0] !== 'judg' && w[2] !== 'occupation_ai'), '분류 불가면 코드를 바꾸지 않음')
assert.ok(alignWrites.some((w) => w[0] === 'judg' && w[2] === 'occupation_align'))
readCount = 0
await alignSiblingCodes(alignClient(split.map((m) => ({ ...m, align_tried: m.grp }))), 'true', async () => { readCount++; return { code: '9401', evidence: 'sơ chế', reason: 'ok' } })
assert.equal(readCount, 0, '이미 시도한 묶음은 다시 부르지 않음')
// ⑨ 후처리 자기 쓰기 표지(2026-12-10 운영 03:59:12 — 직업분류 맞춤의 코드 쓰기가 DB 신호로 같은 작업을 다시 부름): 코드 쓰기·판정 기록은 한 트랜잭션 안에서
//    jobi.result_writer 표지를 건 뒤 하고 끝나면 커밋, 쓰기가 실패하면 되돌린다(표지는 트랜잭션 밖으로 번지지 않음)
const seq = []
const txClient = (failDoor) => ({ async query(sql, args) {
  seq.push(/^begin$|^commit$|^rollback$/.test(sql) ? sql : /set_config\('jobi\.result_writer'/.test(sql) ? 'marker:' + args[0] : /ingest_job/.test(sql) ? 'door' : /job_judgment_write/.test(sql) ? 'judg' : 'other')
  const door = /ingest_job/.test(sql)
  if (door && failDoor) throw new Error('door failed')
  return { rows: door ? [{ job_id: JSON.parse(args[0]).job_id }] : [] }
} })
assert.equal(await fillOne(txClient(false), job, async () => ({ code: '52', evidence: 'Bán hàng', reason: 'ok', calls: 2 })), 'set')
assert.deepEqual(seq, ['begin', 'marker:job-ocr-check', 'door', 'judg', 'commit'])
seq.length = 0
await assert.rejects(fillOne(txClient(true), job, async () => ({ code: '52', evidence: 'Bán hàng', reason: 'ok', calls: 2 })), /door failed/)
assert.deepEqual(seq, ['begin', 'marker:job-ocr-check', 'door', 'rollback'])
seq.length = 0
assert.equal(await fillOne(txClient(false), job, async () => { throw new Error('ai down') }), 'error')
assert.deepEqual(seq, [], 'AI를 못 부르면 쓰기·트랜잭션 없음')
console.log('occupation-fill: 8 tests passed')

// ⑦ 사진 분류 채우기(대표 2026-12-14 "기존 공고도 같은 체계"): 코드는 있고 photo_class가 비어 있는 줄만, 같은 글은 한 번만 읽고, 못 부르면 비워 둔다. 이미 분류된 줄은 덮어쓰지 않는다.
{
  const writes = []
  const pc = { env: 'nha_hang', product: null, evidence: 'Bán hàng', v: 1 }
  const c = (rows) => ({ async query(sql, args) {
    if (/from public\.local_jobs/.test(sql)) { assert.match(sql, /photo_class is null and occupation_code is not null/); return { rows } }
    if (/ingest_job/.test(sql)) return { rows: [{ job_id: JSON.parse(args[0]).job_id }] }
    if (/job_judgment_write/.test(sql)) { writes.push(JSON.parse(args[1])); return { rows: [{ n: 1 }] } }
    return { rows: [] }
  } })
  const rows = [{ id: 21, title: 'T', text: 'Bán hàng tại quán', grp: 'g1' }, { id: 22, title: 'T', text: 'Bán hàng tại quán', grp: 'g1' }, { id: 23, title: 'T', text: ' ', grp: 'g2' }]
  let asked = 0
  const res = await fillPhotoClasses(c(rows), 'true', async () => { asked++; return { photo_class: pc, calls: 1 } })
  assert.deepEqual([res, asked, writes.length], [{ set: 2, shared: 1, error: 0, skipped: 1 }, 1, 2], '같은 글은 한 번만 읽고 결과 공유, 원문 없는 줄은 건너뜀')
  assert.ok(writes.every((w) => w.only_if_no_photo_class === true && w.photo_class.env === 'nha_hang'), '이미 분류된 줄은 덮어쓰지 않는 조건으로 쓴다')
  assert.ok(writes.every(w => !('evidence' in w.photo_class)), '공개 칸에 원문 근거 없음')
  writes.length = 0
  const prior = await fillPhotoClasses(c([{ id: 25, title: 'T', text: 'Bán hàng tại quán', previous: { v: 1, env: 'nha_hang', product: null } }]), 'true', async () => { throw new Error('unexpected read') })
  assert.deepEqual([prior.shared, prior.set, prior.error], [1, 1, 0], '기존 같은 원문 분류 재사용')
  // 공유 결과의 근거가 이 공고 원문에 없으면 이 공고는 미확인으로
  writes.length = 0
  await fillPhotoClasses(c([{ id: 31, title: 'T', text: 'Bán hàng tại quán', grp: 'g3' }, { id: 32, title: 'T', text: 'Công việc khác hẳn', grp: 'g3' }]), 'true', async () => ({ photo_class: pc, calls: 1 }))
  assert.deepEqual(writes.map((w) => w.photo_class.env), ['nha_hang', null], '근거 구절이 없는 공고는 미확인')
  // AI 오류는 칸을 비워 두고 다음 실행에(분류 불가로 기록하지 않음)
  writes.length = 0
  const bad = await fillPhotoClasses(c([rows[0]]), 'true', async () => { throw new Error('ai_http_529') })
  assert.deepEqual([bad.error, writes.length], [1, 0])
  // fillOne: 같은 호출이 읽은 분류를 코드와 함께 저장(덮어쓰기 금지 조건)
  writes.length = 0
  await fillOne(c([]), job, async () => ({ code: '52', evidence: 'Bán hàng', reason: 'ok', calls: 2, tokens_in: 1, tokens_out: 1, photo_class: pc }))
  assert.ok(writes.some((w) => w.photo_class && w.only_if_no_photo_class === true), '코드 채울 때 사진 분류도 함께')
  console.log('occupation-fill: 사진 분류 채우기 시험 통과')
}
