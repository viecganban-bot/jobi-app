// 공고 내용 번역 2단계(대표 2026-12-15) 시험 — 번역기와 화면이 같은 열쇠를 쓰는지, 번호·숫자가 바뀐 번역을 버리는지.
import { translatableTexts, cardTexts, translationLookup, acceptTranslation, rejectReason, numberTokens, trKey, withoutPhones } from './jobTranslation.ts'
function assert(ok: boolean, name: string) { if (!ok) throw new Error(name) }

const job = {
  title: 'CTY KDA tuyển nam, nữ làm linh kiện tai nghe tại KCN Yên Phong', company: 'KDA',
  description: '- Lương: 8.000.000 - 10.000.000đ/tháng\nLiên hệ: 0912 345 678 (chị Mai)\n\n- Làm 6 ngày/tuần\n2024',
  hours: '7h30 - 17h00', work_days: null,
}
const texts = translatableTexts(job)
// 1) 열쇠: 글머리 기호·빈 줄 없음, 숫자뿐인 줄 없음, 전화번호는 지운 글자
assert(texts.includes('Lương: 8.000.000 - 10.000.000đ/tháng'), '1a 글머리 뗀 열쇠')
assert(!texts.some((t) => /0912/.test(t)), '1b 번호를 번역에 보내지 않음')
assert(texts.includes('Liên hệ: (chị Mai)') || texts.some((t) => t.startsWith('Liên hệ')), '1c 번호 지운 줄은 남김')
assert(!texts.includes('2024'), '1d 숫자뿐인 줄 뺌')
assert(new Set(texts).size === texts.length, '1f 중복 없음')
// 2) 화면 찾기: 글머리·공백이 달라도, 번호가 남아 있어도 같은 번역
const pairs: Record<string, string> = { 'Lương: 8.000.000 - 10.000.000đ/tháng': '급여: 8.000.000 - 10.000.000동/월' }
const look = translationLookup(pairs)
assert(look('•  Lương: 8.000.000 - 10.000.000đ/tháng ') === '급여: 8.000.000 - 10.000.000동/월', '2a 글머리·공백')
assert(look('Không có') === null && translationLookup(null)('x') === null, '2b 없으면 null')
const phoneKey = trKey(withoutPhones('Liên hệ: 0912 345 678 (chị Mai)'))
assert(translationLookup({ [phoneKey]: '연락: (Mai 씨)' })('Liên hệ: 0912 345 678 (chị Mai)') === '연락: (Mai 씨)', '2c 번호가 남은 화면 줄도 번호 없는 번역')
// 3) 받을 번역: 숫자 묶음이 같아야 함, 전화번호 모양 금지, 빈 답·문자 아님 금지
assert(acceptTranslation('Lương 8.000.000đ', '급여 8.000.000동'), '3a 같은 숫자')
assert(!acceptTranslation('Lương 8.000.000đ', '급여 800만 동'), '3b 숫자 바뀜 거부')
assert(!acceptTranslation('Liên hệ chị Mai', '연락 0912345678'), '3c 번호 추가 거부')
assert(!acceptTranslation('Làm ca đêm', '') && !acceptTranslation('Làm ca đêm', null), '3d 빈 답 거부')
assert(acceptTranslation('Làm ca đêm', '야간 근무'), '3e 숫자 없는 줄')
assert(!acceptTranslation('Ca đêm', 'x'.repeat(200)), '3f 지나치게 긴 답 거부')
// 4) 제목: 카드 제목·상세 제목·원래 제목이 모두 열쇠에 있음
assert(texts.includes(trKey(job.title)), '4a 원래 제목')
// 5) 여러 직무 줄: 화면이 나눠 보여 주는 직무 제목·내용도 열쇠(실제 공고 #4982 모양)
const multi = translatableTexts({ title: 'Tuyển', company: 'X', description: 'NHÂN VIÊN NAM/NỮ CHẠY BÀN PART TIME — Yêu cầu: nhanh nhẹn, dễ hòa nhập' })
assert(multi.includes('NHÂN VIÊN NAM/NỮ CHẠY BÀN PART TIME') && multi.includes('Yêu cầu: nhanh nhẹn, dễ hòa nhập'), '5 직무 줄 나눔')
// 6) 요일·달은 숫자가 아니라 표지로 같은지 본다(2026-12-15 운영 검증: 맞는 번역이 숫자 비교에 버려짐) — 검사는 더 엄격해짐
assert(acceptTranslation('Thứ 2-Thứ 6: 10h-17h', '월요일-금요일: 10h-17h'), '6a 요일 한국어')
assert(acceptTranslation('Thứ 7-CN: 10h-20h', 'Sat–Sun: 10h–20h'), '6b 요일 영어 줄임')
assert(acceptTranslation('Thứ Hai đến Thứ Bảy', 'Monday to Saturday'), '6c 글자 요일')
assert(acceptTranslation('Quà hội nhập 6tr khi nhận việc trong tháng 12', 'Welcome gift of 6 million when starting in December'), '6d 달 이름')
assert(acceptTranslation('Quà hội nhập 6tr khi nhận việc trong tháng 12', '12월 입사 시 6백만 환영 선물'), '6e 달 한국어')
assert(rejectReason('Thứ 2-Thứ 6: 10h-17h', 'Tuesday–Friday: 10h–17h') === 'numbers', '6f 다른 요일 거부')
assert(rejectReason('Thứ 2-Thứ 6: 10h-17h', '월-금: 10시-17시') === 'numbers', '6g 한 글자 요일(달과 헷갈림)은 거부')
assert(rejectReason('Thử việc 2 tháng', '2월 수습') === 'numbers' && acceptTranslation('Thử việc 2 tháng', '2개월 수습'), '6h 기간을 달로 바꾸면 거부')
assert(rejectReason('Ca 8h–17h hoặc 14h–23h', 'Shift 8am–5pm or 2pm–11pm') === 'numbers', '6i 12시간제로 바꾸면 거부')
assert(acceptTranslation('thưởng tháng 13', '13번째 달 급여(연말 보너스)') && acceptTranslation('làm 26 ngày/tháng', '월 26일 근무'), '6j 13월·월 단위')
assert(JSON.stringify(numberTokens('T2 - T6', 'vi')) === JSON.stringify(numberTokens('Mon - Fri', 'out')), '6k T2 줄임')
assert(rejectReason('x', null) === 'empty' && rejectReason('Liên hệ', '0912345678') === 'phone' && rejectReason('Ca', 'x'.repeat(200)) === 'long', '6l 사유')
// 7) 근무조건 칸 값은 구분자 조각도 열쇠(화면이 ';'에서 나눠 그림) · 교대 코드(shift_type)는 번역하지 않음(사전 이름표)
const cond = translatableTexts({ title: 'T', company: 'C', work_days: 'Rửa bát: nghỉ 4 ngày/tháng; chạy bàn: chưa nêu', shift_type: 'rotating' } as never)
assert(cond.includes('Rửa bát: nghỉ 4 ngày/tháng; chạy bàn: chưa nêu') && cond.includes('nghỉ 4 ngày/tháng') && cond.includes('chạy bàn'), '7a 조각 열쇠')
assert(!cond.includes('rotating'), '7b 교대 코드 제외')
assert(!texts.includes('8.000.000 - 10.000.000đ/tháng'), '7c 상세요강 줄은 조각으로 나누지 않음(통째로 그림)')
// 8) 여러 직무 공고: 화면이 원문에서 만들어 보여 주는 요약(근무일·식사)·직무 이름도 열쇠(실제 공고 #4982 모양)
const roles = translatableTexts({ title: 'T', company: 'C', description: 'CÔ RỬA BÁT FULL TIME — Tháng nghỉ 4 ngày\nCÔ RỬA BÁT FULL TIME — Bao ăn 2 bữa\nNHÂN VIÊN NAM/NỮ CHẠY BÀN PART TIME — Mức lương: 30k-35k/ 1h + thưởng + tip' })
assert(roles.some((t) => /nghỉ 4 ngày\/tháng/.test(t)), '8a 직무별 근무일 요약')
assert(roles.includes('rửa bát') || roles.includes('chạy bàn'), '8b 짧은 직무 이름')
// 9) 목록 글자(card): 카드 제목·원래 제목·급여 칸 글자·직무별 급여 줄 — 모두 번역할 글자 안에 있음(목록이 한 번에 읽는 짝)
const listJob = { title: 'Tuyển nhân viên phục vụ', company: 'Quán A', salary: 'từ 8 đến 12 triệu một tháng, thưởng lễ', description: '' }
const card = cardTexts(listJob)
assert(card.includes('từ 8 đến 12 triệu một tháng, thưởng lễ') && card.includes('thưởng lễ') && card.includes(trKey(listJob.title)) && card.includes('Quán A'), '9a 카드 글자(회사 이름 포함 — 지도 핀 글자)')
assert(card.every((t) => translatableTexts(listJob).includes(t)), '9b 카드 글자는 번역 대상 안')
// 10. 원문과 번역은 각자 자기 말의 표기만 읽는다(2026-12-15 운영 실행 49667291596에서 맞는 번역 60줄이 버려진 원문 그대로).
assert(acceptTranslation('💰 Thu nhập: 10–19 triệu/tháng', '💰 수입: 10–19백만/월') && acceptTranslation('💰 Thu nhập: 10–19 triệu/tháng', '💰 Income: 10–19 million/month'), '10a Thu nhập은 목요일이 아님')
assert(acceptTranslation('Thu ngân', '계산원') && acceptTranslation('Thu ngân', 'Cashier'), '10b Thu ngân')
assert(acceptTranslation('CN Bắc Ninh: Số 37 Đường Lý Thái Tổ, P. Võ Cường, TP. Bắc Ninh', 'Bac Ninh branch: No. 37 Ly Thai To Street, Vo Cuong Ward, Bac Ninh City'), '10c CN 지점은 일요일이 아님')
assert(acceptTranslation('Thâm niên: 250.000đ - 500.000đ (từ tháng thứ 3)', 'Seniority: 250,000 VND - 500,000 VND (from the 3rd month)'), '10d tháng thứ 3은 화요일이 아님')
assert(acceptTranslation('Thứ 7-CN: 10h-20h', '토요일-일요일: 10h-20h') && acceptTranslation('Thứ 2 - Chủ nhật', 'Monday - Sunday'), '10e 일요일은 숫자 없음')
assert(rejectReason('Thu nhập 8 triệu', 'Income 8 million, Thursday') === 'numbers', '10f 번역에 없던 요일이 생기면 거부')
assert(rejectReason('Ca 8h–17h', 'Shift 8h–17h, Mon') === 'numbers', '10g 번역 쪽 요일은 그대로 셈')
// 11. 내부 출처 표식([source:…])은 화면처럼 지운 글자로 열쇠를 만든다(표식이 붙은 열쇠는 화면이 찾지 못함).
{
  const keys = translatableTexts({ title: 'Tuyển phục vụ', company: 'Quán A', description: '[source:facebook] Công việc\nPhục vụ bàn tại quán' })
  assert(keys.includes('Công việc') && keys.every((k) => !k.includes('[source:')), '11 출처 표식 뺀 열쇠')
}
// 12. 요일 검사 약화 방지(대표 12-15 "일요일 누락·추가, 요일과 일반 숫자 혼동"): 일요일도 표지로 세고, 요일은 일반 숫자와 다른 표지.
assert(rejectReason('Làm Thứ 2 - CN', 'Work Monday - Saturday') === 'numbers' && rejectReason('Thứ 7, CN nghỉ', 'Saturday off') === 'numbers', '12a 일요일 빠짐·바뀜 거부')
assert(rejectReason('Làm Thứ 7', 'Work Saturday and Sunday') === 'numbers' && rejectReason('Nghỉ Thứ 7', '토요일·일요일 휴무') === 'numbers', '12b 일요일 추가 거부')
assert(acceptTranslation('Thứ 7, CN nghỉ', 'Saturday, Sunday off') && acceptTranslation('T2-CN: 8h-17h', '월요일-일요일: 8h-17h') && acceptTranslation('Làm cả Chủ nhật', 'Also work Sunday'), '12c 일요일 맞으면 통과')
assert(rejectReason('Thứ 2 - Thứ 6', '2 - 6') === 'numbers' && rejectReason('Làm 2 ca', 'Work Monday shift') === 'numbers', '12d 요일↔일반 숫자 혼동 거부')
assert(acceptTranslation('Ca thứ 2: 14h-22h', 'Second shift (2): 14h-22h') && acceptTranslation('Từ tháng thứ 3', 'From the 3rd month'), '12e 서수 thứ는 숫자')
assert(rejectReason('CN Bắc Ninh: Số 37', 'Sunday Bac Ninh: No. 37') === 'numbers', '12f 지점 CN을 일요일로 옮기면 거부')
assert(acceptTranslation('Tuyển quản lý tại Thuận Thành', 'Manager recruitment in Thuận Thành') && acceptTranslation('Huyện Thuận Thành, Bắc Ninh', 'Huyện Thuận Thành, Bắc Ninh'), '12g 번역에 남긴 베트남어 이름(Thuận)은 요일 아님')
console.log('jobTranslation: 시험 통과')
