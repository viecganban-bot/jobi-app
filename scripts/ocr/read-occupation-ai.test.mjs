// 직업분류 AI 읽기(read-occupation-ai.mjs) 시험 — 네트워크·열쇠 없음. AI 자리는 가짜 답을 넣는다.
// 실행: node --experimental-strip-types --import ./scripts/ts-extensionless-register.mjs scripts/ocr/read-occupation-ai.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readOccupationByAi, GROUP_PROMPT, CODE_PROMPT } from './read-occupation-ai.mjs'

// 실제 사례: Jollibee(Muaban) — 제목·업무에 "nhân viên bếp"·"sơ chế, chế biến món ăn"가 있었지만 키워드 규칙에 없어 미분류였다
const title = 'Jollibee tuyển nhân viên bếp'
const text = 'Jollibee Kinh Bắc tuyển nhân viên bếp.\nMô tả: sơ chế, chế biến món ăn theo quy trình, giữ vệ sinh khu bếp.\nLương 6-8 triệu. LH 0901234567'
const seq = (...answers) => { const log = []; return { log, ask: async (p) => { log.push(p); return answers[log.length - 1] } } }

// 두 번 묻고(묶음 → 코드) 유효한 코드·원문 그대로의 근거면 인정. 묶음 안 코드만 보여 준다.
// 공식 코드 하나를 실제로 골라 시험한다(목록 안 코드로)
const { default: codes } = await import('../../data/occupations/34-2020/occupation_codes.json', { with: { type: 'json' } })
const cook = codes.find((c) => c.level >= 3 && /bếp|chế biến món ăn/i.test(c.name_vi))
const grp = cook.code.slice(0, 2)
const [cookOut, ...others] = codes.filter((c) => c.parent_code === cook.code).map((c) => c.code)   // 아래 단계가 하나뿐이면 그 5자리로 저장한다(대표 2026-12-24)
assert.equal(others.length, 0)
let s = seq({ group: grp }, { code: cook.code, evidence: 'sơ chế, chế biến món ăn' })
let got = await readOccupationByAi({ title, text }, s.ask)
assert.deepEqual([got.code, got.evidence, got.reason, got.calls], [cookOut, 'sơ chế, chế biến món ăn', 'ok', 2])
assert.ok(s.log[1].includes(cook.code) && !s.log[1].includes('\n1 |'), '두 번째 질문은 고른 묶음 안 코드만')
// 근거는 원문 글자 그대로(대소문자·성조 정규화 차이는 원문 모양으로 되돌려 준다)
s = seq({ group: grp }, { code: cook.code, evidence: 'SƠ CHẾ, CHẾ BIẾN MÓN ĂN' })
got = await readOccupationByAi({ title, text }, s.ask)
assert.equal(got.evidence, 'sơ chế, chế biến món ăn')
// 공식 목록에 없는 코드·원문에 없는 근거(지어냄)·없음 답은 분류 불가(오류가 아님)
s = seq({ group: grp }, { code: '99999', evidence: 'sơ chế, chế biến món ăn' })
assert.equal((await readOccupationByAi({ title, text }, s.ask)).reason, 'ai_invalid_code')
s = seq({ group: grp }, { code: cook.code, evidence: 'đầu bếp trưởng nhà hàng' })
assert.equal((await readOccupationByAi({ title, text }, s.ask)).reason, 'ai_not_in_source')
s = seq({ group: null })
got = await readOccupationByAi({ title, text }, s.ask)
assert.deepEqual([got.code, got.reason, got.calls], ['', 'ai_none', 1])
s = seq({ group: 'zz' })
assert.equal((await readOccupationByAi({ title, text }, s.ask)).reason, 'ai_invalid_code')
// 세부 코드 없음(2026-12-14 수집 3단계 — 10건 시험의 Jollibee 4지점·NYTEK가 '분류 불가'): 첫 읽기가 고른 2단계 묶음과 그 근거가 원문에 있으면 그 단계 코드를 쓴다.
//  근거가 원문에 없거나 없으면 예전처럼 분류 불가. 두 번째 읽기가 코드를 고르면 그 코드(세부)가 이긴다.
s = seq({ group: grp, evidence: 'SƠ CHẾ, CHẾ BIẾN MÓN ĂN' }, { code: null, evidence: null })
got = await readOccupationByAi({ title, text }, s.ask)
assert.deepEqual([got.code, got.evidence, got.reason, got.calls], [grp, 'sơ chế, chế biến món ăn', 'ok_group', 2], '2단계 묶음까지')
s = seq({ group: grp, evidence: 'nấu phở bò' }, { code: null })
assert.equal((await readOccupationByAi({ title, text }, s.ask)).reason, 'ai_none', '묶음 근거가 원문에 없으면 분류 불가')
s = seq({ group: grp }, { code: null })
assert.equal((await readOccupationByAi({ title, text }, s.ask)).reason, 'ai_none', '묶음 근거 없으면 분류 불가')
s = seq({ group: grp, evidence: 'sơ chế, chế biến món ăn' }, { code: cook.code, evidence: 'chế biến món ăn' })
assert.equal((await readOccupationByAi({ title, text }, s.ask)).code, cookOut, '세부 코드가 이김')
assert.ok(GROUP_PROMPT('t', 'x').includes('A role the post names') && GROUP_PROMPT('t', 'x').includes('"evidence"'), '첫 읽기: 이름 붙은 직무로 일을 판단·근거 구절')
// 운영 #7810(ATINO 패션 매장 계산원)이 '사무(Văn phòng)'로 표시된 사례: 매장·식당에서 손님을 상대하는 일은 사무가 아니라 서비스·판매라고 지시한다(직업분류 2·3·4 제외와 맞물림).
assert.ok(GROUP_PROMPT('t', 'x').includes('not office or clerical work'), '첫 읽기: 일터가 일의 종류를 정함')
// 오류는 '분류 불가'가 아니라 오류(입구는 '지금 확인 못 함'으로 보류하고 복구 뒤 다시 판정)
await assert.rejects(readOccupationByAi({ title, text }, async () => { throw new Error('AI HTTP 429') }), /429/)
await assert.rejects(readOccupationByAi({ title, text }, async () => ({ group: 5 })), /bad_answer/)
// 키워드가 있어도 AI 판단을 바꾸지 않는다: 제목에 'bảo vệ'가 있어도 AI가 업무(예: 조리)를 고르면 그대로
s = seq({ group: grp }, { code: cook.code, evidence: 'chế biến món ăn' })
got = await readOccupationByAi({ title: 'Nhân viên bảo vệ bếp ăn', text }, s.ask)
assert.equal(got.code, cookOut)
// 제목(2026-12-14): 같은 두 번째 읽기의 직무 이름을 원문 글자 그대로만 함께 돌려준다 — 원문에 없거나(지어냄) 너무 짧으면 버리고 분류는 그대로.
//   실제 사례(10건 시험): 첫 줄 'BẮC NINH TUYỂN DỤNG GẤP'·주소 줄이 제목이 됨 → 직무 이름 'nhân viên bếp'.
s = seq({ group: grp }, { code: cook.code, evidence: 'sơ chế, chế biến món ăn', title: 'NHÂN VIÊN BẾP' })
got = await readOccupationByAi({ title: 'BẮC NINH TUYỂN DỤNG GẤP', text }, s.ask)
assert.deepEqual([got.code, got.title], [cookOut, 'nhân viên bếp'], '제목은 원문 글자 모양 그대로')
for (const bad of ['Nhân viên phục vụ bàn', 'ab', null, 5]) {
  s = seq({ group: grp }, { code: cook.code, evidence: 'sơ chế, chế biến món ăn', title: bad })
  got = await readOccupationByAi({ title, text }, s.ask)
  assert.deepEqual([got.code, got.title], [cookOut, ''], `제목 버림: ${bad}`)
}
// 2026-12-16 Trung Nguyên: 세부 코드 판독 성공과 직무 제목 추출은 따로 — 세부 코드가 없어도(묶음까지·분류 불가) 첫 읽기가 준 직무 이름을 돌려준다(원문 글자 그대로만).
s = seq({ group: grp, evidence: 'sơ chế, chế biến món ăn', title: 'NHÂN VIÊN BẾP' }, { code: null })
got = await readOccupationByAi({ title, text }, s.ask)
assert.deepEqual([got.code, got.reason, got.title], [grp, 'ok_group', 'nhân viên bếp'], '묶음까지여도 제목')
s = seq({ group: null, title: 'NHÂN VIÊN BẾP' })
got = await readOccupationByAi({ title, text }, s.ask)
assert.deepEqual([got.code, got.reason, got.title], ['', 'ai_none', 'nhân viên bếp'], '분류 불가여도 제목')
s = seq({ group: null, title: 'Nhân viên phục vụ bàn' })
assert.equal((await readOccupationByAi({ title, text }, s.ask)).title, '', '원문에 없는 직무는 만들지 않음')
// 지시문에 원문이 들어가고, 키워드 규칙·예시 코드는 들어가지 않는다
assert.ok(GROUP_PROMPT('T', 'CTY ABC').includes('CTY ABC') && CODE_PROMPT('T', 'CTY ABC', grp).includes('CTY ABC'))
// 실제 실행: 열쇠가 없으면 종료 코드 1, 원문을 출력하지 않는다
const run = spawnSync(process.execPath, ['--experimental-strip-types', '--import', './scripts/ts-extensionless-register.mjs', 'scripts/ocr/read-occupation-ai.mjs'],
  { input: JSON.stringify({ title: 'T', text: 'SECRET-LOOKING TEXT 0912345678' }), env: { PATH: process.env.PATH }, encoding: 'utf8' })
