// 공고 검사표 시험 — 실제 원문(jobDescriptionBuild.fixtures.ts). 새 문제를 찾으면 사례를 더한다.
import { DESCRIPTION_BUILD_JOBS as jobs } from './jobDescriptionBuild.fixtures.ts'
import { buildDescriptionFromSources } from './jobDescriptionBuild.ts'
import { inspectJob, inspectReport, publishDecision, INSPECT_KEYS, SCREEN_WAIT } from './jobInspect.ts'
function assert(ok: boolean, name: string) { if (!ok) throw new Error(name) }
const run = (id: string, extra: Record<string, unknown>) => {
  const j = jobs[id]
  const ctx = { title: j.title, company: j.company, phones: j.phones, addresses: j.addresses, salary: j.salary, values: j.values, valueGroups: j.valueGroups }
  const description = buildDescriptionFromSources([{ name: 'source_text', text: j.source_text }], ctx).description
  return inspectJob({ id: Number(id), ...ctx, description, source_text: j.source_text, ...extra })
}
const bad = (r: ReturnType<typeof inspectJob>) => r.items.filter((i) => !i.ok).map((i) => i.key).sort()

// #4878 TEFAL(운영 2026-10-25): 정확한 핀·직업코드·공개 → 전부 통과
const t = run('4878', { pin: 'exact', category: 'quan_ly_ban_hang', occupation_code: '52230', active: true, admin_hidden: false })
assert(t.ok, '#4878 전부 통과: ' + JSON.stringify(bad(t)))
// #4879 ADTEK(운영 2026-10-25): 근무지 못 찾음·급여 칸 비어 있음·기숙사/식사 표시 꺼짐·비공개
const a = run('4879', { pin: null, unlocated_reason: 'our_miss', category: 'san_xuat_xay_dung', occupation_code: '93', active: false, admin_hidden: false })
assert(JSON.stringify(bad(a)) === JSON.stringify(['benefits', 'card', 'pin', 'public', 'salary']), '#4879 문제 5개(급여 빈칸 → 메인 카드에도 안 보임): ' + JSON.stringify(bad(a)))
assert(/Ký túc xá/.test(a.items.find((i) => i.key === 'benefits')!.detail!) && /Ăn ca/.test(a.items.find((i) => i.key === 'benefits')!.detail!), '#4879 기숙사·식사 놓침 찾음')
// 옛 AI 글(중복·사이트 글자)도 잡는다
const old = inspectJob({ id: 1, description: 'Quy trình tuyển dụng\nỨng tuyển: Liên hệ qua Zalo (Phương Dung), nhắn “TEFAL + KHU VỰC”.\nỨng tuyển: Liên hệ qua Zalo (Phương Dung) gửi tin nhắn với nội dung: TEFAL + KHU VỰC.\nThông tin khác\n033 715 ****\nHiện số', pin: 'exact', category: 'x', occupation_code: '1', active: true })
assert(bad(old).includes('junk'), '사이트 글자 찾음')
// "không có ký túc xá"는 놓침이 아님
assert(inspectJob({ id: 2, description: 'Quyền lợi\n- Không có ký túc xá', pin: 'area', category: 'x', occupation_code: '1', active: true }).items.find((i) => i.key === 'benefits')!.ok, '부정은 무시')
assert(inspectReport({ id: 4879, title: 'x' }, a).startsWith('❌ 공고 #4879 문제 5개'), '보고 첫 줄')
console.log('jobInspect.test.ts: #4878 통과·#4879 문제 4개·옛 글 사이트 글자·부정 문장 검사 통과')

// Bomunttl: preserve impossible original hours and fail administrator review, never fix silently.
const hoursReview = inspectJob({ id: 10, source_text: 'CÔ RỬA BÁT FULL TIME\n(tg: 10h - 10h)', description: 'Thời gian làm việc\nCÔ RỬA BÁT FULL TIME — (tg: 10h - 10h)', pin: 'area', category: 'am_thuc_do_uong', occupation_code: '5131', active: true })
assert(hoursReview.items.some(i => i.key === 'hours_review' && !i.ok), 'equal start/end hours require administrator review')
assert(!inspectJob({ id: 11, source_text: '(tg: 17h - 22h)' }).items.some(i => i.key === 'hours_review' && !i.ok), 'ordinary evening shift needs no invalid-time flag')

// 2026-11-01: 검사 결과로 공개 여부 판정 — 'public' 항목은 판정에서 뺀다(공개돼야 통과하는 순환 방지).
{
  const pass = { ok: false, items: [{ key: 'pin', label: '', ok: true }, { key: 'public', label: '', ok: false }] }
  const fail = { ok: false, items: [{ key: 'pin', label: '', ok: false }, { key: 'public', label: '', ok: true }] }
  const d = (r: typeof pass, j: Parameters<typeof publishDecision>[1]) => publishDecision(r, j, '2026-11-01')
  assert(d(fail, { active: true }).active === true && d(fail, { active: true }).publishable === false, '검사 실패여도 공개 중인 공고는 내리지 않고 검사표 기록만 실패(#728 방향 4)')
  assert(d(fail, { active: false, hold: true }).active === false && d(fail, { active: false, hold: true }).publishable === false, '검사 실패 + 비공개 보류는 계속 비공개')
  assert(d(pass, { active: true }).active === true, '통과 + 공개 중 → 유지')
  assert(d(pass, { active: false, hold: true, admin_hidden: false }).active === true, '통과 + 검사 대기로 막힘 → 되살림')
  assert(d(pass, { active: false, hold: false }).active === false, '통과여도 다른 이유로 비공개였던 공고는 되살리지 않음')
  assert(d(pass, { active: false, hold: true, admin_hidden: true }).active === false, '관리자 숨김은 되살리지 않음')
  assert(d(pass, { active: false, hold: true, application_deadline: '2026-10-31' }).active === false, '마감 지난 공고는 되살리지 않음')
  assert(d(pass, { active: false, hold: true, application_deadline: '2026-11-01' }).active === true, '마감 당일은 되살림')
  console.log('jobInspect.test.ts: publishDecision 7개 경우 통과')
}

