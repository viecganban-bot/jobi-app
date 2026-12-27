// 급여 읽는 곳 하나(salaryReader.ts) — 옛 수집기(Python extract_salary) 시험 사례를 옮김 + 실제 공고(2026-11-01).
import { readSalary, posterSalaryEvidence } from './salaryReader.ts'
import { REAL_JOBS } from './realJobs.fixtures.ts'
function eq(got: unknown, want: unknown, name: string) { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${name}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`) }
const s = (src: string, ocr?: string) => readSalary(src, ocr)

// ① 이름표 줄은 원문 그대로(#5231 실제 원문 — 다시 수집이 급여를 빈 값으로 덮은 사고)
const T5231 = 'TUYỂN NHÂN VIÊN PHỤC VỤ – TRUNG NGUYÊN LEGEND BẮC NINH\n Vị trí tuyển dụng: Nhân viên phục vụ (Part-time/Full-time)\n Mức lương: 23.000 – 25.000 VNĐ/giờ (xét tăng theo năng lực)\nĐộ tuổi: từ đủ 18 tuổi trở lên'
eq(s(T5231)?.salary, '23.000 – 25.000 VNĐ/giờ (xét tăng theo năng lực)', '#5231 labeled hourly')
eq(s(T5231)?.period, 'hour', '#5231 period')
eq(s('TUYỂN DỤNG QUẢN LÝ DỰ ÁN - KCN VSIP BẮC NINH\n LƯƠNG: upto 30 TRIỆU/THÁNG\n YÊU CẦU')?.salary, 'upto 30 TRIỆU/THÁNG', '#4682 labeled upto kept')
eq(s('Quán nhậu cần tuyển\n1/phụ bếp có kinh nghiệm\nLương : 8 triệu đến 12 triệu tuỳ năng lực')?.salary, '8 triệu đến 12 triệu tuỳ năng lực', 'labeled with spaced colon')
// ② 이름표 없는 금액(옛 수집기 규칙)
eq(s('Tuyển phục vụ quán cafe\n8.5 – 10tr/tháng, làm ca sáng')?.salary, '8.5 – 10tr/tháng', 'unlabeled range month suffix')
eq(s('Tuyển phục vụ quán cafe\n8.5 – 10tr/tháng, làm ca sáng')?.period, 'month', 'unlabeled period')
eq(s('Cần tuyển 2 bạn phục vụ, lương 7 triệu/tháng, ưu tiên nữ')?.salary, '7 triệu/tháng', 'inline lương amount')
eq(s('Thưởng 2 triệu khi đủ công\nLương cứng 7 triệu')?.salary, '7 triệu', 'salary line before bonus line')
eq(s('Nhận 8 trên 10 bạn đi làm ngay, liên hệ 0912345678'), null, '"tr" inside a word is not money')
// ③ 포스터 금액(이름표·금액이 원문에 없을 때) ④ 원문 "cạnh tranh"(#5157 Highlands)
const H5157 = '🎉 HIGHLANDS COFFEE TÌM ĐỒNG ĐỘI 🎉\n💎 Quyền lợi:\n• Thu nhập cạnh tranh, có hỗ trợ ăn ca khi làm ca 8 tiếng, ca gãy\n👉 Ibox hoặc liên hệ Mr Tuấn Minh: 0365102703'
eq(s(H5157, 'LƯƠNG 26K/giờ PARTTIME\nFULLTIME 7-9 triệu/tháng')?.salary, 'Theo poster: 26K/giờ · 7-9 triệu/tháng', '#5157 poster wages')
eq(s(H5157)?.salary, 'Thu nhập cạnh tranh', '#5157 vague wording kept verbatim, nothing invented')
eq(s('Lương: thỏa thuận\nLiên hệ 0912345678')?.salary, 'thỏa thuận', 'negotiable wording verbatim')
eq(posterSalaryEvidence('Số 395 Ngô Gia Tự, 0365102703'), [], 'never infer wage from address or phone')
eq(s(''), null, 'empty')
// 0) 직무마다 급여가 다르면 위쪽 칸은 "Theo vị trí — xem chi tiết"(#5247 Wallace 실제 원문, #4982 Bomunttl)
const W5247 = 'WALLACE BẮC NINH TUYỂN DỤNG NHÂN VIÊN ƯU TÚ \n 1. FULL-TIME CA TỐI: 02 NHÂN VIÊN\n* \n Thời gian: 15:00 – 23:30\n* \n Mức lương: 34K – 36K – 38K/giờ\n 2. PART-TIME CA TỐI: 08 NHÂN VIÊN\n* \n Thời gian: 16:00 / 17:00 / 18:00 – 23:30\n* \n Mức lương: 25K – 27K/giờ\n YÊU CẦU'
eq(s(W5247)?.salary, 'Theo vị trí — xem chi tiết', '#5247 two roles two salaries')
eq(s(W5247)?.period, null, '#5247 no single period')
eq(s('CÔ RỬA BÁT FULL TIME\nLương thỏa thuận + thưởng\nNHÂN VIÊN CHẠY BÀN PART TIME\nMức lương: 30k-35k/ 1h')?.salary, 'Theo vị trí — xem chi tiết', '#4982 Bomunttl roles')
eq(s('Lương thử việc: 6 triệu\nLương chính thức: 7 triệu')?.salary, '6 triệu', 'probation/official is one role, not multi-role')
eq(s('Lương cơ bản: 5 triệu\nThu nhập: 8 - 10 triệu')?.salary === 'Theo vị trí — xem chi tiết', false, 'basic + total income is one role')
eq(s('Lương tối thiểu: 9 triệu\nLương tối đa: 17 triệu\nHình thức trả lương: Theo tháng')?.salary, '9 - 17 triệu/tháng', '#4879 site min/max is one role')
eq(s('Mức lương: 7 triệu\nLương: 7 triệu')?.salary, '7 triệu', 'same value twice is one salary')
// 실제 공개 공고: 한 직무 공고가 복수직무로 바뀌지 않음, 복수직무는 그대로
eq(s(REAL_JOBS['4878'].source_text)?.salary, REAL_JOBS['4878'].salary, '#4878 real')
eq(s(REAL_JOBS['4879'].source_text)?.salary, REAL_JOBS['4879'].salary, '#4879 real')
eq(s(REAL_JOBS['4982'].source_text)?.salary, REAL_JOBS['4982'].salary, '#4982 real multi-role')
// ②-2 동 전체 금액·k 금액(2026-11-07 #5633 실제 원문)
const T5633 = 'CTY  BÁNH KẸO HỮU NGHỊ – TUYỂN LIÊN TỤC NAM/NỮ \n Địa điểm: KCN Yên Phong Mở Rộng – Bắc Ninh\n Đối tượng: Nam/Nữ từ 16–60 tuổi\n Công việc: Làm ngồi, đóng gói bánh kẹo – công việc đơn giản, dễ làm.\n LƯƠNG THEO CA\n Ca ngày: 320.000đ/12 tiếng\n Ca đêm: 370.000đ/12 tiếng\n Thanh toán lương hàng tuần – nhận lương thứ 6'
eq(s(T5633)?.salary, 'Ca ngày: 320.000đ/12 tiếng · Ca đêm: 370.000đ/12 tiếng', '#5633 full-dong shift wages kept apart')
eq(s(T5633)?.period, 'day', '#5633 12-hour shift is a day wage')
eq(s('Tuyển nam nữ làm KCN Yên Phong\n310k/11h ca ngày')?.salary, '310k/11h', 'k shift wage')
eq(s('Tuyển nam nữ làm KCN Yên Phong\n310k/11h ca ngày')?.period, 'day', 'k shift period')
eq(s('Tuyển phụ bếp\nPart-time: 25.000 – 31.000đ/giờ')?.period, 'hour', 'full-dong hourly range')
eq(s('Tuyển phục vụ\nHỗ trợ 500k/tháng tiền xăng\nLương thỏa thuận')?.salary, 'thỏa thuận', 'allowance line is not salary')
eq(s('Tuyển lao động\nPhí hồ sơ 300.000đ/người'), null, 'fee is not salary')
// 급여 단어 줄의 phụ cấp·tăng ca 안내는 급여 줄(2026-11-10 #5876 ZHAN AN 실제 원문, 전화번호 없는 줄만)
// 2026-11-11 Con Cưng(Facebook): 급여 단어 줄의 화폐 글자 붙은 동 금액은 지급 단위 없어도 급여, 급여 단어 없는 줄은 그대로 아님
const TCONCUNG = 'THU NHẬP TỪ 8.300.000 - 12.000.000 VNĐ (Thu nhập tăng theo doanh số bán hàng)\n CON CƯNG BẮC NINH ĐANG TÌM ĐỒNG ĐỘI MỚI'
eq(s(TCONCUNG)?.salary, '8.300.000 - 12.000.000 VNĐ', 'Con Cưng salary word + VNĐ without period')
eq(s('Tuyển nhân viên\nThưởng 500.000đ cho nhân viên mới'), null, 'bonus amount without salary word is not salary')
eq(s('Tuyển nhân viên\nĐặt cọc đồng phục 200.000đ'), null, 'deposit is not salary')
const T5876 = ' 1. CHẾ ĐỘ LƯƠNG & THƯỞNG\n LƯƠNG & PHỤ CẤP 7.300.000Đ/THÁNG – CHƯA TÍNH TĂNG CA!\n Lương và phụ cấp khi làm đủ công chuẩn: 7.300.000đ/tháng.\n THƯỞNG GẮN BÓ ĐẾN 1.000.000Đ\n Thưởng gắn bó dành cho nhân viên mới:\nLàm đủ 30 ngày: Thưởng 500.000đ.\nLàm đủ 90 ngày: Thưởng thêm 1.000.000đ.\nTổng thưởng gắn bó: 1.500.000đ (thưởng một lần theo từng mốc).'
eq(s(T5876)?.salary, '7.300.000Đ/THÁNG', '#5876 lương & phụ cấp line is salary')
eq(s(T5876)?.period, 'month', '#5876 monthly')
eq(s('Tuyển công nhân\nLương tăng ca: 30.000đ/giờ'), null, 'overtime rate line is still not salary')
eq(s('Tuyển công nhân\nTăng ca: lương 30.000đ/giờ'), null, 'overtime line starting with tăng ca is not salary')
eq(s('Tuyển công nhân\nPhụ cấp xăng xe 500.000đ/tháng'), null, 'allowance without salary word is not salary')
eq(s('Tuyển công nhân\nPhụ cấp ngoài lương 500.000đ/tháng\n310k/11h ca ngày')?.salary, '310k/11h', 'Codex #641: allowance outside salary is not salary')
eq(s('Tuyển công nhân\nTiền lương làm thêm tăng ca 30.000đ/giờ'), null, 'Codex #641: overtime pay is not salary')
console.log('salaryReader: all assertions passed')

// 2026-11-24 R #872(운영 공고 6337 원문 그대로): "7tr5"(= 7,5 triệu) 소수 표기를 금액 중간("5~ 12tr")부터 읽지 않는다.
eq(s('MỲ CAY YAGAMI ĐANG TUYỂN NHÂN VIÊN \n VỊ TRÍ: \n 3 Nam & Nữ Phục Vụ : 7tr5~ 12tr \n 2 Nữ oder : 8tr~11tr + tip\n 1 Nam Làm Bếp : 8tr5 ~ 14tr\n 2 Cô Tạp Vụ : 7 - 8tr')?.salary, 'Theo vị trí — xem chi tiết', '#6337: 원문 전체는 직무 4개 — 여러 직무(소수 표기 자체는 아래 직무 하나 사례)')
eq(s('Lương 8tr5 ~ 14tr')?.salary, '8tr5 ~ 14tr', 'tr 소수 표기 범위')
eq(s('Lương 8tr~11tr')?.salary, '8tr~11tr', '양쪽 단위 범위')
eq(s('Lương 7 - 8tr')?.salary, '7 - 8tr', '왼쪽 단위 없는 범위(기존)')
eq(s('Lương từ 9tr5')?.salary, 'từ 9tr5', 'từ + tr 소수 표기')
console.log('salaryReader: tr 소수 표기(7tr5·8tr5) 통과')
// 2026-11-24 R #872(#6337): 직무 제목 없이 인원 + 직무 : 금액 줄이 직무 2개 이상이면 상단은 여러 직무(Theo vị trí), 직무 하나·교대 낱말은 아님.
eq(s('Tuyển gấp\n3 Nam & Nữ Phục Vụ : 7tr5~ 12tr')?.salary, '7tr5~ 12tr', '#6337 직무 하나: tr 뒤 소수 표기를 금액 처음부터 읽음')
eq(s('Tuyển công nhân\n1 ca : 300k\n2 ca : 600k')?.salary === 'Theo vị trí — xem chi tiết', false, '교대 낱말은 직무가 아님')
// 2026-12-09 #7520 Yuzhan(Chợ Tốt): 단위가 다른 "380 nghìn - 18 triệu/tháng"는 한 급여 범위가 아니다(예전엔 뒤쪽 "18 triệu/tháng"만 잘려 월급이 됨). 교대 일급은 일급, "Lương trả theo tuần"은 지급 주기.
const T7520 = 'Công việc\n- Sản xuất, gia công bao bì\nChế độ lương & ca làm việc:\n- Ca ngày: 380.000đ / 11 giờ\n- Ca đêm: 410.000đ / 11 giờ\n- Lương trả theo tuần\nThu nhập\n380 nghìn - 18 triệu/tháng\nLiên hệ: 0971.869.534'
eq(s(T7520)?.salary, 'Ca ngày: 380.000đ / 11 giờ · Ca đêm: 410.000đ / 11 giờ', '#7520 day and night shift wages kept apart')
eq(s(T7520)?.period, 'day', '#7520 11-hour shift is daily; weekly pay is not the unit')
eq(s('Thu nhập: 380 nghìn - 18 triệu/tháng')?.salary ?? null, null, '#7520 mixed units are not one range')
eq(s('Thu nhập\n380 nghìn - 18 triệu/tháng\nLương 9 triệu/tháng')?.salary, '9 triệu/tháng', 'mixed-unit line skipped, real salary read')
eq(s('Ca ngày: 380.000đ / 11 giờ')?.salary, '380.000đ / 11 giờ', 'single shift wage unchanged')
console.log('salaryReader: #7520 혼합 단위·교대 일급 통과')