assert.equal(run.status, 1)
assert.equal(run.stdout, '')
assert.ok(run.stderr.includes('occupation_ai_unavailable') && !run.stderr.includes('0912345678'))
// 공식 목록은 파일 읽기가 아니라 가져오기로 싣는다(서버 묶음에도 같은 목록이 들어가게, #1503) — 묶음 질문에 공식 2단계 묶음이 빠짐없이 나온다
const groups = codes.filter((c) => c.level === 2)
const groupPrompt = GROUP_PROMPT('t', 'x')
assert.ok(groups.length > 10 && groups.every((g) => groupPrompt.includes(`${g.code} | ${g.name_vi}`)), '묶음 질문에 공식 2단계 묶음 전부')

// 사진 분류(대표 2026-12-14): 같은 둘째 호출이 근무환경·생산 제품도 답한다(추가 호출 없음). 목록에 없는 값·원문에 없는 근거는 '미확인'(null)으로 — 오류가 아님.
{
  const { PHOTO_ENVS, PHOTO_PRODUCTS, checkPhotoClass } = await import('../../src/lib/photoClass.mjs')
  assert.ok(PHOTO_ENVS.includes('nha_hang_nuong') && PHOTO_PRODUCTS.includes('baobi-in'), '값 목록은 사진 목록(manifest)에서')
  assert.ok(CODE_PROMPT('t', 'x', grp).includes('nha_may_nhua') && CODE_PROMPT('t', 'x', grp).includes('"class_evidence"'), '둘째 질문에 환경·제품·근거 항목')
  s = seq({ group: grp }, { code: cook.code, evidence: 'sơ chế, chế biến món ăn', env: 'nha_hang', product: null, class_evidence: 'khu bếp' })
  got = await readOccupationByAi({ title, text }, s.ask)
  assert.deepEqual([got.calls, got.photo_class], [2, { env: 'nha_hang', product: null, evidence: 'khu bếp', v: 1 }])
  // 목록에 없는 환경·원문에 없는 근거 → 미확인(둘 다 null)
  assert.deepEqual(checkPhotoClass({ env: 'xyz', product: null, class_evidence: 'khu bếp' }, text), { env: null, product: null, evidence: null, v: 1 })
  assert.deepEqual(checkPhotoClass({ env: 'nha_hang', product: null, class_evidence: 'không có trong bài' }, text), { env: null, product: null, evidence: null, v: 1 })
  assert.deepEqual(checkPhotoClass({ env: null, product: null, class_evidence: null }, text), { env: null, product: null, evidence: null, v: 1 })
  // 직업코드가 분류 불가여도 사진 분류는 같은 호출에서 이미 읽었으면 돌려준다
  s = seq({ group: grp }, { code: null, evidence: null, env: 'nha_hang', product: null, class_evidence: 'khu bếp' })
  got = await readOccupationByAi({ title, text }, s.ask)
  assert.deepEqual([got.code, got.photo_class.env], ['', 'nha_hang'])
  // 단독 호출: 1번, 같은 검증. 오류는 던진다(분류하지 않음)
  const { readPhotoClassByAi, PHOTO_CLASS_ONLY_PROMPT } = await import('./read-occupation-ai.mjs')
  s = seq({ env: 'nha_hang', product: null, class_evidence: 'khu bếp' })
  const only = await readPhotoClassByAi({ title, text }, s.ask)
  assert.deepEqual([only.calls, only.photo_class.env, s.log.length], [1, 'nha_hang', 1])
  assert.ok(PHOTO_CLASS_ONLY_PROMPT('t', 'x').includes('nha_may_nhua'))
  await assert.rejects(readPhotoClassByAi({ title, text }, async () => { throw new Error('AI HTTP 429') }), /429/)
  await assert.rejects(readPhotoClassByAi({ title, text }, async () => null), /bad_answer/)
}