// 2026-11-01 #5157 Highlands(운영 DB 2026-10-31 11:23 상세요강): 기존 11개 항목은 전부 통과였지만 실제로는
// 직무 2개 누락·같은 교대 반복·지원 방법 줄 누락. 새 항목 12~14가 잡아야 한다.
{
  const h = {"title": "Highlands Coffee tuyển nhân viên bán hàng, pha chế và phục vụ", "company": "Highlands Coffee Mường Thanh Bắc Ninh", "salary": "26K/giờ (parttime); 7–9 triệu/tháng (fulltime, tùy năng lực và vị trí)", "description": "Công việc\nPHA CHẾ (PARTTIME)\nPha chế thức uống\nChăm sóc khách hàng\nYêu cầu\n• Tốt nghiệp THPT\n• Yêu thích công việc ngành dịch vụ (F&B), mong muốn gắn bó lâu dài\n• Có thể làm việc tối thiểu 4 ca/tuần\n• Giao tiếp tốt, nhanh nhẹn, hoà đồng và chủ động trong công việc\nThời gian làm việc\n• Ca A: 06h30 – 14h30\n• Ca B: 14h – 22h\nTHỜI GIAN LÀM VIỆC (FULLTIME)\nLàm việc theo 2 ca\n✓ CA 1: 6h30 - 14h30\n✓ CA 2: 14h00 - 22h00\nCA LÀM VIỆC (PARTTIME)\n✓ CA 1: 7h00 - 11h00\n✓ CA 2: 18h00 - 22h00\nThu nhập\n• Thu nhập cạnh tranh, có hỗ trợ ăn ca khi làm ca 8 tiếng, ca gãy\nLƯƠNG: 26K/GIỜ\nTHU NHẬP HẤP DẪN\n(Thu nhập theo năng lực và vị trí)\nQuyền lợi\n• Làm việc trong môi trường trẻ trung, chuyên nghiệp, nhân lương  ngày lễ, tết theo quy định nhà nước\n• Đào tạo miễn phí trước khi nhận việc\n• Được tham gia đầy đủ các chế độ bảo hiểm theo quy định\n• Cơ hội thăng tiến rõ ràng sau 6 tháng – 1 năm làm việc\n✓ Môi trường làm việc năng động, chuyên nghiệp\n✓ Xoay ca linh hoạt, ưu tiên sinh viên\n✓ Được đào tạo bài bản, rõ ràng\n✓ Thưởng lễ, Tết và nhiều chế độ khác theo quy định công ty\nCơ hội phát triển & thu nhập hấp dẫn đang chờ bạn!\nQuy trình tuyển dụng\nNộp trực tiếp CV tại cửa hàng: Highlands Coffee Mường Thanh Bắc Ninh- Số 395 Ngô Gia Tự, Phường Kinh Bắc, Tỉnh Bắc Ninh\nỨNG TUYỂN NGAY – GIA NHẬP HIGHLANDS COFFEE!\nThông tin khác\nHIGHLANDS COFFEE TÌM ĐỒNG ĐỘI\nKhu vực làm việc: Highlands Coffee Mường Thanh Bắc Ninh\nĐịa điểm:  Số 395 Ngô Gia Tự, Phường Kinh Bắc, Tỉnh Bắc Ninh\n• Nhân viên Bán hàng (Sales)  Fulltime- partime\n• Nhân viên Pha chế (Barista) Fulltime- partime\n• Nhân viên Phục vụ (Server)  Fulltime- partime\nHIGHLANDS COFFEE\nTUYỂN DỤNG\nNHÂN SỰ FULLTIME & PARTTIME\nMƯỜNG THANH BẮC NINH\nSố 395 đường Ngô Gia Tự,\nPhường Kinh Bắc,\nTỉnh Bắc Ninh", "source_text": "HIGHLANDS COFFEE TÌM ĐỒNG ĐỘI \n Khu vực làm việc: Highlands Coffee Mường Thanh Bắc Ninh\n Địa điểm:  Số 395 Ngô Gia Tự, Phường Kinh Bắc, Tỉnh Bắc Ninh\n Vị trí tuyển dụng:\n• Nhân viên Bán hàng (Sales)  Fulltime- partime\n• Nhân viên Pha chế (Barista) Fulltime- partime\n• Nhân viên Phục vụ (Server)  Fulltime- partime\n Thời gian làm việc:\n• Ca A: 06h30 – 14h30\n• Ca B: 14h – 22h\n Yêu cầu:\n• Tốt nghiệp THPT\n• Yêu thích công việc ngành dịch vụ (F&B), mong muốn gắn bó lâu dài\n• Có thể làm việc tối thiểu 4 ca/tuần\n• Giao tiếp tốt, nhanh nhẹn, hoà đồng và chủ động trong công việc\n Quyền lợi:\n• Thu nhập cạnh tranh, có hỗ trợ ăn ca khi làm ca 8 tiếng, ca gãy\n• Làm việc trong môi trường trẻ trung, chuyên nghiệp, nhân lương  ngày lễ, tết theo quy định nhà nước\n• Đào tạo miễn phí trước khi nhận việc\n• Được tham gia đầy đủ các chế độ bảo hiểm theo quy định\n• Cơ hội thăng tiến rõ ràng sau 6 tháng – 1 năm làm việc\n Cách nộp hồ sơ:\n Ibox hoặc liên hệ Mr Tuấn Minh: 0365102703\n Nộp trực tiếp CV tại cửa hàng: Highlands Coffee Mường Thanh Bắc Ninh- Số 395 Ngô Gia Tự, Phường Kinh Bắc, Tỉnh Bắc Ninh", "contact_name": "Tuấn Minh", "employer_phone": "0365102703"}
  const r = inspectJob({ id: 5157, ...h, phones: [h.employer_phone], addresses: ['Số 395 Ngô Gia Tự, Phường Kinh Bắc, Tỉnh Bắc Ninh'],
    pin: 'exact', category: 'am_thuc_do_uong', occupation_code: '5132', active: true, admin_hidden: false, image_count: 1, ocr_status: 'ok', meal_provided: true })
  const f = bad(r)
  // 직무 3개는 이제 모집조건 'Vị trí tuyển dụng' 행으로 보인다(sourceRecruitmentRoles가 소제목 없이도 찾음).
  assert(JSON.stringify(f) === JSON.stringify(['hours_twice', 'source_lost']), '#5157 새 항목 2개 실패: ' + JSON.stringify(f))
  // 직무가 업무 칸에도, 직무 행에도 없으면 실패
  const noRoles = inspectJob({ id: 1, source_text: 'Vị trí tuyển dụng:\n• Thợ hàn\n• Lái xe nâng\nYêu cầu:\n• Nam', description: 'Công việc\nThợ hàn\nYêu cầu\n• Nam', pin: 'exact', category: 'x', occupation_code: '1', active: true })
  assert(bad(noRoles).includes('roles') && /Lái xe nâng/.test(noRoles.items.find((i) => i.key === 'roles')!.detail!) && !/Thợ hàn/.test(noRoles.items.find((i) => i.key === 'roles')!.detail!), '직무 누락 찾음')
  assert(/Ibox/.test(r.items.find((i) => i.key === 'source_lost')!.detail!), '#5157 지원 방법 줄 누락 찾음')
  console.log('jobInspect.test.ts: #5157 직무 누락·교대 반복·원문 줄 누락 검사 통과')
}

