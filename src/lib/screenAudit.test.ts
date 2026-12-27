import { expectedTitle, expectedCompanyLine, brokenCompanyLine } from './inspectReading'
import { screenAudit, areaFindings, amounts, linkPoint, phoneDigits, BENEFIT_ORDER, type ScreenView, type ScreenJob } from './screenAudit'

function assert(c: unknown, m: string) { if (!c) throw new Error('FAIL: ' + m) }

// sb-5876(2026-11-10) 고치기 전 화면 — 3건 모두 확정 오류로 잡아야 한다
const job: ScreenJob = {
  id: 5876, title: 'CÔNG TY TNHH ZHAN AN – TUYỂN DỤNG CÔNG NHÂN SẢN XUẤT', company: 'CÔNG TY TNHH ZHAN AN',
  source_text: 'CÔNG TY TNHH ZHAN AN – TUYỂN DỤNG CÔNG NHÂN SẢN XUẤT\nLương 8.000.000 - 10 triệu\nCó xe đưa đón, bao ăn trưa\nLH 0912 345 678',
  googlePin: { lat: 21.1585515, lng: 106.0664443 }, apiPins: ['21.1585515,106.0664443'],
}
const before: ScreenView = {
  device: 'pc', title: '– TUYỂN DỤNG CÔNG NHÂN SẢN XUẤT', company: 'TY TNHH ZHAN AN',
  mapLinks: ['https://www.google.com/maps/dir/?api=1&destination=C%C3%94NG%20TY%20TNHH%20ZHAN%20AN%2C%20B%E1%BA%AFc%20Ninh'],
  pins: ['21.1585515,106.0664443'], tel: ['0912345678'], zalo: [], benefits: ['bus', 'meal'], salary: '8 - 10 triệu',
}
const f0 = screenAudit(job, [before])
assert(f0.some((f) => f.key === 'title' && f.sure && f.detail.includes('기호로 시작')), '제목 대시 → 확정 오류')
assert(f0.some((f) => f.key === 'company' && f.sure), '회사 줄 깨짐 → 확정 오류')
assert(f0.some((f) => f.key === 'directions' && f.sure), 'Google 핀인데 글자 검색 버튼 → 확정 오류')
assert(!f0.some((f) => ['phone', 'benefit', 'salary', 'pin'].includes(f.key)), `원문에 있는 전화·아이콘·급여는 문제 아님: ${JSON.stringify(f0)}`)

// 고친 뒤 화면 — 문제 없음
const after: ScreenView = { ...before, title: 'TUYỂN DỤNG CÔNG NHÂN SẢN XUẤT', company: 'CÔNG TY TNHH ZHAN AN',
  mapLinks: ['https://www.google.com/maps/dir/?api=1&destination=21.1585515,106.0664443'] }
const f1 = screenAudit(job, [after, { ...after, device: 'mobile' }])
assert(f1.length === 0, `고친 화면은 통과: ${JSON.stringify(f1)}`)