// 채용 글이 아님(대표 2026-12-17 ③): 첫 읽기가 hiring=false면 분류하지 않고 not_hiring — 두 번째 읽기 없음(추가 호출 없음)
{
  const s = seq({ hiring: false, group: null, evidence: null, title: null })
  const got = await readOccupationByAi({ title: 'Khóa học tiếng Trung', text: 'Khóa học tiếng Trung cấp tốc, đăng ký ngay' }, s.ask)
  assert.deepEqual([got.not_hiring, got.code, got.reason, s.log.length], [true, '', 'ai_not_hiring', 1])
  const job = seq({ hiring: true, group: null, evidence: null, title: null })
  assert.equal((await readOccupationByAi({ title, text }, job.ask)).not_hiring, undefined, '채용 글은 예전대로')
  assert.ok(GROUP_PROMPT('', '').includes('"hiring"'))
}

// 모집 직무 목록(대표 2026-12-18 최신 공고 우선 중복 판정): 직무마다 원문 글자 그대로의 이름 + 그 묶음의 세부 코드.
//  첫 읽기 묶음의 직무는 코드 읽기가 같이 고르고(추가 호출 없음), 다른 묶음 직무만 묶음당 한 번 더 묻는다. 원문에 없는 직무·목록 밖 코드·다른 묶음 코드는 버린다.
{
  const { ROLE_CODE_PROMPT, ROLES_MAX } = await import('./read-occupation-ai.mjs')
  const waiter = codes.find((c) => c.code === '5131'), chef = codes.find((c) => c.code === '5120'), cashier = codes.find((c) => c.code === '5230')
  assert.ok(waiter && chef && cashier, '시험 코드가 공식 목록에 있음')
  const post = 'JOYTHAI TUYỂN GẤP NHÂN VIÊN KHỐI BẾP\nBếp Phụ: 8.000.000 - 11.400.000 VNĐ/tháng\nBếp chính: 9.600.000 VNĐ/tháng\nThu ngân: 8 triệu\nPhục vụ bàn'
  const s2 = seq(
    { hiring: true, group: '51', evidence: 'Bếp Phụ', title: 'NHÂN VIÊN KHỐI BẾP',
      roles: [{ group: '51', role: 'bếp phụ' }, { group: '51', role: 'Bếp chính' }, { group: '52', role: 'Thu ngân' }, { group: '51', role: 'Phụ bếp trưởng ca' }, { group: '99', role: 'Phục vụ bàn' }] },
    { code: chef.code, evidence: 'Bếp Phụ', title: 'NHÂN VIÊN KHỐI BẾP', roles: [{ role: 'Bếp Phụ', code: chef.code }, { role: 'Bếp chính', code: chef.code }, { role: 'Bếp chính', code: '9999' }] },
    { roles: [{ role: 'Thu ngân', code: cashier.code }, { role: 'Thu ngân', code: waiter.code }] })
  const r = await readOccupationByAi({ title: 'x', text: post }, s2.ask)
  // 5120은 아래가 51200 하나뿐이라 51200으로, 5230은 셋이라 그대로(대표 2026-12-24)
  assert.deepEqual(r.roles, [{ code: '51200', role: 'Bếp Phụ' }, { code: '51200', role: 'Bếp chính' }, { code: cashier.code, role: 'Thu ngân' }],
    '직무 이름은 원문 글자 그대로(대소문자 포함), 원문에 없는 직무·목록 밖 묶음·목록 밖 코드·다른 묶음 코드는 버림')
  assert.equal(r.calls, 3, '첫 읽기 묶음 밖 묶음(52)만 한 번 더')
  const roleLine = (p) => p.split('\n').find((l) => l.startsWith('- "roles"'))
  assert.ok(roleLine(s2.log[1]).includes('"Bếp Phụ", "Bếp chính"') && !roleLine(s2.log[1]).includes('Thu ngân'), '코드 읽기에는 그 묶음 직무만(원문 표기)')
  assert.ok(roleLine(s2.log[2]).includes('"Thu ngân"') && s2.log[2].includes(cashier.code), '다른 묶음 직무는 그 묶음 코드 목록으로')
  // 다른 묶음 읽기가 실패해도 직업코드·첫 묶음 직무는 그대로
  const s3 = { n: 0, ask: async (p) => { s3.n++; if (s3.n === 1) return { hiring: true, group: '51', evidence: 'Bếp Phụ', roles: [{ group: '51', role: 'Bếp Phụ' }, { group: '52', role: 'Thu ngân' }] }
    if (s3.n === 2) return { code: chef.code, evidence: 'Bếp Phụ', roles: [{ role: 'Bếp Phụ', code: chef.code }] }
    throw new Error('http_529') } }
  const r3 = await readOccupationByAi({ title: 'x', text: post }, s3.ask)
  assert.deepEqual([r3.code, r3.roles], ['51200', [{ code: '51200', role: 'Bếp Phụ' }]])
  // 직무 목록이 없으면 빈 목록(중복 판정은 예전 공고처럼 다룸), 직무 수 상한
  assert.deepEqual((await readOccupationByAi({ title, text }, seq({ group: grp }, { code: cook.code, evidence: 'sơ chế, chế biến món ăn' }).ask)).roles, [])
  assert.equal(ROLES_MAX, 8)
  assert.ok(GROUP_PROMPT('', '').includes('"roles"') && CODE_PROMPT('', '', '51', ['Bếp Phụ']).includes('"Bếp Phụ"') && ROLE_CODE_PROMPT('', '', '52', ['Thu ngân']).includes('5230'))
}

