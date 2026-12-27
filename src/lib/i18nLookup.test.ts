// 웹 3개 국어 사전 찾기 시험(2026-12-15 번역 2단계 검증): 공고 번역 짝이 사전과 같은 길로 찾히는지, 화면이 나눠 그린 조각·끝 문장부호,
// 급여 금액(숫자+단위)만 단위를 바꾸는지, 섞인 글자를 만들지 않는지.
import { compileDict, lookupIn, localizeSalaryUnits, registerJobPairs } from './i18nLookup.ts'
import { KO } from '../data/i18n/ko.ts'
import { EN } from '../data/i18n/en.ts'
function assert(ok: boolean, name: string) { if (!ok) throw new Error(name) }
const ko = compileDict(KO, 'ko'), en = compileDict(EN, 'en')

// 1) 급여 금액: 숫자는 그대로, 단위만 — 실제 운영 카드 글자들
assert(lookupIn(ko, '8–10 TRIỆU / THÁNG') === '8–10백만/월' && lookupIn(en, '8–10 TRIỆU / THÁNG') === '8–10 million/month', '1a 대문자 단위')
assert(lookupIn(ko, '24.000 – 28.000đ/giờ') === '24.000 – 28.000동/시간' && lookupIn(en, '25.000đ/giờ') === '25.000 VND/hour', '1b 동·시간')
assert(lookupIn(ko, 'Lương cứng 8tr') === '기본급 8백만' && lookupIn(en, 'Từ 10.000.000đ/tháng') === 'From 10.000.000 VND/month', '1c 앞말')
assert(lookupIn(ko, '12 – 14 triệu VNĐ / tháng') === '12 – 14백만 동/월', '1d VNĐ')
assert(lookupIn(ko, 'Số 2 Vũ Kiệt') === null && lookupIn(ko, 'Chạy bàn: 30k-35k/ 1h + thưởng + tip') === null, '1e 주소·섞인 글자는 그대로')
assert(localizeSalaryUnits('vi', '8 triệu') === '8 triệu', '1f 베트남어는 그대로')
assert(localizeSalaryUnits('ko', 'Theo poster: 26K/giờ · 7-9 triệu/tháng').startsWith('포스터 기준: ') && localizeSalaryUnits('en', 'Theo poster: 8 triệu').startsWith('Per poster: '), '1g 포스터 급여 앞말도 번역')
// 2) 화면이 만든 문구(나이·직무별 요약)
assert(lookupIn(ko, '16–50 tuổi') === '16–50세' && lookupIn(en, 'Thu nhập') === 'Income', '2a 나이·이름표')
assert(lookupIn(ko, 'Khác nhau theo 2 vị trí — xem chi tiết') === '2개 직무별로 상이 — 상세 보기', '2b 직무별 다름')
assert(lookupIn(ko, 'Rửa bát: nghỉ 4 ngày/tháng;') === null, '2c 짝이 없으면 직무 이름이 남아 그대로(섞지 않음)')
// 3) 공고 번역 짝: 올리면 조각·끝 문장부호·{0} 자리까지 같은 길로, 내리면 다시 원문
const off = registerJobPairs('ko', { 'Rửa bát': '설거지', 'chạy bàn': '홀 서빙', 'rửa bát': '설거지', 'Làm ca đêm tại nhà máy': '공장 야간 근무' })
assert(lookupIn(ko, 'Làm ca đêm tại nhà máy') === '공장 야간 근무', '3a 통째')
assert(lookupIn(ko, 'Rửa bát: nghỉ 4 ngày/tháng;') === '설거지: 월 4일 휴무;', '3b 조각 + 수치 문구 + 끝 부호')
assert(lookupIn(ko, 'chạy bàn: chưa nêu') === '홀 서빙: 미기재', '3c 조각 + 사전')
assert(lookupIn(ko, 'Ăn ca: chỉ rửa bát,') === '교대 식사: 설거지만,', '3d {0} 자리 + 끝 부호')
assert(lookupIn(en, 'Làm ca đêm tại nhà máy') === null, '3e 다른 언어 짝은 쓰지 않음')
assert(lookupIn(ko, 'Làm ca đêm tại nhà máy +2') === '공장 야간 근무 +2', '3g 접힌 줄 수')
off()
// 4) 지도 핀 글자 '제목 · 회사 · 위치 표시'(mapR1): 목록 짝에 회사 이름(그대로 두는 짝)이 있어야 통째로 바뀐다
{
  const pin = 'MỲ CAY YAGAMI ĐANG TUYỂN NHÂN VIÊN · MỲ CAY YAGAMI · Vị trí làm việc đã xác minh'
  const o = registerJobPairs('ko', { 'MỲ CAY YAGAMI ĐANG TUYỂN NHÂN VIÊN': 'MỲ CAY YAGAMI 직원 채용 중' })
  assert(lookupIn(ko, pin) === null, '4a 회사 짝이 없으면 섞지 않음')
  const o2 = registerJobPairs('ko', { 'MỲ CAY YAGAMI': 'MỲ CAY YAGAMI' })
  assert(lookupIn(ko, pin) === 'MỲ CAY YAGAMI 직원 채용 중 · MỲ CAY YAGAMI · 확인된 근무지', '4b 회사 짝까지 있으면 통째')
  o(); o2()
}
assert(lookupIn(ko, 'Làm ca đêm tại nhà máy') === null, '3f 내리면 원문')
console.log('i18nLookup: 시험 통과')
