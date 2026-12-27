// 공고 번역 실행기 시험 — AI는 가짜(ask): 저장된 번역 다시 쓰기(새 줄만 물음)·다른 공고 번역 공유(호출 횟수)·숫자 바뀐 번역 버리기·
// 떨어진 줄 다시 묻기(3번까지)·월 한도에서 멈춤·토큰 합계·판이 다른 번역은 쓰지 않음·답 모양이 틀리면 오류·지문·지시문.
import assert from 'node:assert/strict'
import { translateTexts, sourceHash, buildCache, estimateUsd, TRANSLATE_PROMPT } from './job-translate.mjs'
import { TRANSLATE_VERSION, TRANSLATE_MAX_TRIES } from '../../src/lib/jobTranslation.ts'

const KO = { 'Tuyển nhân viên phục vụ': '서빙 직원 모집', 'Lương 8.000.000đ/tháng': '급여 800만 동/월', 'Làm ca đêm': '야간 근무', 'Thứ 2-Thứ 6: 10h-17h': '월요일-금요일: 10h-17h' }
const EN = { 'Tuyển nhân viên phục vụ': 'Hiring servers', 'Lương 8.000.000đ/tháng': 'Salary 8.000.000 VND/month', 'Làm ca đêm': 'Night shift', 'Thứ 2-Thứ 6: 10h-17h': 'Monday–Friday: 10h–17h' }
function fakeAI(ko = KO, en = EN) {
  const f = async (p, o) => {
    const items = JSON.parse(p.slice(p.lastIndexOf('Items:') + 6))
    f.calls++; f.asked.push(...items)
    o?.onUsage?.({ input_tokens: 1000, output_tokens: 200 })
    return { ko: items.map((t) => ko[t]), en: items.map((t) => en[t]) }
  }
  f.calls = 0; f.asked = []
  return f
}
const texts = ['Tuyển nhân viên phục vụ', 'Lương 8.000.000đ/tháng', 'Làm ca đêm']