// 원문에 없는 전화(확정)·근거 없는 아이콘(불명확)·원문에 없는 금액(불명확)
const f2 = screenAudit(job, [{ ...after, tel: ['+84 987 654 321'], benefits: ['dorm'], salary: '12 triệu' }])
assert(f2.some((f) => f.key === 'phone' && f.sure), '원문 없는 전화 → 확정')
assert(f2.some((f) => f.key === 'benefit' && !f.sure), '근거 없는 아이콘 → 불명확')
assert(f2.some((f) => f.key === 'salary' && !f.sure), '원문 없는 금액 → 불명확')
// 원문이 없으면(고용주 직접 등록 등) 전화 대조는 불명확
assert(screenAudit({ ...job, source_text: '' }, [{ ...after, tel: ['0987654321'] }]).every((f) => f.key !== 'phone' || !f.sure), '원문 없음 → 불명확')
// 버튼 좌표가 핀과 멀면 확정 오류, 지도 목록 핀과 상세 핀이 다르면 확정 오류
assert(screenAudit({ ...job, googlePin: null }, [{ ...after, mapLinks: ['https://www.google.com/maps/dir/?api=1&destination=21.2,106.1'] }]).some((f) => f.key === 'directions' && f.sure), '버튼 좌표 ≠ 핀')
assert(screenAudit({ ...job, googlePin: null, apiPins: ['21.3,106.2'] }, [after]).some((f) => f.key === 'pin' && f.sure), '상세 핀 ≠ 지도 목록 핀')
// 핀 집합은 양방향 대조: 목록 핀 2곳인데 상세엔 1곳 / 목록 핀 있는데 상세 0곳 / 목록 0곳인데 상세 핀 있음 → 확정 오류, 목록을 못 읽음(null)이면 생략
const two = ['21.1585515,106.0664443', '21.3,106.2']
assert(screenAudit({ ...job, googlePin: null, apiPins: two }, [after]).some((f) => f.key === 'pin' && f.sure), '목록 핀 2곳, 상세 1곳 → 오류')
assert(screenAudit({ ...job, googlePin: null, apiPins: two }, [{ ...after, pins: [] }]).some((f) => f.key === 'pin' && f.sure), '상세 핀 0곳 → 오류')
assert(screenAudit({ ...job, googlePin: null, apiPins: [] }, [after]).some((f) => f.key === 'pin' && f.sure), '목록 0곳, 상세 핀 있음 → 오류')
assert(!screenAudit({ ...job, googlePin: null, apiPins: null }, [after]).some((f) => f.key === 'pin'), '목록 못 읽음 → 대조 생략')
// PC·모바일 같은 문제는 한 줄
assert(screenAudit(job, [before, { ...before, device: 'mobile' }]).filter((f) => f.key === 'title' && f.detail.includes('기호')).length === 1, 'PC·모바일 한 줄')
// ⑦ 영역 배치(운영 공고 전체 대조용, R2 #753): 줄이 허용 영역에 있으면 통과, 금지 영역에만 있으면 확정 오류, 영역을 못 읽으면 통과가 아니라 미검증
{
  const src = 'CÔNG TY ABC tuyển công nhân\nGiới tính: Nam, Nữ 18-40 tuổi\nLương: 310k/ngày\nLàm việc 7h30-16h30\nLiên hệ: 0388492985'
  const j = { id: 1, title: 'ABC tuyển công nhân', company: 'CÔNG TY ABC', source_text: src, employer_phone: '0388492985' }
  const okAreas = { '①': 'Điều kiện làm việc Mức lương 310.000đ/ngày Thời gian làm việc 7h30-16h30', '②': 'Thông tin tuyển dụng Giới tính: Nam, Nữ 18-40 tuổi', '③': 'Khu vực làm việc Bắc Ninh', '④': 'Mô tả công việc Liên hệ: 0388492985' } as const
  const mk = (areas: ScreenView['areas']): ScreenView => ({ device: 'PC', title: 'ABC tuyển công nhân', company: 'CÔNG TY ABC', mapLinks: [], pins: [], tel: [], zalo: [], benefits: [], areas })
  const placement = (areas: ScreenView['areas']) => areaFindings(j, src, mk(areas))
  assert(placement(okAreas).length === 0, '맞는 영역 → 문제 없음')
  assert(placement({ ...okAreas, '②': okAreas['②'] + ' Liên hệ: 0388492985' }).some((f) => f.key === 'placement' && f.sure) === false, '연락처가 ②에도 있어도 ④에 있으면(허용 영역) 오류 아님')
  // 주입 결함: 연락처 줄이 ④가 아니라 ②에만 있음 → 확정 오류
  const wrong = placement({ ...okAreas, '④': 'Mô tả công việc', '②': okAreas['②'] + ' Liên hệ: 0388492985' })
  assert(wrong.some((f) => f.key === 'placement' && f.sure && f.detail.includes('②')), '연락처가 ②에만 → 확정 오류')
  // 주입 결함: 급여 줄이 ②에만 있음
  assert(placement({ ...okAreas, '①': 'Điều kiện làm việc', '②': okAreas['②'] + ' Lương: 310k/ngày' }).some((f) => f.key === 'placement' && f.sure), '급여가 ②에만 → 확정 오류')
  // 화면이 이름표를 바꿔 보여 줘도(Lương → Mức lương) 값으로 찾아 같은 확정 오류
  assert(placement({ ...okAreas, '①': 'Điều kiện làm việc', '②': 'Thông tin tuyển dụng Mức lương 310.000đ/ngày' }).some((f) => f.key === 'placement' && f.sure), '이름표 바뀐 급여가 ②에만 → 확정 오류')
  // 주입 결함: 모집 조건 줄이 ③에만 있음
  assert(placement({ ...okAreas, '②': 'Thông tin tuyển dụng', '③': okAreas['③'] + ' Giới tính: Nam, Nữ 18-40 tuổi' }).some((f) => f.key === 'placement' && f.sure), '모집 조건이 ③에만 → 확정 오류')
  // 못 읽음 = 미검증(통과 아님)
  assert(placement(undefined).length === 0, '수집 안 한 호출 → 대조 생략')
  assert(placement({ '①': '', '②': '', '③': '', '④': '' })[0].key === 'areas', '전부 비어 있음 → 미검증')
  // 전화번호는 상세 칸에서 일부러 지운다(대표 2026-12-08 「전화번호 화면 비노출」, #1460) — 원문 번호가 ④에 없어도 '빠짐 의심' 경고를 내지 않는다
  const hidden = placement({ ...okAreas, '④': 'Mô tả công việc Nhân viên Liên hệ:' })
  assert(hidden.length === 0, '전화번호를 지운 ④ → 배치 경고 없음(빠짐 의심 없음)')
  assert(placement({ ...okAreas, '④': 'Mô tả công việc Nhân viên' }).every((f) => !f.detail.includes('빠짐')), '번호가 ④에 없어도 빠짐 의심 아님')
  // 운영 대조(2026-11-12)에서 나온 오탐: "22 trở lên"·"HSK3 trở lên"의 tr(trở)을 급여 단위로 읽어 ②의 모집 조건 줄을 오류로 잡았다 — 급여가 아닌 줄은 어느 영역에 있어도 배치 오류가 아니다
  const req = 'Tốt nghiệp THCS trở lên (9/12), tuổi từ 22 trở lên\nBiết tiếng Trung HSK2 – HSK3 trở lên, lương THỎA THUẬN'
  const jr = { id: 3, title: 't', company: 'c', source_text: req }
  assert(areaFindings(jr, req, { ...mk({ '①': 'Điều kiện làm việc', '②': 'Thông tin tuyển dụng ' + req, '③': 'Khu vực làm việc', '④': 'Mô tả công việc' }) }).every((f) => f.key !== 'placement' || !f.sure), '"trở lên" 줄은 급여로 오인하지 않음')
}
// ⑧ 업종: 공단·공장 글인데 5(서비스·판매) → 불명확, 가게 낱말이 있으면 문제 없음
{
  const v: ScreenView = { device: 'PC', title: 't', mapLinks: [], pins: [], tel: [], zalo: [], benefits: [] }
  const base = { id: 2, title: 't', company: 'c' }
  assert(screenAudit({ ...base, source_text: 'Công ty ABC tuyển công nhân tại KCN VSIP Bắc Ninh\nLương 8 triệu', occupation_code: '5' }, [v]).some((f) => f.key === 'industry' && !f.sure), '공장 글 + 5 → 불명확')
  assert(!screenAudit({ ...base, source_text: 'Quán ăn ABC tuyển phục vụ gần KCN VSIP\nLương 8 triệu', occupation_code: '5' }, [v]).some((f) => f.key === 'industry'), '가게 글 + 5 → 정상')
  assert(!screenAudit({ ...base, source_text: 'Công ty ABC tuyển công nhân tại KCN VSIP Bắc Ninh', occupation_code: '9' }, [v]).some((f) => f.key === 'industry'), '공장 글 + 공장 코드 → 정상')
}
// 지도 요소가 시간 안에 안 떠 핀을 못 읽은 화면(sb-5438 모바일 2026-11-12): 핀 불일치 확정 오류가 아니라 미검증으로 구분하고, 실제로 읽었는데 다르면 여전히 확정 오류
{
  const base: ScreenView = { device: 'mobile', title: 'T', mapLinks: [], pins: [], tel: [], zalo: [], benefits: [] }
  const j: ScreenJob = { id: 7, title: 'T', company: null, googlePin: null, apiPins: ['21.2,106.0'] }
  const unread = screenAudit(j, [{ ...base, pinsUnread: true }])
  assert(unread.some((f) => f.key === 'pin_unread' && !f.sure) && !unread.some((f) => f.key === 'pin' && f.sure), '핀 못 읽음 → 미검증(확정 오류 아님)')
  assert(screenAudit(j, [base]).some((f) => f.key === 'pin' && f.sure), '읽었는데 핀이 없으면 여전히 확정 오류')
  assert(screenAudit(j, [{ ...base, pins: ['21.2,106.0'] }]).length === 0, '핀 일치 → 문제 없음')
}
// 목록·메인 카드 대조(R2 잔여 검증): 카드를 못 찾으면 통과가 아니라 미검증, 카드 값이 원문·상세와 다르면 판정 불명확, 같으면 문제 없음
{
  const v: ScreenView = { device: 'PC', title: 'ABC tuyển công nhân', company: 'CÔNG TY ABC', salary: '8.000.000đ/tháng', mapLinks: [], pins: [], tel: [], zalo: [], benefits: [] }
  const base: ScreenJob = { id: 8, title: 'ABC tuyển công nhân', company: 'CÔNG TY ABC', source_text: 'CÔNG TY ABC tuyển công nhân\nLương 8.000.000đ/tháng\nLH 0912345678' }
  const ok = { title: 'tuyển công nhân', company: 'ABC', salary: 'Lương tháng 8.000.000đ/tháng' }
  assert(screenAudit({ ...base, cards: { PC: ok } }, [v]).filter((f) => f.key.startsWith('card')).length === 0, '카드가 상세·원문과 같음 → 문제 없음')
  assert(screenAudit({ ...base, cards: { PC: { ...ok, salary: 'Lương ngày 8.000.000đ' } } }, [{ ...v, salary: '8.000.000đ/tháng, 9.000.000đ/tháng' }]).every((f) => f.key !== 'card_salary'), '카드 금액이 상세 금액의 일부(대표 1개)면 같은 값')
  assert(screenAudit({ ...base, cards: { PC: null } }, [v]).some((f) => f.key === 'card_unread' && !f.sure), '카드 못 찾음 → 미검증')
  assert(screenAudit({ ...base, cards: { PC: { ...ok, salary: 'Lương tháng 9.000.000đ/tháng' } } }, [v]).some((f) => f.key === 'card_salary' && !f.sure), '카드 급여가 원문·상세와 다름')
  assert(screenAudit({ ...base, cards: { PC: { ...ok, title: 'Nhân viên bán hàng' } } }, [v]).some((f) => f.key === 'card_title'), '카드 제목이 상세와 다름')
  assert(screenAudit({ ...base, cards: { PC: { ...ok, company: 'ZZZ' } } }, [v]).some((f) => f.key === 'card_company'), '카드 상호가 회사명과 다름')
  assert(screenAudit({ ...base, cards: { PC: [] } }, [v]).some((f) => f.key === 'card_unread'), '어느 화면에도 카드가 없으면(빈 배열) 미검증')
  assert(screenAudit({ ...base, cards: { PC: [ok] } }, [v]).every((f) => !f.key.startsWith('card')), '한 화면에서만 나와도 그 카드가 같으면 문제 없음(다른 화면에 없는 것은 미검증이 아님)')
  assert(screenAudit({ ...base, cards: { PC: [ok, { ...ok, salary: 'Lương tháng 9.000.000đ/tháng' }] } }, [v]).some((f) => f.key === 'card_salary'), '여러 화면 중 한 화면 카드만 달라도 잡음')
  assert(screenAudit(base, [v]).every((f) => !f.key.startsWith('card')), '카드를 수집하지 않은 호출은 대조 생략')
  const bad = { ...ok, salary: 'Lương tháng 99.000.000đ/tháng' }
  assert(screenAudit({ ...base, cards: { PC: [ok, bad] } }, [v]).some((f) => f.key === 'card_salary'), '메인 카드는 맞고 검색 카드만 틀려도 잡음')
  assert(screenAudit({ ...base, cards: { PC: [ok, null] } }, [v]).some((f) => f.key === 'card_unread'), '한 화면을 못 읽으면 미검증')
  assert(screenAudit({ ...base, cards: { PC: { title: '', company: '', salary: '' } } }, [v]).some((f) => f.key === 'card_unread'), '카드 글자가 비면 통과가 아니라 미검증')
  // 시급(10만 미만)도 금액으로 대조한다
  const hv: ScreenView = { ...v, salary: '25.000đ/giờ' }
  const hb: ScreenJob = { ...base, source_text: 'CÔNG TY ABC tuyển công nhân\nLương 25.000đ/giờ\nLH 0912345678' }
  assert(screenAudit({ ...hb, cards: { PC: { ...ok, salary: '99.000đ/giờ' } } }, [hv]).some((f) => f.key === 'card_salary'), '시급 카드가 원문·상세와 다르면 잡음')
  assert(screenAudit({ ...hb, cards: { PC: { ...ok, salary: '25.000đ/giờ' } } }, [hv]).every((f) => !f.key.startsWith('card')), '시급 카드가 같으면 문제 없음')
  const rv: ScreenView = { ...v, salary: '25.000 - 30.000đ/giờ' }
  const rb: ScreenJob = { ...base, source_text: 'CÔNG TY ABC tuyển công nhân\nLương 25.000 - 30.000đ/giờ\nLH 0912345678' }
  assert(screenAudit({ ...rb, cards: { PC: { ...ok, salary: '99.000đ/giờ' } } }, [rv]).some((f) => f.key === 'card_salary'), '범위 시급 앞 금액도 대조함')
}
// 제목·회사 줄 기대값은 검사기 전용 읽기가 결정 0007 글로 따로 만든다(화면 companyBranch 함수 불사용): 사람이 정한 기대값과 같아야 하고, 화면이 틀리면 잡아야 한다
{
  const cl = (t: string, c: string | null) => expectedCompanyLine(t, c)
  assert(cl('Highlands Coffee tuyển nhân viên bán hàng, pha chế và phục vụ', 'Highlands Coffee Mường Thanh Bắc Ninh') === 'Mường Thanh Bắc Ninh', '제목에 브랜드가 있으면 지점명만')
  assert(cl('CTY KDA tuyển nam, nữ làm linh kiện tai nghe tại KCN Yên Phong', 'KDA') === undefined, '회사명이 제목에 다 있고 지점 없음 → 줄 없음')
  assert(cl('Việc làm chính thức đi làm ngay', 'Công ty TNHH ADTEK Việt Nam') === 'Công ty TNHH ADTEK Việt Nam', '제목에 회사명 없음 → 회사명 그대로')
  assert(cl('TEFAL TUYỂN PG BÁN HÀNG GIA DỤNG', 'Tefal') === undefined, '대소문자·성조 차이는 같은 글자')
  assert(cl('Coffee shop tuyển', 'Co Ltd') === 'Co Ltd', '낱말 중간 일치 불인정')
  assert(cl('– TUYỂN DỤNG CÔNG NHÂN SẢN XUẤT', 'CÔNG TY TNHH ZHAN AN') === 'CÔNG TY TNHH ZHAN AN', '회사 형태 낱말만 일치는 일치가 아님')
  assert(cl('x', '') === undefined && cl('x', null) === undefined, '회사명 없음')
  assert(expectedTitle('WALLACE BẮC NINH TUYỂN DỤNG NHÂN VIÊN', 'WALLACE BẮC NINH') === 'TUYỂN DỤNG NHÂN VIÊN', '제목 앞 회사명 떼기')
  assert(expectedTitle('Công ty ABC - Tuyển công nhân', 'Công ty ABC') === 'Tuyển công nhân', '이어 붙은 대시도 뗌')
  assert(expectedTitle('Công ty ABC', 'Công ty ABC') === 'Công ty ABC', '남는 글자가 없으면 원래 제목')
  assert(expectedTitle('Tuyển công nhân Công ty ABC', 'Công ty ABC') === 'Tuyển công nhân Công ty ABC', '뒤에 있는 회사명은 떼지 않음')
  assert(brokenCompanyLine('TY TNHH ZHAN AN', 'CÔNG TY TNHH ZHAN AN') && brokenCompanyLine('ZHAN AN', 'CÔNG TY TNHH ZHAN AN'), '회사 형태 낱말만 떼고 중간부터 보이면 깨짐')
  assert(!brokenCompanyLine('Mường Thanh Bắc Ninh', 'Highlands Coffee Mường Thanh Bắc Ninh'), '브랜드 뒤 지점명은 깨짐이 아님')
  // 화면이 틀린 값(회사 줄 중간부터)·틀린 제목을 실제로 잡는가
  const jb: ScreenJob = { id: 9, title: 'Highlands Coffee tuyển nhân viên', company: 'Highlands Coffee Mường Thanh Bắc Ninh', source_text: '' }
  const vv: ScreenView = { device: 'PC', title: 'Highlands Coffee tuyển nhân viên', company: 'Mường Thanh Bắc Ninh', mapLinks: [], pins: [], tel: [], zalo: [], benefits: [] }
  assert(screenAudit(jb, [vv]).filter((f) => f.key === 'company' || f.key === 'title').length === 0, '맞는 화면은 문제 없음')
  assert(screenAudit(jb, [{ ...vv, company: 'Highlands Coffee Mường Thanh Bắc Ninh' }]).some((f) => f.key === 'company' && f.sure), '제목에 이미 있는 회사명을 또 보여 주면 확정 오류')
  assert(screenAudit(jb, [{ ...vv, title: 'Tuyển nhân viên' }]).some((f) => f.key === 'title' && f.sure), '다른 제목은 확정 오류')
}