// 2026-11-01 규정 = 검사: 검사표가 만드는 항목 키는 모두 INSPECT_KEYS에 있다(규정 표 연결 확인의 기준)
{
  const r = inspectJob({ id: 9, source_text: 'CÔ RỬA BÁT FULL TIME\n(tg: 10h - 10h)', description: 'Công việc\nGia nhập đội ngũ năng động', image_count: 1, active: true })
  assert(r.items.every((i) => (INSPECT_KEYS as readonly string[]).includes(i.key)), '모든 항목 키 등록: ' + r.items.map((i) => i.key).join(','))
  // 화면 칸 나누기(lineBucket)가 권유 문구를 07로 옮기므로 통과해야 한다. 그 규칙이 깨지면 이 항목이 실패한다.
  assert(r.items.find((i) => i.key === 'promo_in_07')?.ok === true, 'R13 권유 문구는 07로 옮겨져 통과')
  console.log('jobInspect.test.ts: 항목 키 등록·R13 검사 통과')
}

// 대표 2026-12-17 ⑤ 설계 4(2026-11-01 R11 '공개는 막지 않음'을 바꿈): 근무시간 오표기(hours_review)는 공개 전 공고의 공개를 막는다.
// 이미 공개 중인 공고는 재검사 실패만으로 내리지 않는다(Lee 2026-11-27 — 운영 점검 bomunttl_production_check의 공개 유지 그대로).
{
  const r = { ok: false, items: [{ key: 'pin', label: '', ok: true }, { key: 'hours_review', label: '', ok: false }, { key: 'public', label: '', ok: false }] }
  const d = publishDecision(r, { active: false, hold: true }, '2026-11-01')
  assert(!d.publishable && !d.active, 'hours_review 실패면 공개 전 공고는 비공개 유지')
  const kept = publishDecision(r, { active: true, hold: false }, '2026-11-01')
  assert(kept.active, '이미 공개 중인 공고(Bomunttl)는 내리지 않는다')
  console.log('jobInspect.test.ts: 근무시간 오표기 공개 차단·공개 중 유지 통과')
}

// 2026-11-01 #5231: 회사명 "Vị trí"(항목 이름표)·원문 시급 있는데 급여 칸 비어 있음 → 검사가 잡아야 한다
{
  const src = 'TUYỂN NHÂN VIÊN PHỤC VỤ – TRUNG NGUYÊN LEGEND BẮC NINH\n Mức lương: 23.000 – 25.000 VNĐ/giờ (xét tăng theo năng lực)'
  const r = inspectJob({ id: 5231, company: 'Vị trí', salary: '', source_text: src, description: 'Thu nhập\nMức lương: 23.000 – 25.000 VNĐ/giờ (xét tăng theo năng lực)', pin: 'area', category: 'x', occupation_code: '5131', active: true })
  assert(bad(r).includes('company') && bad(r).includes('salary'), '#5231 회사명·급여 칸 문제 찾음: ' + JSON.stringify(bad(r)))
  console.log('jobInspect.test.ts: #5231 회사명 이름표·시급 급여 칸 검사 통과')
}

// 2026-11-03 Bảo An VCC 같은 포스터식 소제목(공고 번호 전용 아님): 꾸밈말·괄호 설명이 붙은 소제목은 칸 제목, ':'로 끝나는 긴 소개 문장은 빈 이름표가 아님.
{
  const desc = [
    'Công ty Cổ phần Dịch vụ Bảo vệ Bảo An VCC đang cần tuyển gấp số lượng lớn anh chị em làm việc tại hệ thống kho xuất nhập khu vực Bắc Ninh:  ',
    '💰 MỨC THU NHẬP ỔN ĐỊNH (Trả lương đúng hạn):  ', ' Ca ngày: 8.500.000đ / tháng.  ',
    '🎁 QUYỀN LỢI ĐẶC BIỆT:  ', ' Thưởng tháng 13, thưởng sinh nhật.  ',
    '✅ YÊU CẦU CỰC KỲ ĐƠN GIẢN:  ', ' Nam / Nữ độ tuổi từ 18 – 60 tuổi.  ',
    '📲 ĐĂNG KÝ NHẬN VIỆC NGAY:', 'Gọi/nhắn Zalo 0914880849 - Hoàng',
  ].join('\n')
  const r = inspectJob({ id: 11, description: desc, pin: 'area', category: 'dich_vu', occupation_code: '540', active: true })
  assert(r.items.find((i) => i.key === 'junk')!.ok, '포스터식 소제목·소개 문장은 빈 이름표 아님: ' + r.items.find((i) => i.key === 'junk')!.detail)
  const short = inspectJob({ id: 12, description: 'Quyền lợi\nThưởng tháng 13\nSố điện thoại:', pin: 'area', category: 'x', occupation_code: '1', active: true })
  assert(!short.items.find((i) => i.key === 'junk')!.ok, '값 없는 짧은 이름표는 계속 잡음')
  console.log('jobInspect.test.ts: 포스터식 소제목(꾸밈말·괄호)·긴 소개 문장 검사 통과')
}