// 같은 글은 같은 대표 직무(2026-12-24, 여러 직무를 뽑는 글이 읽을 때마다 81891·21410·24로 바뀐 사례): AI가 직무를 어떤 순서·어떤 큰 묶음으로 답하든 글에 가장 먼저 나온 직무로 정한다.
{
  const post = 'TUYỂN DỤNG\n1. Nhân viên in tem\n2. Kỹ sư QE\n3. Nhân viên pháp chế'
  const R = [{ group: '81', role: 'Nhân viên in tem' }, { group: '21', role: 'Kỹ sư QE' }, { group: '26', role: 'Nhân viên pháp chế' }]
  for (const [g, order, t] of [['81', [0, 1, 2], 'Nhân viên in tem'], ['21', [1, 0, 2], 'Kỹ sư QE'], ['26', [2, 1, 0], 'Nhân viên pháp chế']]) {
    const s4 = seq({ hiring: true, group: g, other_group: '24', evidence: t, title: t, roles: order.map((i) => R[i]) }, { code: '81891', evidence: 'Nhân viên in tem', title: t, roles: [] }, { roles: [] }, { roles: [] })
    const r = await readOccupationByAi({ title: '', text: post }, s4.ask)
    assert.deepEqual([r.code, r.evidence, r.title], ['81891', 'Nhân viên in tem', 'Nhân viên in tem'], `첫 읽기가 ${g}를 골라도 같은 대표 직무`)
    assert.ok(s4.log[1].includes('for this position only: "Nhân viên in tem"') && s4.log[1].includes('\n81891 |'), '코드 질문은 대표 직무 하나와 그 묶음')
    // 세부 코드를 못 골라도 대표 직무의 묶음·이름이 근거
    const s5 = seq({ hiring: true, group: g, evidence: t, roles: order.map((i) => R[i]) }, { code: null }, { roles: [] }, { roles: [] })
    const q = await readOccupationByAi({ title: '', text: post }, s5.ask)
    assert.deepEqual([q.code, q.evidence, q.reason], ['81', 'Nhân viên in tem', 'ok_group'])
  }
  // 사이트 제목이 있는 글은 제목에 적힌 직무가 먼저, 여러 직무를 묶는 제목은 그대로
  const s6 = seq({ hiring: true, group: '81', evidence: 'Kỹ sư QE', title: 'TUYỂN DỤNG', roles: R }, { code: '21410', evidence: 'Kỹ sư QE', title: 'TUYỂN DỤNG' }, { roles: [] }, { roles: [] })
  const r6 = await readOccupationByAi({ title: 'Cần tuyển Kỹ sư QE', text: post }, s6.ask)
  assert.ok(s6.log[1].includes('only: "Kỹ sư QE"')); assert.deepEqual([r6.code, r6.title], ['21410', 'TUYỂN DỤNG'])
}
// 묶음 경계(#8277 'Vận hành máy CNC 3 trục'이 81210 ↔ 72230): 첫 읽기가 헷갈린 둘째 묶음까지 한 질문에서 공식 업무 설명을 견준다. 추가 호출 없음.
{
  const post = 'KTV VẬN HÀNH CNC\nVận hành máy CNC 3 trục'
  for (const [g, o] of [['81', '72'], ['72', '81']]) {
    const s7 = seq({ hiring: true, group: g, other_group: o, evidence: 'Vận hành máy CNC 3 trục', roles: [{ group: g, role: 'KTV VẬN HÀNH CNC' }] }, { code: '72230', evidence: 'Vận hành máy CNC 3 trục', roles: [{ role: 'KTV VẬN HÀNH CNC', code: '72230' }] })
    const r = await readOccupationByAi({ title: '', text: post }, s7.ask)
    assert.deepEqual([r.code, r.calls, r.roles], ['72230', 2, [{ code: '72230', role: 'KTV VẬN HÀNH CNC' }]])
    assert.ok(/\n7223 \|[^\n]*official duties:[^\n]*điều khiển bằng số/.test(s7.log[1]) && /\n8121 \|[^\n]*official duties:[^\n]*quặng/.test(s7.log[1]), '두 묶음의 공식 업무 설명이 함께 보임')
    assert.ok(!s7.log[1].includes('several positions'), '직무가 하나면 대표 직무 문장 없음')
  }
  const s8 = seq({ group: grp, other_group: 'zz' }, { code: cook.code, evidence: 'sơ chế, chế biến món ăn' })
  assert.equal((await readOccupationByAi({ title, text }, s8.ask)).code, cookOut, '목록에 없는 둘째 묶음은 무시')
}