// 도우미
assert(amounts('8tr5').includes(8_500_000) && amounts('8,5 triệu').includes(8_500_000) && amounts('7.500.000đ').includes(7_500_000) && amounts('250k/ngày').includes(250_000), '금액 읽기')
assert(phoneDigits('+84 912 345 678') === '0912345678', '전화 +84')
assert(linkPoint('https://www.google.com/maps/search/?api=1&query=21.1,106.2')?.lat === 21.1 && linkPoint('https://www.google.com/maps/dir/?api=1&destination=ABC') === null, '링크 좌표')
// 수집기가 n번째 아이콘을 키로 읽으므로 상세 화면 아이콘 순서와 같아야 한다.
// 순서는 이제 lib/jobDetailDerive.benefitFlags 한 곳(웹·앱 상세 공용)이 정하므로 그 함수의 순서를 직접 본다(예전에는 JobDetail 소스 글자를 읽었음 — 같은 검사, 읽는 곳만 바뀜).
{
  const { benefitFlags } = await import('./jobDetailDerive.ts')
  const keys = benefitFlags({ id: 'sb-1', title: '', company: '', category: 'khac', salary: '', location: '', description: '', postedAt: '2026-11-01' } as never, null).map((f) => f.key)
  assert(JSON.stringify(keys) === JSON.stringify(BENEFIT_ORDER), `아이콘 순서 ${keys.join(',')} ≠ BENEFIT_ORDER`)
  // 웹 상세가 그 함수를 그대로 쓰고(자기 목록을 따로 두지 않음) 모든 칸에 아이콘이 붙는지
  const fsModule = 'node:fs'
  const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync: (path: URL, enc: string) => string }
  const src = readFileSync(new URL('../pages/JobDetail.tsx', import.meta.url), 'utf8')
  assert(/benefitFlags\(job, roleSummary\)/.test(src), 'JobDetail은 복리후생 칸을 lib/jobDetailDerive.benefitFlags로 만들어야 함')
  const view = src.slice(src.indexOf('const BENEFIT_VIEW = {'), src.indexOf('} as const', src.indexOf('const BENEFIT_VIEW = {')))
  for (const k of BENEFIT_ORDER) assert(new RegExp('\\b' + k + ':').test(view), `BENEFIT_VIEW에 ${k} 아이콘이 없음`)
}
// 보이는 전화번호(Lee 2026-12-08 화면 비노출, 2026-12-11 공개 뒤 화면 감사의 자동 내림 사유): 번호는 버튼 링크 안에만 — 화면 글자·말풍선에 보이면 확정 오류
{
  const { shownPhone, SHOWN_PHONE_RE } = await import('./screenAudit')
  const { PHONE_RE } = await import('./jobDetailSections')
  assert(SHOWN_PHONE_RE.source === PHONE_RE.source && SHOWN_PHONE_RE.flags === PHONE_RE.flags, '검사기의 전화번호 모양은 화면을 만드는 쪽(상세 칸에서 번호를 지우는 식)과 같아야 함')
  assert(shownPhone('Liên hệ: 0912 345 678 (Ms Hoa)') === '•••• ••• 678', '보이는 번호는 뒤 3자리만 남기고 가린다: ' + shownPhone('Liên hệ: 0912 345 678 (Ms Hoa)'))
  assert(shownPhone('Gọi +84 912.345.678') === '+•• •••.•••.678', '+84 모양: ' + shownPhone('Gọi +84 912.345.678'))
  assert(shownPhone('Lương 10.000.000 - 15.000.000đ/tháng, 0 đồng phí') === null, '급여 금액은 전화번호가 아님')
  assert(shownPhone('Mã tin 0012345678') === null, '0 다음이 0이면 전화번호가 아님')
  assert(shownPhone('Gọi ngay') === null && shownPhone('') === null, '번호 없음')
  const view: ScreenView = { device: 'PC', title: job.title!, company: null, mapLinks: [], pins: [], tel: ['0912345678'], zalo: [], benefits: [] }
  const hit = screenAudit(job, [{ ...view, phoneShown: shownPhone('LH 0912 345 678') }]).filter((f) => f.key === 'phone_visible')
  assert(hit.length === 1 && hit[0]!.sure && !/0912|345/.test(hit[0]!.detail), '화면에 번호가 보이면 확정 오류, 기록에는 가린 글자만: ' + JSON.stringify(hit))
  assert(!screenAudit(job, [{ ...view, phoneShown: null }]).some((f) => f.key === 'phone_visible'), '번호가 버튼 링크 안에만 있으면 오류 아님')
  assert(!screenAudit(job, [view]).some((f) => f.key === 'phone_visible'), '보이는 글자를 읽지 않은 대조(목록 등)는 판정하지 않음')
}
// 공개 뒤 화면 감사 내림(대표 2026-12-11, #1503 5-2): 공개 중 공고는 재검사 실패만으로 내리지 않는 규정(11-27) 그대로이고,
// 받는 곳이 공개한 공고(screen_after)의 지금 내용 감사가 전화번호 노출·상세 화면 안 뜸을 확정했을 때만 내린다.
{
  const { auditTakedown, SCREEN_TAKEDOWN } = await import('./screenAudit')
  const { inspectJob, publishDecision } = await import('./jobInspect')
  const base = { description: 'Công việc\nLắp ráp', pin: 'exact', category: 'x', occupation_code: '1', active: true }
  const fail = publishDecision(inspectJob({ ...base, id: 60, screen: { state: 'fail', detail: '[PC] 상세 화면에 전화번호가 보임: •••• ••• 678' } }), { active: true })
  const pass = publishDecision(inspectJob({ ...base, id: 61, screen: { state: 'ok' } }), { active: true })
  assert(JSON.stringify(fail) === JSON.stringify({ publishable: false, active: true }), '화면 오류가 있어도 공개 판정 자체는 공개 중 공고를 그대로 둔다(검사표 규칙은 그대로)')
  const audit = (key: string, sure = true, content_hash = 'h') => ({ content_hash, findings: [{ key, sure }] })
  const mine = { active: true, screen_after: true, content_hash: 'h' }
  for (const key of ['phone_visible', 'open']) assert(JSON.stringify(auditTakedown(fail, { ...mine, audit: audit(key) })) === JSON.stringify({ publishable: false, active: false }), `${key} 확정 → 내림`)
  assert(auditTakedown(fail, { ...mine, audit: audit('salary') }).active === true, '그 밖의 확정 화면 오류는 내리지 않는다(알리기만)')
  assert(auditTakedown(fail, { ...mine, audit: audit('phone_visible', false) }).active === true, '확정이 아닌 판정으로는 내리지 않는다')
  assert(auditTakedown(fail, { ...mine, audit: audit('phone_visible', true, 'old') }).active === true, '내용이 바뀌기 전의 감사 기록으로는 내리지 않는다')
  assert(auditTakedown(fail, { ...mine, screen_after: null, audit: audit('phone_visible') }).active === true, '예전 경로로 공개된 공고(표시 없음)는 내리지 않는다')
  assert(auditTakedown(fail, { ...mine, audit: null }).active === true, '감사 기록이 없으면 내리지 않는다')
  assert(auditTakedown(pass, { ...mine, audit: audit('phone_visible') }).active === true, '검사가 통과면 내리지 않는다(내림은 확정 오류가 있을 때만)')
  assert(auditTakedown({ publishable: false, active: false }, { ...mine, active: false, audit: audit('phone_visible') }).active === false, '비공개 공고는 그대로 비공개')
  assert(JSON.stringify([...SCREEN_TAKEDOWN].sort()) === JSON.stringify(['open', 'phone_visible']), '자동으로 내리는 경우는 두 가지뿐(대표 결정) — 늘리려면 대표 결정이 먼저')
}
console.log('screenAudit.test.ts: 통과')