// 2026-11-04 "NHÀ HÀNG … TUYỂN GẤP:" 같은 모집 소개 줄(공고 번호 전용 아님) — 빈 이름표 아님. 값 없는 짧은 이름표는 계속 잡음.
{
  const r = inspectJob({ id: 13, description: 'Công việc\nNHÀ HÀNG TÂM HỒ NHẤT HẠCH TUYỂN GẤP:\n05 nhân viên phục vụ (Nam/Nữ)', pin: 'area', category: 'am_thuc_do_uong', occupation_code: '5131', active: true })
  assert(r.items.find((i) => i.key === 'junk')!.ok, '모집 소개 줄은 빈 이름표 아님: ' + r.items.find((i) => i.key === 'junk')!.detail)
  const short = inspectJob({ id: 14, description: 'Quyền lợi\nThưởng tháng 13\nSố điện thoại:', pin: 'area', category: 'x', occupation_code: '1', active: true })
  assert(!short.items.find((i) => i.key === 'junk')!.ok, '값 없는 짧은 이름표는 계속 잡음')
  console.log('jobInspect.test.ts: 모집 소개 줄(… tuyển gấp:) 검사 통과')
}

// 2026-11-06 Lee OK: 바로 아래가 글머리 목록인 "~:" 줄은 목록 제목(#5506 "🌟 CƠ CHẾ … DÀNH CHO BẠN:") — 빈 이름표 아님.
{
  const r = inspectJob({ id: 15, description: 'Quyền lợi\n🌟 CƠ CHẾ "LẮP TÊN LỬA" DÀNH CHO BẠN:\n• Lương ổn định: 8 – 15 TRIỆU/tháng\n• Đào tạo bài bản', pin: 'area', category: 'kinh_doanh', occupation_code: '3334', active: true })
  assert(r.items.find((i) => i.key === 'junk')!.ok, '목록 제목 줄은 빈 이름표 아님: ' + r.items.find((i) => i.key === 'junk')!.detail)
  const empty = inspectJob({ id: 16, description: 'Quyền lợi\nThưởng tháng 13\nSố điện thoại:', pin: 'area', category: 'x', occupation_code: '1', active: true })
  assert(!empty.items.find((i) => i.key === 'junk')!.ok, '아래가 목록이 아니면 계속 빈 이름표')
  // 2026-11-10 #5876: 긴 소개 줄 아래가 '이름: 값' 줄이면 묶음 제목. 짧은 칸 이름 아래 '이름: 값'은 계속 빈 이름표.
  const group = inspectJob({ id: 17, description: 'Quyền lợi\nThưởng gắn bó dành cho nhân viên mới:\nLàm đủ 30 ngày: Thưởng 500.000đ.\nLàm đủ 90 ngày: Thưởng thêm 1.000.000đ.', pin: 'area', category: 'x', occupation_code: '1', active: true })
  assert(group.items.find((i) => i.key === 'junk')!.ok, '묶음 제목 줄은 빈 이름표 아님: ' + group.items.find((i) => i.key === 'junk')!.detail)
  const shortLabel = inspectJob({ id: 18, description: 'Quyền lợi\nSố điện thoại:\nLiên hệ:\nĐịa chỉ: KCN Quế Võ', pin: 'area', category: 'x', occupation_code: '1', active: true })
  assert(!shortLabel.items.find((i) => i.key === 'junk')!.ok, '바로 아래가 또 이름표면 빈 이름표')
  // 2026-11-11 Lee(MediaMart sb-5994): 짧은 이름표 아래에 같은 칸 일반 글이 있으면 내용 있는 이름표(아래 줄 모양 예외 대신 한 규칙)
  const mm = inspectJob({ id: 19, description: 'Công việc\nYêu cầu chung:\nNam/Nữ, từ 18 tuổi trở lên', pin: 'area', category: 'ban_hang', occupation_code: '5', active: true })
  assert(mm.items.find((i) => i.key === 'junk')!.ok, '이름표 아래 같은 칸 글이 있으면 빈 이름표 아님: ' + mm.items.find((i) => i.key === 'junk')!.detail)
  // Codex 지적: 칸 제목 판정은 화면과 같은 headingOf — 'Yêu cầu ứng viên' 같은 다른 제목 바로 위의 이름표도 빈 이름표
  const beforeHeading = inspectJob({ id: 20, description: 'Quyền lợi\nSố điện thoại:\nYêu cầu ứng viên\nNam/Nữ, từ 18 tuổi trở lên', pin: 'area', category: 'x', occupation_code: '1', active: true })
  assert(!beforeHeading.items.find((i) => i.key === 'junk')!.ok, '다른 칸 제목 바로 위 이름표는 빈 이름표')
  console.log('jobInspect.test.ts: 목록 제목 줄(~: + 글머리) 검사 통과')
}


// Lee 2026-11-07: 대표 사진·로고는 표시만 — 공개·연속 통과(ok)를 막지 않는다
{
  const job = { id: 30, description: 'Công việc\nLái xe giao hàng', pin: 'area', category: 'x', occupation_code: '8322', active: true }
  const pending = inspectJob({ ...job, photo: 'pending' })
  const item = pending.items.find((i) => i.key === 'photo')!
  assert(!item.ok && item.detail === '로고 찾기 대기', 'pending shown')
  assert(pending.ok === inspectJob(job).ok, 'photo does not change ok')
  assert(publishDecision(pending, { active: false, hold: true }).publishable === publishDecision(inspectJob(job), { active: false, hold: true }).publishable, 'photo does not change publish')
  assert(inspectJob({ ...job, photo: 'site' }).items.find((i) => i.key === 'photo')!.detail === '회사 웹사이트 로고', 'site label')
  assert(INSPECT_KEYS.includes('photo' as never), 'photo key registered')
  console.log('jobInspect.test.ts: 대표 사진·로고 표시 항목 통과')
}

