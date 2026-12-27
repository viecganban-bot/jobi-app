// 회사 이름 AI 읽기(read-company-ai.mjs) 시험 — 네트워크·열쇠 없음. AI 자리는 가짜 답을 넣는다.
// 실행: node --experimental-strip-types --import ./scripts/ts-extensionless-register.mjs scripts/ocr/read-company-ai.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readCompanyByAi, readWorkplaceByAi, PROMPT, WORKPLACE_PROMPT } from './read-company-ai.mjs'

const text = 'HAIDILAO BẮC NINH - TUYỂN DỤNG FULL TIME\nĐịa điểm làm việc: Haidilao Bắc Ninh (NH19)\nBao cơm tại nhà hàng phát đồng phục miễn phí, Đóng BHXH'
const ans = (company) => async () => ({ company })

// AI가 읽은 이름이 원문 글자 그대로면 인정한다(AI는 1번만 부른다)
let calls = 0
assert.deepEqual(await readCompanyByAi({ text }, async () => { calls++; return { company: 'HAIDILAO BẮC NINH' } }), { name: 'HAIDILAO BẮC NINH', reason: 'ok' })
assert.equal(calls, 1)
// 원문에 없는 이름(지어냄)·없음 답은 이름 없음
assert.deepEqual(await readCompanyByAi({ text }, ans('HAIDILAO VIỆT NAM')), { name: '', reason: 'ai_not_in_source' })
assert.deepEqual(await readCompanyByAi({ text }, ans(null)), { name: '', reason: 'ai_none' })
// 오류는 '이름 없음'이 아니라 오류(입구는 '지금 확인 못 함'으로 보류)
await assert.rejects(readCompanyByAi({ text }, async () => { throw new Error('bad_json') }), /bad_json/)
// 이름이 글자가 아닌 답(숫자·목록)은 오류
await assert.rejects(readCompanyByAi({ text }, ans(1)), /bad_answer/)
// 고용주가 여럿인 글(대표 2026-12-17 ②, GOLDSUN·ALMUSTECH 모양 — 지어낸 이름): 업체마다 이름·시작 구절이 원문 글자 그대로면 목록을 돌려준다
{
  const two = 'CTY AAA PACK - KCN QV1\nNgày 350\nCTY BBB TECH - KCN QV1\nNgày 330\nLH/Zalo: 0900000000'
  const got = await readCompanyByAi({ text: two }, async () => ({ company: 'CTY AAA PACK', employers: [{ name: 'CTY AAA PACK', start: 'CTY AAA PACK - KCN QV1' }, { name: 'CTY BBB TECH', start: 'CTY BBB TECH - KCN QV1' }], shared_from: 'LH/Zalo:' }))
  assert.deepEqual([got.name, got.employers.map((e) => e.name), got.shared_from], ['CTY AAA PACK', ['CTY AAA PACK', 'CTY BBB TECH'], 'LH/Zalo:'])
  // 시작 구절 하나라도 원문에 없으면 나누지 않는다(이름 하나만)
  const bad = await readCompanyByAi({ text: two }, async () => ({ company: 'CTY AAA PACK', employers: [{ name: 'CTY AAA PACK', start: 'CTY AAA PACK - KCN QV1' }, { name: 'CTY CCC', start: 'CTY CCC' }] }))
  assert.equal(bad.employers, undefined)
  // 업체 하나(목록 없음)는 예전 답 모양 그대로
  assert.deepEqual(await readCompanyByAi({ text: two }, async () => ({ company: 'CTY AAA PACK', employers: null })), { name: 'CTY AAA PACK', reason: 'ok' })
}
// 지시문에 원문이 들어간다
assert.ok(PROMPT('CTY ABC tuyển dụng').includes('CTY ABC tuyển dụng'))
// 실제 실행: 열쇠가 없으면 종료 코드 1, 원문을 출력하지 않는다
const run = spawnSync(process.execPath, ['--experimental-strip-types', '--import', './scripts/ts-extensionless-register.mjs', 'scripts/ocr/read-company-ai.mjs'],
  { input: JSON.stringify({ text: 'SECRET-LOOKING TEXT 0912345678' }), env: { PATH: process.env.PATH }, encoding: 'utf8' })
assert.equal(run.status, 1)
assert.equal(run.stdout, '')
assert.ok(run.stderr.includes('company_ai_unavailable') && !run.stderr.includes('0912345678'))
// 실제 근무지 이름(소개소 공고의 브랜드·매장) — 같은 원문 대조, 고용주와 같으면 없음, 지어낸 이름·없음은 없음, 오류는 오류
const vina = 'Vinamilk - NV Hỗ Trợ Cửa Hàng Tại Ninh Xá Bắc Ninh\nCông ty TNHH Sức Bật - Spiral\nLàm việc tại Ninh Xá, TP. Bắc Ninh'
const wp = (w) => async () => ({ workplace: w })
assert.deepEqual(await readWorkplaceByAi({ text: vina, company: 'Công ty TNHH Sức Bật - Spiral' }, wp('Vinamilk')), { name: 'Vinamilk', reason: 'ok' })
assert.deepEqual(await readWorkplaceByAi({ text: vina, company: 'Công ty TNHH Sức Bật - Spiral' }, wp('Công ty TNHH Sức Bật - Spiral')), { name: '', reason: 'ai_same_as_employer' })
assert.deepEqual(await readWorkplaceByAi({ text: vina }, wp('Vinamart')), { name: '', reason: 'ai_not_in_source' })
assert.deepEqual(await readWorkplaceByAi({ text: vina }, wp(null)), { name: '', reason: 'ai_none' })
await assert.rejects(readWorkplaceByAi({ text: vina }, async () => { throw new Error('no_json') }), /no_json/)
await assert.rejects(readWorkplaceByAi({ text: vina }, wp(3)), /bad_answer/)
assert.ok(WORKPLACE_PROMPT('CTY ABC').includes('CTY ABC'))
console.log('read-company-ai: AI 1회 읽기·원문 대조·지어낸 이름·오류·열쇠 없음 시험 통과')