// 1) 이 공고에 이미 있는 번역은 다시 묻지 않음 · 숫자 바뀐 번역(800만)은 버리고 사유·횟수를 남김 · 토큰 합계
{
  const ai = fakeAI()
  const prev = { ko: { 'Tuyển nhân viên phục vụ': '서빙 직원 모집(저장됨)' }, en: { 'Tuyển nhân viên phục vụ': 'Hiring servers (saved)' } }
  const r = await translateTexts(texts, { prev, ask: ai })
  assert.deepEqual(ai.asked, ['Lương 8.000.000đ/tháng', 'Làm ca đêm'])
  assert.equal(r.pairs.ko['Tuyển nhân viên phục vụ'], '서빙 직원 모집(저장됨)')
  assert.equal(r.pairs.ko['Lương 8.000.000đ/tháng'], undefined)
  assert.equal(r.pairs.en['Lương 8.000.000đ/tháng'], 'Salary 8.000.000 VND/month')
  assert.deepEqual(r.fails.ko['Lương 8.000.000đ/tháng'], { n: 1, r: 'numbers' })
  assert.equal(r.rejected, 1)
  assert.deepEqual([r.calls, r.inTok, r.outTok], [1, 1000, 200])
}
// 2) 다른 공고에서 같은 판으로 번역한 글은 AI를 부르지 않고 다시 씀(호출 0) · 판이 다른 번역은 공유하지 않음
{
  const cache = buildCache([
    { lang: 'ko', version: TRANSLATE_VERSION, pairs: { 'Làm ca đêm': '야간 근무' } },
    { lang: 'en', version: TRANSLATE_VERSION, pairs: { 'Làm ca đêm': 'Night shift' } },
    { lang: 'ko', version: 'tr-v1', pairs: { 'Tuyển nhân viên phục vụ': '옛 번역' } },
    { lang: 'en', version: 'tr-v1', pairs: { 'Tuyển nhân viên phục vụ': 'old' } },
  ])
  const ai = fakeAI()
  const r = await translateTexts(['Làm ca đêm'], { cache, ask: ai })
  assert.equal(ai.calls, 0)
  assert.equal(r.reused, 1)
  assert.equal(r.pairs.ko['Làm ca đêm'], '야간 근무')
  const r2 = await translateTexts(['Tuyển nhân viên phục vụ'], { cache, ask: ai })
  assert.equal(ai.calls, 1)
  assert.equal(r2.pairs.ko['Tuyển nhân viên phục vụ'], '서빙 직원 모집')
}
// 3) 요일 번역(Thứ 2 = 월요일)은 받음(운영 검증에서 버려지던 줄)
{
  const r = await translateTexts(['Thứ 2-Thứ 6: 10h-17h'], { ask: fakeAI() })
  assert.equal(r.pairs.ko['Thứ 2-Thứ 6: 10h-17h'], '월요일-금요일: 10h-17h')
  assert.equal(r.pairs.en['Thứ 2-Thứ 6: 10h-17h'], 'Monday–Friday: 10h–17h')
  assert.equal(r.rejected, 0)
}
// 4) 떨어진 줄은 다음 실행에 다시 묻고(횟수 +1), 상한이면 묻지 않고 원문 유지(포기로 셈) · 그 사이 통과하면 실패 기록이 지워짐
{
  const src = 'Lương 8.000.000đ/tháng'
  const ai = fakeAI()
  const again = await translateTexts([src], { failed: { ko: { [src]: { n: 1, r: 'numbers' } }, en: {} }, prev: { en: { [src]: EN[src] } }, ask: ai })
  assert.equal(ai.calls, 1)
  assert.deepEqual(again.fails.ko[src], { n: 2, r: 'numbers' })
  const ai2 = fakeAI()
  const capped = await translateTexts([src], { failed: { ko: { [src]: { n: TRANSLATE_MAX_TRIES, r: 'numbers' } }, en: {} }, prev: { en: { [src]: EN[src] } }, ask: ai2 })
  assert.equal(ai2.calls, 0)
  assert.equal(capped.exhausted, 1)
  assert.deepEqual(capped.fails.ko[src], { n: TRANSLATE_MAX_TRIES, r: 'numbers' })
  const fixed = await translateTexts([src], { failed: { ko: { [src]: { n: 2, r: 'numbers' } }, en: {} }, prev: { en: { [src]: EN[src] } }, ask: fakeAI({ [src]: '급여 8.000.000동/월' }) })
  assert.equal(fixed.pairs.ko[src], '급여 8.000.000동/월')
  assert.equal(fixed.fails.ko[src], undefined)
}
// 5) 월 한도: reserve가 false면 AI를 부르지 않고 budget_exhausted로 멈춤(저장 안 함 → 한도가 풀리면 다시)
{
  const ai = fakeAI()
  let reserved = 0
  await assert.rejects(translateTexts(texts, { ask: ai, reserve: async () => (++reserved) <= 0 }), /budget_exhausted/)
  assert.equal(ai.calls, 0)
  const many = Array.from({ length: 45 }, (_, i) => `Làm ca đêm số ${i}`)
  const ai2 = fakeAI(Object.fromEntries(many.map((t) => [t, t])), Object.fromEntries(many.map((t) => [t, t])))
  let left = 1
  const e = await translateTexts(many, { ask: ai2, reserve: async () => left-- > 0 }).catch((x) => x)
  assert.equal(e.message, 'budget_exhausted')
  assert.equal(ai2.calls, 1)   // 40줄 1번 부르고 두 번째는 한도에서 멈춤
}
// 6) 답의 줄 수가 다르거나 AI 오류면 오류(저장하지 않음 → 다음 실행에 다시)
await assert.rejects(translateTexts(['Làm ca đêm'], { ask: async () => ({ ko: [], en: ['x'] }) }), /bad_answer_ko/)
await assert.rejects(translateTexts(['Làm ca đêm'], { ask: async () => { throw new Error('cut_off') } }), /cut_off/)
// 7) 지문은 글자 목록이 같으면 같고 다르면 다름 · 비용 계산 · 지시문(숫자 보존·단위 낱말·요일·달·전화번호 금지·고유명사 보존)
assert.equal(sourceHash(texts), sourceHash([...texts]))
assert.notEqual(sourceHash(texts), sourceHash(texts.slice(1)))
assert.equal(estimateUsd('claude-haiku-5-5', 1_000_000, 1_000_000), 0.6)
const p = TRANSLATE_PROMPT(texts)
assert.ok(/Keep every digit sequence exactly/.test(p) && /triệu \/ tr = ko "백만"/.test(p) && /"Thứ 2" = ko "월요일"/.test(p) && /tháng 12/.test(p))
assert.ok(/Never add phone numbers/.test(p) && /company names/.test(p) && p.includes(JSON.stringify(texts)))
// 다른 줄의 낱말이 섞이지 않게(2026-12-15 #7854: 제목 줄의 상표 'LG'가 다른 줄 번역에 들어감) · 이름이 아닌 낱말은 번역('ép nhựa'가 그대로 남음)
assert.ok(/Translate each item on its own\. Never copy a word, name or fact from another item/.test(p) && /Translate every other Vietnamese word/.test(p))
console.log('job-translate: 시험 통과')
// 8) 화면 사전이 바꾸는 글자(화면이 만든 문구·급여 숫자+단위)는 AI에 묻지 않음
import { jobTexts, dictionaryCovers } from './job-translate.mjs'
{
  assert.ok(dictionaryCovers('2 vị trí; số người chưa nêu') && dictionaryCovers('8 - 10 triệu/tháng'))
  assert.ok(!dictionaryCovers('Làm ca đêm tại nhà máy'))
  const t = jobTexts({ title: 'Tuyển phục vụ', company: 'C', salary: '8 - 10 triệu/tháng', description: 'Làm ca đêm tại nhà máy' })
  assert.ok(t.includes('Làm ca đêm tại nhà máy') && !t.includes('8 - 10 triệu/tháng'))
  console.log('job-translate: 사전 겹침 시험 통과')
}
// 커뮤니티 번역(2026-12-27): 글마다 따로 묻고, 답 모양이 틀린 글만 횟수를 세며, 통신 장애·한도는 저장하지 않는다
{
  const { translateCommunity, COMMUNITY_BUDGET } = await import('./community-translate.mjs')
  const run = async (rows, ask, { left = 99, table = 'x' } = {}) => {
    const saved = [], asked = []
    const client = { query: async (sql, v) => {
      if (sql.includes('to_regclass')) return { rows: [{ t: table }] }
      if (sql.includes('external_api_reserve')) { assert.equal(v[0], COMMUNITY_BUDGET); return { rows: [{ ok: left-- > 0 }] } }
      if (sql.includes('insert into')) { saved.push(v); return { rows: [] } }
      return { rows }
    } }
    const n = await translateCommunity(client, (t, o) => translateTexts(t, { ...o, ask: async (p) => { const items = JSON.parse(p.split('Items:\n').at(-1)); asked.push(items); return ask(items) } }))
    return { n, saved, asked }
  }
  const row = (id, ...texts) => ({ kind: 'post', id, texts, hash: 'h', prev: {} })
  const good = (items) => ({ ko: items.map((t) => '번역 ' + (t.match(/\d+/g) ?? []).join(' ')), en: items.map((t) => 'tr ' + (t.match(/\d+/g) ?? []).join(' ')) })
  const a = await run([row('1', 'Tiêu đề', 'Dòng một\n\n• Ngày thường: 150%'), row('2', 'Khác', null)], good)
  assert.deepEqual(a.asked, [['Tiêu đề', 'Dòng một', 'Ngày thường: 150%'], ['Khác']], '글마다 따로, 줄마다')
  assert.equal(a.saved.length, 4); assert.equal(a.saved[0][3]['Ngày thường: 150%'], '번역 150')
  const bad = await run([row('1', 'Xấu lắm')], () => ({ ko: [], en: [] }))
  assert.deepEqual([bad.saved.length, bad.saved[0][6]], [2, { 'Xấu lắm': { n: 1, r: 'answer' } }])
  assert.equal((await run([row('1', 'Xin chào')], () => { throw new Error('AI HTTP 529') })).saved.length, 0)
  const over = await run([row('1', 'Xin chào')], good, { left: 0 })
  assert.deepEqual([over.n.stop, over.saved.length, over.asked.length], ['budget', 0, 0])
  assert.equal((await run([row('1', 'Xin chào')], good, { table: null })).n.stop, 'no_table')
}