// 붙인 뒤에도 빠진 줄(Lee 2026-11-09): 이미 계산된 값을 검사표에 표시만 — 공개·연속 통과 영향 없음
{
  const job = { id: 31, description: 'Công việc\nLái xe giao hàng', pin: 'area', category: 'x', occupation_code: '8322', active: true }
  const base = inspectJob(job)
  assert(!base.items.some((i) => i.key === 'still_missing'), 'no item when nothing is missing')
  const m = inspectJob({ ...job, still_missing_lines: ['Ca đêm 22h-6h', 'Nghỉ CN'] })
  const item = m.items.find((i) => i.key === 'still_missing')!
  assert(item && !item.ok && item.detail!.startsWith('2줄 — 코드 수정 필요: Ca đêm 22h-6h'), 'missing lines shown')
  assert(m.ok === base.ok, 'still_missing does not change ok/streak')
  assert(publishDecision(m, { active: false, hold: true }).publishable === publishDecision(base, { active: false, hold: true }).publishable, 'still_missing does not change publish')
  assert(inspectReport({ id: 1 }, m).includes('❌ 붙인 뒤에도 빠진 줄 없음 — 2줄'), 'shown in report')
  assert(INSPECT_KEYS.includes('still_missing' as never), 'key registered')
  console.log('jobInspect.test.ts: 붙인 뒤에도 빠진 줄 표시 항목 통과')
}
// 화면 대조(#646, Lee 2026-11-10 sb-5876): 확정 오류·대조 전 비공개 공고는 공개하지 않는다. 이미 공개 중이고 기록이 없으면 공개 유지.
{
  const job = { id: 5876, description: 'Công việc: công nhân sản xuất', pin: 'area', category: 'san_xuat_xay_dung', occupation_code: '93', active: false, admin_hidden: false }
  const base = inspectJob(job)
  const pub = (r: ReturnType<typeof inspectJob>, active = false) => publishDecision(r, { active, hold: true }, '2026-11-01')
  const withScreen = (screen: NonNullable<Parameters<typeof inspectJob>[0]['screen']>, active = false) => inspectJob({ ...job, active, screen })
  assert(INSPECT_KEYS.includes('screen' as never), 'screen key registered')
  assert(pub(base).publishable, 'base case publishes without screen record')
  assert(!pub(withScreen({ state: 'pending' })).publishable, 'pending blocks publish')
  assert(withScreen({ state: 'pending' }).items.find((i) => i.key === 'screen')?.detail === SCREEN_WAIT, 'pending detail is the wait marker')
  assert(!pub(withScreen({ state: 'fail', detail: '[PC] 제목이 기호로 시작' })).publishable, 'confirmed error blocks publish')
  assert(pub(withScreen({ state: 'ok', unsure: 2 })).publishable, 'ok with unsure items publishes')
  assert(pub(withScreen({ state: 'none' }, true), true).active === pub(inspectJob({ ...job, active: true }), true).active, 'already public without record keeps state')
  console.log('jobInspect.test.ts: 화면 대조 항목 통과')
}

// #728 S7(5421): 원문 "Bao ăn ở"인데 기숙사 표시가 꺼져 있으면 검사표가 잡는다(검사 쪽 낱말표도 같은 사례를 읽는다). 부정문은 잡지 않는다.
{
  const base = { id: 5421, title: 'Tuyển phụ bếp', description: 'Bao ăn ở', meal_provided: true } as Parameters<typeof inspectJob>[0]
  const benefits = (extra: Record<string, unknown>, text: string) => inspectJob({ ...base, ...extra, source_text: text } as Parameters<typeof inspectJob>[0]).items.find((i) => i.key === 'benefits')
  assert(benefits({ dormitory: false }, 'Tuyển nhân viên phụ bếp\nBao ăn ở\nLương thoả thuận')?.ok === false, '5421 inspector catches dormitory off')
  assert(benefits({ dormitory: true }, 'Tuyển nhân viên phụ bếp\nBao ăn ở\nLương thoả thuận')?.ok === true, '5421 dormitory on passes')
  assert(benefits({ dormitory: false, description: 'Không bao ăn ở' }, 'Không bao ăn ở')?.ok === true, 'negated lodging is not a missing benefit')
  const cash = 'Tuyển nhân viên\nHỗ trợ ăn ở: 1.000.000đ/tháng (trả tiền mặt)'
  assert(benefits({ dormitory: false, description: cash }, cash)?.ok === true, 'cash lodging allowance is not a missing dormitory flag')
  for (const t of ['Bao ăn ở, 2 bữa/ngày', 'Bao ăn ở (phòng 2 người)']) {
    const txt = `Tuyển nhân viên\n${t}`
    assert(benefits({ dormitory: false, description: txt }, txt)?.ok === false, `"${t}" with dormitory off is caught`)
  }
  console.log('jobInspect.test.ts: 5421 숙식 제공 통과')
}
// #797(R2 A4) 고용주 등록 → 공개 전 검사 이어붙이기: 등록 입구가 만든 원문(ingestSourceText)과 글자 없는 일반 사진을 검사표·공개 판정에 그대로 넣어 본다.
{
  const { ingestSourceText } = await import('./jobPolicyWrite.ts')
  const f = { title: 'Nhân viên bán hàng', company: 'Cửa hàng ABC', category: 'ban_hang', salary: '8 triệu/tháng', location: 'Số 1 Lý Thái Tổ, Bắc Ninh', hours: '8h-17h', description: 'Bán hàng, tư vấn khách.\nLàm việc theo ca.', employer_phone: '0912345678', urgent: false, origin: 'employer', active: true }
  const input = (extra: Record<string, unknown> = {}) => ({ id: 1, title: f.title, company: f.company, salary: f.salary, description: f.description, source_text: ingestSourceText(f),
    phones: [f.employer_phone], addresses: [f.location], values: [], valueGroups: [[f.hours]], postingFields: { hours: f.hours, reviewOnly: true },
    category: 'ban_hang', occupation_code: '5', active: false, admin_hidden: false, image_count: 1, ocr_status: 'no_text', pin: 'exact', screen: { state: 'ok', unsure: 0 }, ...extra })
  const hold = { hold: true, application_deadline: null }
  const pass = (extra: Record<string, unknown> = {}) => { const r = inspectJob(input(extra) as never); return { r, d: publishDecision(r, { active: false, admin_hidden: false, ...hold }) } }
  let x = pass()
  assert(!x.r.items.some((i) => i.key === 'source_lost' && !i.ok), 'employer form-built source text is not "lost original lines": ' + JSON.stringify(x.r.items.filter((i) => !i.ok)))
  assert(x.d.publishable && x.d.active, 'employer posting with a text-free general photo passes inspection and is published: ' + JSON.stringify(x.r.items.filter((i) => !i.ok)))
  x = pass({ ocr_status: 'unreadable' })
  assert(!x.d.publishable, 'an unreadable image (not proven by typed fields) still blocks publication')
  x = pass({ ocr_status: 'mismatch' })
  assert(!x.d.publishable, 'a poster that disagrees with the typed fields still blocks publication')
  x = pass({ screen: { state: 'pending' } })
  assert(!x.d.publishable, 'waiting for the screen check does not publish')
  x = pass({ pin: undefined })
  assert(!x.d.publishable, 'no map pin still blocks publication')
  x = pass({ source_text: 'Cửa hàng ABC tuyển nhân viên bán hàng\nTăng ca có thưởng lớn\n' + ingestSourceText(f) })
  assert(x.r.items.some((i) => i.key === 'source_lost' && !i.ok), 'a real pasted original with a missing line is still caught')
  // 포스터 판독기가 못 읽은 자리 표시 '[?]'만 있는 줄은 원문 내용이 아니다(2026-12-24 #8346 TSMT가 이 줄 때문에 비공개로 남음)
  x = pass({ source_text: 'Cửa hàng ABC tuyển nhân viên bán hàng\n[?]\n' + ingestSourceText(f) })
  assert(!/\[\?\]/.test(x.r.items.find((i) => i.key === 'source_lost')?.detail ?? ''), 'an unreadable-part mark is not a lost line')
  console.log('jobInspect.test.ts: 고용주 등록 → 검사 → 공개 판정(#797) 통과')
}