// 직무가 많은 글(2026-12-24 ADTEK — 25개쯤 뽑는 글에 '최대 8개'라고 물어 AI가 매번 다른 8개를 골라 대표 직무가 31220·17·17310으로 바뀜): 전부 적게 하고, 자르기는 글 순서로 코드가 한다.
{
  assert.doesNotMatch(GROUP_PROMPT('', ''), /at most \d+/, 'AI에게 직무 수를 줄이라고 하지 않음')
  const names = ['Quản lý hải quan', 'Chủ quản sản xuất', 'Nhân viên pháp chế', 'Quản lý dự án', 'Tổ trưởng chất lượng', 'Kỹ sư QE', 'Trợ lý sản xuất', 'Tạp vụ', 'Nhân viên cơ điện', 'Công nhân kho', 'Văn thư kho', 'Nhân viên in tem']
  const post = `TUYỂN DỤNG\n${names.join('\n')}`
  for (const order of [names, [...names].reverse(), [...names.slice(6), ...names.slice(0, 6)]]) {
    const s7 = seq({ hiring: true, group: '31', evidence: order[0], title: order[0], roles: order.map((role) => ({ group: '31', role })) }, { code: null, roles: names.map((role) => ({ role, code: '31220' })) })
    const r7 = await readOccupationByAi({ title: '', text: post }, s7.ask)
    assert.deepEqual([r7.evidence, r7.title, r7.roles.map((x) => x.role)], ['Quản lý hải quan', 'Quản lý hải quan', names.slice(0, 8)], '답 순서와 상관없이 같은 대표 직무·같은 앞 8개')
  }
}