// 1-B(F2): 공개 판정의 기본 '오늘'은 베트남 날짜다. UTC 날짜로 보면 베트남 새벽(UTC 17시 이후)에 마감 당일이 하루 일찍 닫힌다.
{
  const RealDate = Date
  const fixed = RealDate.parse('2026-11-22T18:30:00Z') // 베트남 2026-11-23 01:30
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(globalThis as any).Date = class extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(fixed); else super(...(a as [string])) }
    static now() { return fixed }
  }
  try {
    const r = { items: [] } as unknown as Parameters<typeof publishDecision>[0]
    const held = { active: false, hold: true, admin_hidden: false }
    assert(!publishDecision(r, { ...held, application_deadline: '2026-11-22' }).active, 'VN 11-23: a deadline of 11-22 is over')
    assert(publishDecision(r, { ...held, application_deadline: '2026-11-23' }).active, 'VN 11-23: the deadline day itself is still open')
    assert(publishDecision(r, { ...held, application_deadline: null }).active, 'no deadline stays open')
  } finally { (globalThis as { Date: DateConstructor }).Date = RealDate }
  console.log('jobInspect.test.ts: 공개 판정 기본 날짜 = 베트남 날짜(1-B F2) 통과')
}

// 2026-11-26 #6455·#6510(vieclam24h): 원문 근무지 줄 "<성·시>:주소"는 수집기가 이름표를 떼고 근무지 주소로 저장한다 → 빠짐이 아니다.
// 이름표를 뗀 값이 근무지 주소와 다르면(정말 화면에 없는 줄) 그대로 잡는다.
{
  const base = { id: 21, title: 'Nhân viên kho', company: 'Công ty A', description: 'Mô tả công việc\nSắp xếp hàng hóa trong kho', pin: 'area', category: 'x', occupation_code: '1', active: false }
  const src = 'Mô tả công việc\nSắp xếp hàng hóa trong kho\nHà Nội:Số 9 Phan Chu Trinh, Quận Hoàn Kiếm, Hà Nội'
  const ok = inspectJob({ ...base, source_text: src, addresses: ['Số 9 Phan Chu Trinh, Quận Hoàn Kiếm, Hà Nội'] }).items.find((i) => i.key === 'source_lost')!
  assert(ok.ok, '근무지 이름표 줄은 근무지 주소로 보임: ' + ok.detail)
  const bad = inspectJob({ ...base, source_text: src, addresses: ['Số 12 Lê Lợi, Hà Nội'] }).items.find((i) => i.key === 'source_lost')!
  assert(!bad.ok && /Phan Chu Trinh/.test(bad.detail!), '다른 주소면 빠짐으로 잡음')
  console.log('jobInspect.test.ts: 근무지 이름표 줄(<성·시>:주소) 검사 통과')
}

// 2026-11-30 Lee 결정(F4/#973-1): khac 업종도 직업 코드가 있으면 검사표 실패가 아니라 정보 표시. 코드가 없으면 그대로 실패.
{
  const base = { id: 40, description: 'Công việc\nLái xe giao hàng', pin: 'area', active: true }
  const occ = (o: object) => inspectJob({ ...base, ...o }).items.find((i) => i.key === 'occupation')!
  const khacCoded = occ({ category: 'khac', occupation_code: '8322' })
  assert(khacCoded.ok && /khac/.test(khacCoded.detail ?? ''), 'khac + 코드 있음은 실패가 아니라 정보 표시: ' + JSON.stringify(khacCoded))
  assert(occ({ category: 'other', occupation_code: '8322' }).ok, 'other + 코드 있음도 실패 아님')
  const khacNoCode = occ({ category: 'khac', occupation_code: null })
  assert(!khacNoCode.ok && khacNoCode.detail === '직업 코드 없음', '코드가 없으면 그대로 실패')
  const normal = occ({ category: 'lai_xe_giao_hang', occupation_code: '8322' })
  assert(normal.ok && normal.detail === undefined, '일반 업종은 그대로 통과')
  assert(!occ({ category: 'lai_xe_giao_hang', occupation_code: '' }).ok, '일반 업종 + 코드 없음은 실패')
  console.log('jobInspect.test.ts: khac 업종 정보 표시(F4) 통과')
}

// 2026-12-09 #7520: 급여 칸이 채워져 있어도 원문과 맞는지 본다(예전엔 빈 칸만 봐서 "380 nghìn - 18 triệu/tháng"의 뒤쪽만 월급으로 잘린 값이 통과했다).
{
  const src = 'Ca ngày: 380.000đ / 11 giờ\nCa đêm: 410.000đ / 11 giờ\nThu nhập\n380 nghìn - 18 triệu/tháng\nLiên hệ: 0971869534'
  const salaryItem = (salary: string, source = src) => inspectJob({ id: 7520, description: source, source_text: source, salary, pin: 'exact', category: 'x', occupation_code: '1', active: true }).items.find((i) => i.key === 'salary')!
  assert(!salaryItem('18 triệu/tháng').ok, '#7520 잘린 월급은 불일치로 잡음')
  assert(salaryItem('18 triệu/tháng').detail!.length > 0, '#7520 불일치 이유가 남음')
  assert(salaryItem('Ca ngày: 380.000đ / 11 giờ · Ca đêm: 410.000đ / 11 giờ').ok, '#7520 교대별 급여는 통과')
  assert(salaryItem('8 - 18 triệu/tháng', 'Thu nhập: 8 - 18 triệu/tháng').ok, '단위 한 번만 쓴 범위는 그대로 통과')
  assert(salaryItem('Theo vị trí — xem chi tiết').ok, '직무별 표시는 대상 아님')
  assert(inspectJob({ id: 1, description: 'x', source_text: 'Lương 10 triệu', salary: '', pin: 'exact', category: 'x', occupation_code: '1', active: true }).items.find((i) => i.key === 'salary')!.ok === false, '빈 칸 검사는 그대로')
}

// 2026-12-14 대표: 공개를 막은 항목 판정 한 곳(blocksPublish/blockingItems)과 실패 진단(inspectDiagnosis — 코드만, 원문 글자 없음).
{
  const { blocksPublish, blockingItems, inspectDiagnosis, REVIEW_ONLY, INFO_ONLY } = await import('./jobInspect.ts')
  // ① 공개 판정이 예전 식과 같다: 모든 항목 키 × 통과/실패 × reviewOnly 유무 — 한 개·두 개 묶음 전부
  const legacy = (r: { items: Array<{ key: string; ok: boolean; reviewOnly?: boolean }> }) =>
    r.items.every((i) => i.key === 'public' || REVIEW_ONLY.includes(i.key) || INFO_ONLY.includes(i.key) || (i.key === 'required_fields' && i.reviewOnly === true) || i.ok)
  const variants = [...INSPECT_KEYS, 'unknown_key'].flatMap((key) => [true, false].flatMap((ok) => [undefined, true, false].map((reviewOnly) => ({ key, label: '', ok, ...(reviewOnly === undefined ? {} : { reviewOnly }) }))))
  let compared = 0
  for (const a of variants) for (const b of [null, ...variants]) {
    const r = { ok: false, items: b ? [a, b] : [a] }
    assert(publishDecision(r, { active: false, hold: true }, '2026-11-01').publishable === legacy(r), `공개 판정이 예전과 같음: ${JSON.stringify(r.items)}`)
    assert((blockingItems(r).length === 0) === legacy(r), `막은 항목 없음 = 공개 가능: ${JSON.stringify(r.items)}`)
    compared++
  }
  assert(compared === variants.length * (variants.length + 1), '모든 묶음 비교')
  // 실제 공고 사례(#4879)도 같은 판정
  assert(publishDecision(a, { active: false, hold: true }).publishable === legacy(a) && !legacy(a), '#4879 판정 그대로(막힘)')
  assert(JSON.stringify(blockingItems(a).map((i) => i.key).sort()) === JSON.stringify(['benefits', 'pin', 'salary']), '#4879 막은 항목 = 혜택·핀·급여(card·public은 참고): ' + JSON.stringify(blockingItems(a).map((i) => i.key)))
  // ② card·hours_review·photo·still_missing·public·원문에 없는 필수 항목 경고는 막은 항목이 아니다
  for (const key of ['card', 'photo', 'still_missing', 'public', 'hours_twice', 'duplicate', 'sections', 'new_kind', 'junk', 'promo_in_07']) assert(!blocksPublish({ key, label: '', ok: false }), `${key}는 참고·공개 뒤 보완 항목`)
  // 대표 2026-12-17 ⑤ 설계 4: 차단 유지 + 근무시간 오표기·섞임 추가 차단
  for (const key of ['salary', 'roles', 'source_lost', 'company', 'pin', 'occupation', 'ocr', 'screen', 'hours_review']) assert(blocksPublish({ key, label: '', ok: false }), `${key}는 공개를 막는다`)
  assert(!blocksPublish({ key: 'required_fields', label: '', ok: false, reviewOnly: true }) && blocksPublish({ key: 'required_fields', label: '', ok: false }), '필수 항목은 원문에 없을 때(reviewOnly)만 참고')
  // ③ #7780 모양(47건 원문 12): 빈 이름표 줄(junk)·필수 항목 누락·공개 상태는 참고 — 대표 2026-12-17 ⑤ 설계 4로 junk는 공개 뒤 보완(막지 않음). 진단에 원문 줄·번호가 없다
  const phone = '0912345678'
  const src = ['CỬA HÀNG TEST tuyển nhân viên bán hàng', 'Mô tả công việc:', '- Bán hàng, sắp xếp quầy', 'Lương: 7 triệu/tháng', `Liên hệ: ${phone}`, 'Làm ca sáng (xoay ca):'].join('\n')
  const r7780 = inspectJob({ id: 7780, description: src, source_text: src, salary: '7 triệu/tháng', phones: [phone], addresses: ['Số 1 Đường A, Bắc Ninh'], pin: 'exact', category: 'ban_hang', occupation_code: '5223', active: false,
    postingFields: { hours: null, employment_type: null, application_deadline: null, num_hires: null, reviewOnly: true } })
  const dg = inspectDiagnosis(r7780)
  assert(JSON.stringify(dg.blocking) === '[]' && dg.reference.some((d) => d.key === 'junk' && d.sub === 'empty_label' && d.n === 1), '#7780 빈 이름표 1줄은 참고(공개 뒤 보완): ' + JSON.stringify(dg))
  assert(dg.reference.some((d) => d.key === 'required_fields' && d.sub === 'hours+employment_type+deadline+num_hires' && d.n === 4) && dg.reference.some((d) => d.key === 'public' && d.sub === 'inactive'), '#7780 참고 항목: ' + JSON.stringify(dg.reference))
  assert(!/xoay|0912|CỬA|Bán/.test(JSON.stringify(dg)), '진단에 원문 글자·번호 없음')
  // ④ 세부 종류: 가려진 번호·사이트 글자·여러 종류 섞임, 포스터 대조 결과 코드, 화면 대조 대기
  // junk는 대표 2026-12-17 ⑤ 설계 4로 참고(공개 뒤 보완) 쪽에 실린다 — 세부 종류 코드는 그대로
  const junk = (detail: string) => inspectDiagnosis({ ok: false, items: [{ key: 'junk', label: '', ok: false, detail }] }).reference[0]
  assert(JSON.stringify(junk('033 715 ****')) === JSON.stringify({ key: 'junk', sub: 'masked_number', n: 1 }), '가려진 번호')
  assert(JSON.stringify(junk('Hiện số / Lợi ích (xoay ca):')) === JSON.stringify({ key: 'junk', sub: 'site_text+empty_label', n: 2 }), '사이트 글자 + 빈 이름표')
  assert(JSON.stringify(old.items.filter((i) => !i.ok).map((i) => { const dd = inspectDiagnosis({ ok: false, items: [i] }); return dd.blocking[0] ?? dd.reference[0] }).find((d) => d?.key === 'junk')) === JSON.stringify({ key: 'junk', sub: 'masked_number', n: 1 }), '실제 검사 결과에서 읽음(가려진 번호 줄)')
  const one = (key: string, detail: string) => inspectDiagnosis({ ok: false, items: [{ key, label: '', ok: false, detail }] })
  assert(one('ocr', '결과: mismatch').blocking[0].sub === 'mismatch' && one('ocr', '아직 안 읽음').blocking[0].sub === 'not_read', '포스터 대조 결과 코드')
  assert(one('screen', SCREEN_WAIT).blocking[0].sub === 'wait' && one('screen', '[PC] 상세 화면에 전화번호가 보임: •••• ••• 678').blocking[0].sub === 'fail', '화면 대조 대기·실패(설명 글자는 안 씀)')
  assert(one('card', '메인 카드가 급여를 못 읽음: x').reference[0].sub === 'card_salary_unread' && one('card', 'x').blocking.length === 0, 'card는 참고 항목')
  assert(one('source_lost', 'a / b / c').blocking[0].n === 3 && one('source_lost', 'a / b / c').blocking[0].sub === undefined, '원문 줄 빠짐은 줄 수만')
  console.log('jobInspect.test.ts: 공개를 막은 항목 판정 한 곳·실패 진단(코드만) 통과')
}