// 세부 코드 단계(대표 2026-12-24): 4자리와 그 하나뿐인 5자리는 같은 코드로, 대표 직무 코드를 비워도 직무 목록에 있으면 그 코드로, 아래가 여럿이면 더 내려가지 않는다.
{
  const post = 'Tuyển Kỹ sư quy trình chất lượng PQE\nTuyển Kỹ sư R&D thiết kế cơ khí', [A, B] = ['Kỹ sư quy trình chất lượng PQE', 'Kỹ sư R&D thiết kế cơ khí']
  const first = { hiring: true, group: '21', evidence: A, title: A, roles: [{ group: '21', role: A }, { group: '21', role: B }] }
  for (const second of [
    { code: '2141', evidence: A, roles: [{ role: A, code: '2141' }, { role: B, code: '2144' }] },
    { code: '21410', evidence: A, roles: [{ role: A, code: '21410' }, { role: B, code: '21440' }] },
    { code: null, evidence: null, title: null, roles: [{ role: B, code: '2144' }, { role: A, code: '2141' }] },
  ]) {
    const r8 = await readOccupationByAi({ title: '', text: post }, seq(first, second).ask)
    assert.deepEqual([r8.code, r8.evidence, r8.reason, r8.roles.map((x) => x.code).sort()], ['21410', A, 'ok', ['21410', '21440']])
  }
  const many = codes.find((c) => c.level === 4 && codes.filter((k) => k.parent_code === c.code).length > 1)
  const r9 = await readOccupationByAi({ title: '', text: 'Cần tuyển thợ' }, seq({ group: many.code.slice(0, 2) }, { code: many.code, evidence: 'thợ' }).ask)
  assert.equal(r9.code, many.code, '아래가 여럿이면 추정해 내려가지 않음')
  assert.match(CODE_PROMPT('', '', '21'), /Do not assume duties/); assert.match(CODE_PROMPT('', '', '21', [A]), /answer every listed position even when "code" is null/)
}

// 답 길이 한도는 바꿔 넣은 ask(받는 곳의 실제 경로)에도 전해진다 — 기본 ask에만 두면 실제로는 3000에서 잘려 다른 묶음 직무가 조용히 빠졌다
{
  const seen = []
  await readOccupationByAi({ title, text }, async (_p, o) => { seen.push(o.maxTokens); return seen.length === 1 ? { group: grp } : { code: cook.code, evidence: 'sơ chế, chế biến món ăn' } })
  assert.deepEqual(seen, [6000, 6000])
}

// 근무환경이 공장·창고인가(대표 2026-12-24 공단 위치 핀은 공장 글만): 사진 목록의 업종 묶음 그대로, 식당·카페·매장·모르는 값은 아님
{
  const { isFactoryEnv } = await import('../../src/lib/photoClass.mjs')
  assert.deepEqual(['nha_may', 'nha_may_dien_tu', 'kho_hang', 'nha_hang', 'cafe', 'ban_hang_sieu_thi', 'khach_san', '', 'x'].map(isFactoryEnv), [true, true, true, false, false, false, false, false, false])
}

console.log('read-occupation-ai: 2회 읽기·공식 코드 대조·근거 원문 대조·분류 불가·오류·열쇠 없음 시험 통과')