// 대표 2026-12-17 ⑤ 설계 4: 직무마다 다른 근무시간이 공통 근무시간 칸에 섞이면 공개를 막는다(같은 시간 반복은 막지 않음)
{
  const { blockingItems, inspectDiagnosis } = await import('./jobInspect.ts')
  const description = 'Full-time — Ca FT: 07h00–15h00\nPart-time — Ca PT: 07h00–12h30'
  const base = { id: 9101, source_text: description, description, pin: 'exact', category: 'x', occupation_code: '51312', company: 'AN café' }
  const mixed = inspectJob({ ...base, postingFields: { hours: '07h00–15h00, 07h00–12h30', employment_type: 'x', application_deadline: 'x', num_hires: 1 } })
  const m = mixed.items.find((i) => i.key === 'hours_review')
  assert(!!m && !m.ok && blockingItems(mixed).some((i) => i.key === 'hours_review'), '직무별 시간이 공통 칸에 섞이면 공개 차단: ' + JSON.stringify(mixed.items.filter((i) => !i.ok)))
  assert(inspectDiagnosis(mixed).blocking.some((x) => x.key === 'hours_review' && x.sub === 'mixed_roles'), '진단 코드 mixed_roles')
  const empty = inspectJob({ ...base, postingFields: { hours: '', employment_type: 'x', application_deadline: 'x', num_hires: 1 } })
  assert(!empty.items.some((i) => i.key === 'hours_review'), '직무별 시간이 다르고 공통 칸이 비어 있으면 정상')
  const same = 'Full-time — 08h00–17h00\nPart-time — 08h00–17h00'
  const one = inspectJob({ ...base, source_text: same, description: same, postingFields: { hours: '08h00–17h00', employment_type: 'x', application_deadline: 'x', num_hires: 1 } })
  assert(!one.items.some((i) => i.key === 'hours_review'), '직무 시간이 같으면 공통 칸에 있어도 섞임 아님')
  const twice = one.items.find((i) => i.key === 'hours_twice')
  assert(!twice || !blockingItems(one).some((i) => i.key === 'hours_twice'), '같은 시간 반복은 공개를 막지 않는다')
  console.log('jobInspect.test.ts: 직무별 근무시간 섞임 차단 통과')
}
// 2026-12-25 #8446(번호는 가짜): 상세 칸 줄의 번호는 연락 버튼에 없는 것도 지우고(대표 2026-12-08) 긴 권유 문구도 뺀다 — 화면이 규정대로 뺀 것을 '원문 줄 빠짐'으로 막지 않는다
{
  const promo = 'Các bạn sinh viên mới tốt nghiệp đang tìm kiếm cơ hội việc làm trong lĩnh vực sản xuất điện tử hãy mạnh dạn ứng tuyển nhé!'
  const contact = 'Liên hệ: 0900000001(Phượng) hoặc 0900000002(Dung)'
  const lost = (source: string) => {
    const phones = ['0900000001']
    const description = buildDescriptionFromSources([{ name: 'source_text', text: source }], { title: 'KỸ THUẬT LINE', company: 'X', phones }).description
    return inspectJob({ id: 8446, title: 'KỸ THUẬT LINE', company: 'X', phones, description, source_text: source }).items.find((i) => i.key === 'source_lost')!
  }
  const ok = lost(`Mô tả công việc\n- Vận hành line sản xuất\n${contact}\n${promo}`)
  assert(ok.ok, '번호를 지운 연락처 줄·긴 권유 문구는 빠짐이 아님: ' + ok.detail)
  const gone = inspectJob({ id: 8446, description: 'Mô tả công việc\n- Vận hành line sản xuất', source_text: `- Vận hành line sản xuất\n${contact}` }).items.find((i) => i.key === 'source_lost')!
  assert(!gone.ok, '이름까지 사라진 연락처 줄은 그대로 빠짐으로 잡는다')
  console.log('jobInspect.test.ts: 규정대로 지운 번호·긴 권유 문구는 빠짐 아님 통과')
}
