import { contactHostFor, balanceConditionColumns, detailSections, lineBucket, sourceLines, sourceRecruitmentEligibility, verifyDescriptionPreserved } from './jobDetailSections.ts'
function assert(ok: boolean, name: string) { if (!ok) throw new Error(name) }
const same = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b)
const byKey = (r: ReturnType<typeof detailSections>) => Object.fromEntries(r.sections.map((s) => [s.key, s.lines]))

// ── 정답표(2026-10-14 Lee 결정 + 2026-10-19 Lee 확인). 실제 운영 원문(local_jobs.description, 2026-10-19 조회). ──
// 코드 결과가 이 표와 한 줄이라도 다르면 실패 → 병합 금지.
const kda = `Công việc
- Làm ngồi linh kiện tai nghe.

Yêu cầu
- Tuyển nam, nữ (14-50 tuổi).

Lương và phúc lợi
- Ca ngày: 310k/11h.
- Ca đêm: 360k/11h.
- Chuyên cần: 50k/tuần.
- Lương tính và thanh toán theo ngày.
- Có xe đưa đón.
- Được mang điện thoại vào xưởng.

Địa điểm làm việc
- KCN Yên Phong, Bắc Ninh.

Liên hệ
- NGOC ANH DUONG: 0877 880 756`
const kdaAbove = { title: 'CTY KDA tuyển nam, nữ làm linh kiện tai nghe tại KCN Yên Phong', phones: ['0877880756'], addresses: ['KCN Yên Phong, Bắc Ninh', 'KCN YÊN PHONG'] }
const kdaR = detailSections(kda, kdaAbove)
assert(kdaR.preserved && !kdaR.usedFallback, '#4824: 칸 나누기 성공')
const kdaWant = {
  '01': ['- Làm ngồi linh kiện tai nghe.'],
  '02': ['- Tuyển nam, nữ (14-50 tuổi).'],
  '04': ['- Ca ngày: 310k/11h.', '- Ca đêm: 360k/11h.', '- Chuyên cần: 50k/tuần.', '- Lương tính và thanh toán theo ngày.'],
  '05': ['- Có xe đưa đón.', '- Được mang điện thoại vào xưởng.'],
  // 2026-11-01 Lee "빠짐 0"(10-30 ④ 원문 전체): 위쪽과 같은 주소 줄도 보여 준다.
  // 2026-12-06 대표 "모든 상세 페이지 하단에 전화번호를 지워야": 연락 버튼과 같은 번호만 지우고 이름은 남긴다.
  '07': ['- KCN Yên Phong, Bắc Ninh.', '- NGOC ANH DUONG'],
}
assert(JSON.stringify(byKey(kdaR)) === JSON.stringify(kdaWant), `#4824 정답표와 다름: ${JSON.stringify(byKey(kdaR))}`)
assert(same(kdaR.dropped.map((d) => d.reason), ['heading', 'heading', 'heading', 'heading', 'heading', 'contact_shown']), '#4824: 뺀 줄은 소제목 5개 + 버튼과 같은 번호 줄의 원본 1개')

const maoYen = `Công việc
- Sản xuất dây truyền dữ liệu, dây mạng.
Yêu cầu
- Nhanh nhẹn, chăm chỉ, chịu khó.
- Có tinh thần trách nhiệm trong công việc.
Thời gian làm việc
- Chuyên ca ngày.
- Tuyển cả công nhân chính thức và thời vụ, ưu tiên người muốn làm lâu dài.
Lương và phúc lợi
- Lương cơ bản: 5.500.000đ/tháng.
- Phụ cấp: 1.200.000đ/tháng.
- Thâm niên sau 2 tháng: +200.000đ; sau 4 tháng: +300.000đ.
- Làm ngồi, thoải mái. Không bắt buộc tăng ca.
Địa điểm làm việc
- Khu phố Mao Yên, phường Phương Liễu, Bắc Ninh.
Liên hệ
- Điện thoại: 0342017663.`
const myR = detailSections(maoYen, { title: 'Tuyển công nhân sản xuất dây truyền dữ liệu, dây mạng', phones: ['0342017663'], addresses: ['Khu phố Mao Yên, phường Phương Liễu, Bắc Ninh'] })
const myWant = {
  '01': ['- Sản xuất dây truyền dữ liệu, dây mạng.'],
  '02': ['- Nhanh nhẹn, chăm chỉ, chịu khó.', '- Có tinh thần trách nhiệm trong công việc.'],
  '03': ['- Chuyên ca ngày.', '- Tuyển cả công nhân chính thức và thời vụ, ưu tiên người muốn làm lâu dài.'],
  '04': ['- Lương cơ bản: 5.500.000đ/tháng.', '- Phụ cấp: 1.200.000đ/tháng.', '- Thâm niên sau 2 tháng: +200.000đ; sau 4 tháng: +300.000đ.'],
  '05': ['- Làm ngồi, thoải mái. Không bắt buộc tăng ca.'],
  // 2026-12-06 대표: 연락 버튼과 같은 번호뿐인 줄(이름표+번호)은 아래 칸에서 뺀다.
  '07': ['- Khu phố Mao Yên, phường Phương Liễu, Bắc Ninh.'],
}
assert(myR.preserved && JSON.stringify(byKey(myR)) === JSON.stringify(myWant), `#4828 정답표와 다름: ${JSON.stringify(byKey(myR))}`)

// ── 지우면 안 되는 것 ──
// 위 정보와 다른 주소는 남는다(07). 전화번호는 대표 2026-12-08 결정으로 버튼과 달라도 화면에서 숫자만 뺀다(이름표 글자는 남김).
const other = detailSections('Liên hệ\n- Zalo khác: 0911222333\nĐịa điểm làm việc\n- Xưởng 2, Từ Sơn', { phones: ['0342017663'], addresses: ['Khu phố Mao Yên'] })
assert(JSON.stringify(byKey(other)) === JSON.stringify({ '07': ['- Zalo khác', '- Xưởng 2, Từ Sơn'] }), `다른 근무지는 남고 번호 숫자만 빠짐: ${JSON.stringify(byKey(other))}`)
// 전화가 위에 없어도(정보 없음) 연락 줄의 이름은 남고 번호 숫자만 빠짐(대표 2026-12-08)
assert(byKey(detailSections(kda))['07']?.includes('- NGOC ANH DUONG') && !JSON.stringify(byKey(detailSections(kda))).includes('0877'), '위에 없는 연락처도 이름만 남고 번호는 빠짐')
// 원문 줄이 예외 말고 하나라도 빠지거나 바뀌면 검사 실패
const lost = kdaR.sections.map((s) => ({ ...s, lines: s.lines.filter((l) => l !== '- Ca ngày: 310k/11h.') }))
assert(!verifyDescriptionPreserved(kda, lost, kdaR.dropped), '급여 줄이 빠지면 실패')
const edited = kdaR.sections.map((s) => ({ ...s, lines: s.lines.map((l) => l === '- Ca đêm: 360k/11h.' ? '- Ca đêm: 360k / 11 giờ.' : l) }))
assert(!verifyDescriptionPreserved(kda, edited, kdaR.dropped), '글자가 바뀌면 실패')
const repeated = detailSections('Chăm chỉ\nChăm chỉ')
assert(repeated.preserved && repeated.sections[0].lines.length === 2, '같은 문장 반복은 그대로 둠')
// 2026-12-06: 버튼 번호만 지운 줄은 원본이 dropped(contact_shown)에 남고 칸에는 이름만 남는다 — 그 줄은 한 번만 센다.
assert(sourceLines(kda).length === kdaR.sections.flatMap((s) => s.lines).length + kdaR.dropped.filter((d) => d.reason !== 'contact_shown').length, '줄 수 = 칸에 든 줄 + 뺀 줄')
console.log('jobDetailSections.test.ts: 정답표 #4824·#4828 + 지우면 안 되는 경우 검사 통과')

assert(sourceRecruitmentEligibility(kda) === '- Tuyển nam, nữ (14-50 tuổi).', 'KDA recruitment line appears unchanged in top recruitment card')
assert(sourceRecruitmentEligibility('Chăm chỉ') === undefined, 'No fabricated recruitment condition')


const tefalMetadata = `TUYỂN NHÂN VIÊN BÁN HÀNG SẢN PHẨM TEFAL
Thu nhập đến 18.000.000đ/tháng + hỗ trợ 1.000.000đ cho ứng viên đi làm trong tháng đầu.
Thời gian: Ca xoay 8 tiếng, nghỉ 1 ngày/tuần (không cố định cuối tuần).
Hiện số
Thông tin cơ bản
Cá nhân đăng tuyển
Ngành nghề:
Bán hàng tại quầy
Loại hình công việc:
Toàn thời gian
Hình thức trả lương:
8 triệu
18 triệu
< 1 năm
Giới tính:
Không yêu cầu
Tên công ty:
Độ tuổi:
22 - 35 tuổi
Học vấn tối thiểu:
Trung học`
const tefalResult = detailSections(tefalMetadata)
const tefalBuckets = byKey(tefalResult)
assert(tefalResult.preserved && !tefalResult.usedFallback, 'TEFAL source preserved')
assert(!(tefalBuckets['07'] ?? []).some(line => /^(?:8 triệu|18 triệu|22 - 35 tuổi|Trung học|Bán hàng tại quầy|Toàn thời gian)$/.test(line)), 'TEFAL classified facts must not remain in additional information')
assert((tefalBuckets['04'] ?? []).includes('18 triệu'), 'TEFAL salary maximum bucket')
assert((tefalBuckets['02'] ?? []).includes('22 - 35 tuổi'), 'TEFAL age bucket')
assert((tefalBuckets['01'] ?? []).includes('Bán hàng tại quầy'), 'TEFAL occupation bucket')

// ── 2026-10-25 Lee: 상단 급여 총액 반복은 빼고, 급여 구성(내역) 줄은 남긴다 ──
{
  const { isSalaryTotalRepeat, salaryAmounts } = await import('./jobDetailSections.ts')
  assert(JSON.stringify(salaryAmounts('8 - 18 triệu/tháng')) === JSON.stringify([8_000_000, 18_000_000]), 'range amounts')
  assert(JSON.stringify(salaryAmounts('18.000.000đ/tháng')) === JSON.stringify([18_000_000]), 'dotted amount')
  const top = '8 - 18 triệu/tháng'
  assert(isSalaryTotalRepeat('18 triệu', top), 'bare total repeat dropped')
  assert(isSalaryTotalRepeat('Lương tối đa: 18 triệu', top), 'labelled total repeat dropped')
  assert(isSalaryTotalRepeat('Lương tối thiểu:', top), 'empty salary label dropped')
  assert(isSalaryTotalRepeat('- Thu nhập đến 18.000.000đ/tháng.', top), 'same total in other notation dropped')
  assert(!isSalaryTotalRepeat('- Thu nhập đến 18.000.000đ/tháng + hỗ trợ 1.000.000đ tháng đầu.', top), 'line with breakdown kept')
  assert(!isSalaryTotalRepeat('- Lương cơ bản: 8 triệu', top), 'base salary breakdown kept')
  assert(!isSalaryTotalRepeat('- Phụ cấp: 1.200.000đ/tháng.', top), 'allowance kept')
  assert(!isSalaryTotalRepeat('- Thưởng 20 triệu cuối năm', top), 'bonus kept')
  assert(!isSalaryTotalRepeat('18 triệu', ''), 'no top salary → keep')
  assert(!isSalaryTotalRepeat('Ca đêm: 360k/11h', '310k - 360k/ngày'), 'shift rate is breakdown')
  const r = detailSections('Thu nhập\nLương tối thiểu:\n8 triệu\nLương tối đa:\n18 triệu\n- Phụ cấp xăng xe 500k', { salary: top })
  assert(r.preserved && !r.usedFallback, 'salary drop keeps preservation check')
  const lines04 = r.sections.find((s) => s.key === '04')?.lines ?? []
  // 2026-11-01 Lee "빠짐 0"(10-30 ④ 원문 전체): 급여 총액 줄도 지우지 않는다(isSalaryTotalRepeat는 판정용으로만 남음).
  assert(JSON.stringify(lines04) === JSON.stringify(['Lương tối thiểu:', '8 triệu', 'Lương tối đa:', '18 triệu', '- Phụ cấp xăng xe 500k']), 'all salary lines shown: ' + JSON.stringify(lines04))
}
console.log('jobDetailSections salary-repeat assertions passed')

// ── 2026-10-25 Lee: 위쪽 칸에 보이는 값과 같은 줄은 아래에서 반복하지 않는다 + 새 소제목·줄 규칙 ──
{
  const { coveredByAbove, headingOf, lineBucket } = await import('./jobDetailSections.ts')
  const above = { values: ['22 - 35 tuổi', 'Không yêu cầu; nam cao trên 1m65, nữ cao trên 1m55'], valueGroups: [['Ca xoay 8 tiếng', 'Nghỉ 1 ngày/tuần (không cố định cuối tuần)']] }
  assert(coveredByAbove('Độ tuổi: 22 - 35 tuổi', above), 'age repeat')
  assert(coveredByAbove('- Nam cao >1m65, Nữ cao >1m55.', above), 'height repeat')
  assert(coveredByAbove('Thời gian: Ca xoay 8 tiếng, nghỉ 1 ngày/tuần (không cố định cuối tuần).', above), 'hours+days group repeat')
  assert(!coveredByAbove('- Tốt nghiệp THCS trở lên (9/12), tuổi từ 22 trở lên.', above), 'partly different kept')
  assert(!coveredByAbove('Ca', above), 'too short to judge')
  assert(headingOf('Quyền lợi chính') === '05' && headingOf('Yêu cầu cơ bản') === '02', 'new headings')
  // 2026-11-02 #5299 원문 "QUYỀN LỢI HẤP DẪN:", Lee 제공 포스터 "PHÚC LỢI CỰC TỐT"·"THU NHẬP HẤP DẪN": 꾸밈말 붙은 소제목.
  assert(headingOf('QUYỀN LỢI HẤP DẪN:') === '05' && headingOf('🎁 PHÚC LỢI CỰC TỐT') === '05' && headingOf('THU NHẬP HẤP DẪN') === '04', 'praise headings')
  assert(headingOf('Môi trường làm việc tốt') === undefined && headingOf('Thử việc hưởng 100% lương') === undefined && headingOf('Lương tốt') === undefined, 'praise headings keep content lines')
  assert(headingOf('YÊU CẦU CÔNG VIỆC:') === '02' && headingOf('CÁCH THỨC NỘP HỒ SƠ') === '06' && headingOf('Hình thức nộp hồ sơ') === '06', '#4826 headings')
  assert(lineBucket('Kinh nghiệm: < 1 năm', '07') === '02', 'experience → 02')
  assert(lineBucket('Ứng tuyển: Liên hệ qua Zalo', '05') === '06', 'apply → 06')
  assert(lineBucket('Chương trình cộng tác viên: 500.000đ', '05') === '07', 'referral program → 07')
  // 기존 정답표 공고(#4824·#4828)는 위쪽 값이 없으면 그대로
  const kda = detailSections('Lương và phúc lợi\n- Ca ngày: 310k/11h.', { values: [], valueGroups: [] })
  assert(kda.sections[0]?.lines.length === 1, 'no above values → unchanged')
}
console.log('jobDetailSections shown-above assertions passed')

// ── 2026-10-25: AI 번호표 도입 후에도 기준 공고(#4824) 줄이 같은 칸에 남는지(번호표는 단어 규칙이 못 정한 줄에만 쓰임) ──
{
  const kda = detailSections(`Lương và phúc lợi\n- Ca ngày: 310k/11h.\n- Có xe đưa đón.`)
  assert(kda.sections.find((s) => s.key === '04')?.lines.includes('- Ca ngày: 310k/11h.') === true, 'KDA 급여 줄 04 유지')
  assert(kda.sections.find((s) => s.key === '05')?.lines.includes('- Có xe đưa đón.') === true, 'KDA 셔틀 줄 05 유지')
}
console.log('jobDetailSections AI-kind regression assertions passed')

// Lee 2026-10-27: company/contractor bonuses and abbreviated base pay are pay details.
{
  const { lineBucket, isSalaryTotalRepeat } = await import('./jobDetailSections.ts')
  for (const line of ['CTY - ABC THƯỞNG 5.000.000Đ', 'Công ty thưởng 2 triệu', 'Nhà thầu thưởng 500k', 'LCB + PC: 6.000.000đ']) {
    assert(lineBucket(line, '07') === '04', 'bonus/base pay → 04: ' + line)
    assert(!isSalaryTotalRepeat(line, '5 - 6 triệu'), 'pay breakdown survives same-amount total: ' + line)
  }
  assert(lineBucket('Tuyển: Chính Thức và Thời Vụ', '07') === '03', 'employment type → 03')
  assert(lineBucket('Hỗ trợ hồ sơ', '07') === '06', 'documents support → 06')
  assert(lineBucket('Công việc: Làm ngồi, phòng thường', '07') === '05', 'work environment is not a specific duty')
  assert(lineBucket('Địa chỉ: KCN ABC (Có KTX và hỗ trợ tìm trọ)', '07') === '05', 'mixed address retains housing benefits')
  assert(lineBucket('Công việc cụ thể: chưa ghi trong tin gốc', '07') === '01', 'approved missing-duty notice → 01')
  assert(lineBucket('Tuyển qua nhà thầu', '07') === '06', 'contractor disclosure → 06')
  assert(lineBucket('Công việc: Lắp ráp tai nghe', '01') === '01', 'specific work not moved to benefits')
  assert(lineBucket('Cty ABC, phòng thường', '07') === '07', 'ordinary room is not a monetary bonus')
}

// Calls to apply are slogans, even when persisted under an old recruitment heading.
const calls = detailSections('Quy trình tuyển dụng\nGia nhập đội ngũ ngay thôi!\nỨng tuyển sớm để giữ chỗ!')
assert(calls.preserved && !calls.usedFallback, 'call lines preserved')
assert(calls.sections.find(s => s.key === '07')?.lines.length === 2, 'calls are supplementary, not recruitment steps')
assert(!calls.sections.some(s => s.key === '06'), 'no invented recruitment process')

{
  // Lee 2026-10-30 "알바몬처럼"(먼저 sb-4828): 원문은 상세요강에 그대로, 급여 아래·복리후생에는 같은 원문 줄을 복사
  const { albamonConditionLines, sourceAgeValue } = await import('./jobQuyenLoi.ts')
  const d = detailSections('Thu nhập và phụ cấp\n- Hình thức trả lương: Theo tháng\n- Thưởng chuyên cần 300k\nPhúc lợi\n- Đóng BHXH đầy đủ\n- Có nhà ăn\nYêu cầu\n- Độ tuổi: 18 - 40 tuổi')
  const a = albamonConditionLines(d.sections)
  assert(a.salary.length === 2 && a.insurance[0] === 'Đóng BHXH đầy đủ', 'pay/bonus under salary, insurance in benefits')
  assert(d.sections.flatMap((s) => s.lines).some((l) => l.includes('Thưởng chuyên cần')), 'description keeps the original line (not removed)')
  assert(sourceAgeValue(d.sections) === '18 - 40 tuổi', 'age value from source')
  // 2026-11-03 #5299 실제 원문: 급여 아래 작은 글씨 줄(상여·수당)과 복리후생(보험)이 나뉜다(상세 화면 급여 칸 스타일 수정의 회귀 시험).
  const v = albamonConditionLines(detailSections('Thu nhập và phụ cấp\n- Thu nhập: 8 – 12 triệu/tháng\n- Thưởng Lễ, Tết, lương tháng 13\nQUYỀN LỢI HẤP DẪN:\n- Thử việc hưởng 100% lương\n- Được đóng BHXH, ký HĐLĐ đầy đủ\n- Có phụ cấp ăn uống').sections)
  assert(v.salary.includes('Thưởng Lễ, Tết, lương tháng 13') && v.salary.includes('Có phụ cấp ăn uống') && v.insurance[0] === 'Được đóng BHXH, ký HĐLĐ đầy đủ', '#5299 salary sub lines and insurance')
}
{
  // 틀 2가지(Lee 2026-11-09): KDA 기준 공고만 기존 틀, 나머지(예전 Quyền lợi 3건 포함)는 모두 4칸 틀.
  const { usesAlbamonLayout, BASELINE_FRAME_JOB_IDS } = await import('./jobQuyenLoi.ts')
  assert(usesAlbamonLayout('sb-4828') && usesAlbamonLayout('sb-5100') && usesAlbamonLayout('sb-9999'), 'new jobs use 4-section layout')
  assert(usesAlbamonLayout('sb-4878') && usesAlbamonLayout('sb-4879') && usesAlbamonLayout('sb-4982'), 'former Quyền lợi jobs now use 4-section layout')
  assert(!usesAlbamonLayout('sb-4824'), 'KDA baseline unchanged')
  // #1380 D·#1388: 삭제된 4828 전용 목록을 지워도 틀 판정 결과는 그대로(기준 공고 1건만 기존 틀, 나머지 전부 4칸 틀).
  assert(BASELINE_FRAME_JOB_IDS.size === 1 && BASELINE_FRAME_JOB_IDS.has('sb-4824'), 'only the KDA baseline keeps the old frame')
  assert(!('ALBAMON_LAYOUT_JOB_IDS' in await import('./jobQuyenLoi.ts')), 'deleted-job-only layout list is gone')
}
{
  // 2026-10-30 관리자 미리 보기: 비공개 공고 행도 같은 변환(rowToJob)으로 상세 화면을 그린다.
  const { rowToJob } = await import('./jobRows.ts')
  const j = rowToJob({ id: 5157, title: 'T', company: 'C', active: false, admin_hidden: false, occupation_code: null })
  assert(j.id === 'sb-5157' && j.active === false && !j.occupationCode, 'admin preview row maps to job')
}
{
  // 2026-10-30 움직이는 복리후생 아이콘 7종: 상단 아이콘 키와 1:1, 색이 서로 겹치지 않음.
  const { SVG, BENEFIT_ICON_COLORS } = await import('./benefitIconArt.ts')
  for (const k of ['meal', 'bus', 'dorm', 'housing', 'fuel', 'attendance', 'performance']) assert(SVG[k]?.startsWith('<svg'), 'animated icon for ' + k)
  const bgs = Object.values(BENEFIT_ICON_COLORS).map((c) => c.bg)
  assert(bgs.length === 7 && new Set(bgs).size === 7, 'seven distinct benefit colors')
}
console.log('jobDetailSections: albamon layout regression passed')


// 2026-10-31 Highlands: labels are headings, not publishable content. Preserve all non-heading source lines.
{
  const raw = `🔎 Vị trí tuyển dụng:
• Nhân viên Pha chế (Barista) Fulltime- partime
📩 Cách nộp hồ sơ:
Hotline/Zalo:
ĐỊA CHỈ LÀM VIỆC:
Pha chế thức uống
Chăm sóc khách hàng`
  const sections = detailSections(raw)
  assert(sections.preserved && !sections.usedFallback, 'Highlands headings preserved as documented drops')
  const lines = sections.sections.flatMap((s) => s.lines)
  assert(!lines.some((s) => /^(Hotline\/Zalo:|ĐỊA CHỈ LÀM VIỆC:|📩 Cách nộp hồ sơ:)$/.test(s)), 'no empty labels in detail')
  assert(lines.includes('Pha chế thức uống') && lines.includes('Chăm sóc khách hàng'), 'actual duties preserved without fabricated role details')
  assert(!!sections.sections.find(s => s.key === '01')?.lines.includes('Pha chế thức uống') && !!sections.sections.find(s => s.key === '01')?.lines.includes('Chăm sóc khách hàng'), 'actual duties in work description subsection')
}

// 2026-11-01 결정 0007: 상세 상단 회사명 줄 — 기준 공고 KDA(sb-4824)는 제목에 회사명이 다 있어 줄 없음, #5157은 지점명만.
{
  const { companyLine } = await import('./companyBranch.ts')
  assert(companyLine('CTY KDA tuyển nam, nữ làm linh kiện tai nghe tại KCN Yên Phong', 'KDA') === undefined, 'KDA company line hidden (title shows company)')
  assert(companyLine('Highlands Coffee tuyển nhân viên bán hàng, pha chế và phục vụ', 'Highlands Coffee Mường Thanh Bắc Ninh') === 'Mường Thanh Bắc Ninh', '#5157 branch only')
  console.log('jobDetailSections: decision 0007 company line regression passed')
}

// 2026-11-01 Lee: 모집조건 왼쪽 칸이 PC에서 비면 오른쪽 항목을 왼쪽으로(#5157: 직무 행만 있음).
{
  const { recruitOrdered } = await import('./recruitColumns.ts')
  assert(recruitOrdered([{ key: 'category' }, { key: 'roles' }])[0].key === 'roles', '#5157 roles first (left)')
  console.log('jobDetailSections: recruit column no-empty-left regression passed')
}

// 2026-11-01 #5231: 천 단위 점 표기 시급도 금액으로 읽는다(위쪽 급여 칸 자동 채움·검사의 기준)
{
  const { salaryAmounts } = await import('./jobDetailSections.ts')
  const a = salaryAmounts('Mức lương: 23.000 – 25.000 VNĐ/giờ')
  assert(JSON.stringify(a) === '[23000,25000]', 'hourly dot-thousands amounts: ' + JSON.stringify(a))
  console.log('jobDetailSections: hourly salary amount regression passed')
}

// 2026-11-03 포스터식 소제목: 꾸밈말(ổn định·đặc biệt·cực kỳ đơn giản)·끝 괄호 설명이 붙어도 같은 칸 제목(Bảo An VCC 같은 꼴, 공고 번호 전용 아님)
{
  const { headingOf } = await import('./jobDetailSections.ts')
  const cases: Array<[string, string | undefined]> = [
    ['💰 MỨC THU NHẬP ỔN ĐỊNH (Trả lương đúng hạn):  ', '04'],
    ['🎁 QUYỀN LỢI ĐẶC BIỆT:  ', '05'],
    ['✅ YÊU CẦU CỰC KỲ ĐƠN GIẢN:  ', '02'],
    ['📲 ĐĂNG KÝ NHẬN VIỆC NGAY:', '06'],
    ['LÀM VIỆC TẠI:', 'address'],
    ['Nơi làm việc:', 'address'],
    ['QUYỀN LỢI HẤP DẪN:', '05'],
    // 내용 줄(소제목 모양 아님)은 그대로
    ['Môi trường làm việc ổn định', undefined],
    ['Thu nhập ổn định, đúng thời hạn', undefined],
  ]
  for (const [line, want] of cases) assert(headingOf(line) === want, `headingOf(${line}) = ${headingOf(line)} ≠ ${want}`)
  console.log('jobDetailSections: poster heading praise/parenthesis regression passed')
}

// 2026-11-03 Lee "숫자 합치지 말라는 게 아예 안 넣으라는 말은 아닌데"(#440): 여러 직무 공고 상세 근무조건 급여 칸은 직무별 금액 줄(원문 그대로, 합치지 않음).
{
  const { roleSalaryLines, roleConditionSummary } = await import('./jobRolePresentation.ts')
  // 상세요강에 저장되는 모양("직무 — 원문 줄", 공고 #5342 같은 꼴)
  const desc = ['NHÂN VIÊN PHỤC VỤ — • Full-time: 8.974.000 – 10.490.000đ/tháng', 'NHÂN VIÊN PHA CHẾ — • Full-time: 8.500.000 – 10.000.000đ/tháng',
    'NHÂN VIÊN BẾP / PHỤ BẾP — • Bếp phụ: 8.000.000 – 11.200.000đ/tháng'].join('\n')
  const lines = roleSalaryLines(desc)
  assert(roleConditionSummary(desc)?.roleCount === 3, 'three roles')
  assert(lines.length === 3 && lines.every((l) => /\d[\d.]+ – [\d.]+đ\/tháng/.test(l)), 'role salary lines keep source amounts: ' + JSON.stringify(lines))
  assert(!lines.some((l) => /8\.000\.000 – 10\.490\.000/.test(l)), 'no merged range across roles')
  console.log('jobDetailSections: multi-role salary lines (amounts, not merged) passed')
}

// 2026-11-04 최신 틀 근무조건 복리후생 칸: 보험 원문 줄 대신 짧은 표시(원문에 적힌 것만)
{
  const { insuranceTags } = await import('./jobQuyenLoi.ts')
  const t = insuranceTags(['Tham gia đầy đủ BHXH, BHYT, BHTN theo quy định.', 'Tham gia đầy đủ BHXH, BHYT theo quy định.'])
  assert(JSON.stringify(t) === JSON.stringify(['BHXH', 'BHYT', 'BHTN']), 'insurance tags from source lines: ' + JSON.stringify(t))
  assert(insuranceTags([]).length === 0, 'no insurance line → no tag (nothing invented)')
  console.log('jobDetailSections: condition insurance short tags passed')
}

// 2026-11-04 Lee 승인: 여러 직무 급여 칸 — 직무 | 금액(Full-time 글자 없음, 파트타임 공통 한 줄, triệu 표기, 합치지 않음)
{
  const { roleSalaryRows } = await import('./jobRolePresentation.ts')
  const desc = ['• Part-time: 25.000 – 31.000đ/giờ', 'NHÂN VIÊN PHỤC VỤ — • Full-time: 8.974.000 – 10.490.000đ/tháng', 'NHÂN VIÊN PHA CHẾ — • Full-time: 8.500.000 – 10.000.000đ/tháng',
    'NHÂN VIÊN BẾP / PHỤ BẾP — • Bếp phụ: 8.000.000 – 11.200.000đ/tháng'].join('\n')
  const rows = roleSalaryRows(desc)
  assert(JSON.stringify(rows) === JSON.stringify([{ label: 'Phục vụ', amount: '8,97 – 10,49 triệu/tháng' }, { label: 'Pha chế', amount: '8,5 – 10 triệu/tháng' },
    { label: 'Bếp phụ', amount: '8 – 11,2 triệu/tháng' }, { label: 'Part-time', amount: '25.000 – 31.000đ/giờ' }]), 'role salary rows: ' + JSON.stringify(rows))
  console.log('jobDetailSections: role salary rows (label | amount) passed')
}

// 2026-11-04 Lee "다 고치고"(#5437·#5438·#5421): 줄 규칙 — 직무 줄은 업무, 근무지 줄은 복리후생이 아님, 신청 방법은 채용 절차, 근무 형태는 시간·형태.
{
  const r = byKey(detailSections('Phúc lợi và môi trường làm việc\nVị trí: TRỢ LÝ NHÂN SỰ – 02 NGƯỜI\nĐịa điểm: Nhà xưởng NX 2-2, KCN Yên Phong\nỨng viên vui lòng gửi CV để được trao đổi chi tiết!\nQuét QR trên hình hoặc đăng ký tại: https://forms.gle/x\nEmail: hr@divina.vn\nCách thức ứng tuyển:\nFULL-TIME | PART-TIME'))
  assert((r['01'] ?? []).includes('Vị trí: TRỢ LÝ NHÂN SỰ – 02 NGƯỜI'), 'Vị trí → 업무')
  assert(!(r['05'] ?? []).some((l: string) => l.startsWith('Địa điểm')) && (r['07'] ?? []).some((l: string) => l.startsWith('Địa điểm')), 'Địa điểm → 기타')
  for (const t of ['Ứng viên vui lòng gửi CV', 'Quét QR', 'Email:', 'Cách thức ứng tuyển:']) assert((r['06'] ?? []).some((l: string) => l.startsWith(t)), t + ' → 채용 절차')
  assert((r['03'] ?? []).includes('FULL-TIME | PART-TIME'), 'FULL-TIME | PART-TIME → 시간·형태')
  console.log('jobDetailSections: 2026-11-04 줄 규칙(Vị trí·Địa điểm·신청 방법·근무 형태) passed')
}

// 2026-11-04 Lee "왼쪽 자리 왜 비운거지?": 최신 틀 근무조건 한쪽 칸이 비면 나눠 채움, 예전 틀·둘 다 찬 경우는 그대로.
{
  assert(same(balanceConditionColumns([[], ['category', 'workPeriod']], true).map((c) => c.join(',')), ['category', 'workPeriod']), '빈 왼쪽 칸 채움')
  assert(same(balanceConditionColumns([[], ['category', 'workPeriod']], false).map((c) => c.join(',')), ['', 'category,workPeriod']), '예전 틀은 그대로')
  assert(same(balanceConditionColumns([['salary'], ['category']], true).map((c) => c.join(',')), ['salary', 'category']), '둘 다 차 있으면 그대로')
  console.log('jobDetailSections: 근무조건 빈 칸 나눠 채우기 passed')
}

// 대표 사진 선택이 기준 공고의 상세 원문·사진 목록·상세요강 분류를 변경하지 않는다.
{
  const { jobRepresentativeImageUrl } = await import('./companyLogo')
  const photos = ['kda/kda-20261013.png', 'kda/workplace.png']
  const job = { company: 'CTY KDA', title: kdaAbove.title, description: kda, images: [...photos] }
  const before = JSON.stringify(job)
  assert(jobRepresentativeImageUrl(job, []).endsWith('/job-images/kda/kda-20261013.png'), 'detail representative uses first public photo')
  assert(JSON.stringify(job) === before, 'representative selection leaves every lower gallery image and description intact')
  assert(JSON.stringify(detailSections(job.description, kdaAbove)) === JSON.stringify(kdaR), 'representative selection preserves baseline detail sections')
}

// 상단 사진 확대 기능은 기존 기준 공고의 상세요강 구성을 변경하지 않는다.
assert(kdaR.preserved && same(byKey(kdaR)['01'], kdaWant['01']), 'header photo zoom preserves KDA work detail content')

// 2026-11-06 Lee: 4칸 중 한 칸이 통째로 빠지면 아래 칸이 올라오고, 연락 버튼은 위쪽 자리(남은 첫 상자 제목 줄) 그대로.
assert(contactHostFor({ conditions: 3, recruitKeys: ['age'] }) === 'conditions', 'contact host: ① 있으면 ①')
assert(contactHostFor({ conditions: 0, recruitKeys: ['age', 'category'] }) === 'recruit', 'contact host: ② 모집조건')
assert(contactHostFor({ conditions: 0, recruitKeys: ['category'] }) === 'location', 'contact host: 업직종만 있으면 ③')
// 2026-11-10 #5876: 번호 붙은 원문 소제목도 빼고, 우리 칸 제목 바로 뒤의 원문 소제목은 앞 칸을 유지한다
{
  const r = detailSections(['Công việc', '2. CÔNG VIỆC', 'Vận hành, hỗ trợ sản xuất tại bộ phận ép nhựa.', 'Quy trình tuyển dụng', '5. LIÊN HỆ ỨNG TUYỂN', 'Email: zhanan@zhan-an.com'].join('\n'))
  const at = (k: string) => r.sections.find((x) => x.key === k)?.lines ?? []
  if (!(at('01').length === 1 && at('01')[0].startsWith('Vận hành') && at('06').includes('Email: zhanan@zhan-an.com') && r.preserved)) throw new Error('numbered headings: ' + JSON.stringify(r.sections))
  console.log('jobDetailSections: 번호 소제목 통과')
}

// R2(#753): 문구 전체 예외 대신 한 규칙 — 자세·환경 낱말로만 된 줄은 05, 다른 낱말이 있으면 업무로 보는 쪽(07 미정 포함)에 둔다.
{
  const kind = (line: string) => lineBucket(line, '07')
  assert(kind('Công việc: Làm ngồi, phòng thường') === '05', 'FUSHAN decision line stays environment (05)')
  assert(kind('Làm ngồi, thoải mái.') === '05', 'posture/environment words only → 05 without a 04 context')
  assert(kind('Làm ngồi linh kiện tai nghe') !== '05', 'a duty with an object ("linh kiện tai nghe") is not an environment-only line')
  assert(kind('Làm ngồi, phòng thường, lắp ráp linh kiện') !== '05', 'one extra duty word makes it a duty line')
  console.log('jobDetailSections: 자세·환경 낱말뿐인 줄 한 규칙 통과')
}

// #728 S7(6043): 급여 소수점 쉼표가 든 원문 줄은 칸 나누기를 거쳐도 한 줄 그대로 남는다(원문 보존). 화면 급여 칸 나누기(conditionLines.salaryParts)와 같은 사례.
{
  const r = detailSections(['Mô tả công việc', '- Kiểm tra, bảo dưỡng máy game', 'Thu nhập', 'Lương 7 – 8,5 triệu/tháng + Thưởng doanh thu'].join('\n'))
  const all = r.sections.flatMap((s) => s.lines)
  assert(all.some((l) => l.includes('7 – 8,5 triệu/tháng')), 'decimal-comma salary line is preserved in one piece: ' + JSON.stringify(all))
  console.log('jobDetailSections: 소수점 쉼표 급여 줄 보존 통과')
}

// ── 기준 공고 회귀(구조 정리 4번): 웹·앱 상세가 같이 쓰는 값 계산(lib/jobDetailDerive.ts)이 실제 운영 원문에서 같은 값을 내는지 고정한다.
// 이 값은 JobDetail.tsx 안에 있던 식을 lib로 옮기기 전에 master에서 낸 결과 그대로다(옮긴 뒤에도 같아야 함 — 다르면 화면이 바뀐 것).
{
  const { REAL_JOBS } = await import('./realJobs.fixtures.ts')
  const { benefitFlags, activeBenefitText, employmentText, isAllowanceNote } = await import('./jobDetailDerive.ts')
  const { sourceRecruitmentRoles } = await import('./sourceRecruitmentRoles.ts')
  const { roleConditionSummary } = await import('./jobRolePresentation.ts')
  // 옮기기 전(master) 앱·웹이 인라인 식으로 낸 값(실제 운영 원문 fixtures 6건).
  const BASELINE_DERIVED = '{"4824":{"benefits":"Chuyên cần","employment":null},"4828":{"benefits":"","employment":null},"4878":{"benefits":"","employment":null},"4879":{"benefits":"","employment":null},"4982":{"benefits":"","employment":"Full time / Part time"},"5157":{"benefits":"","employment":"Fulltime / Parttime"}}'
  const row = (id: string) => {
    const r = REAL_JOBS[id]
    const job = { id: 'sb-' + id, title: r.title, company: r.company, category: 'khac', salary: r.salary ?? '', location: '', description: r.source_text, postedAt: '2026-11-01' } as never
    const summary = roleConditionSummary(r.source_text)
    return {
      benefits: activeBenefitText(benefitFlags(job, summary)),
      employment: employmentText(job, summary, sourceRecruitmentRoles(r.source_text), undefined) ?? null,
    }
  }
  const ids = Object.keys(REAL_JOBS).sort()
  assert(ids.length >= 4, '기준 공고 fixtures를 읽지 못함')
  const got = Object.fromEntries(ids.map((id) => [id, row(id)]))
  // 값이 비어 있어도(공고 원문에 근거가 없으면 켜지 않는다) 그 상태 자체가 기준이다.
  assert(JSON.stringify(got) === BASELINE_DERIVED, '기준 공고 값 계산이 옮기기 전과 다름: ' + JSON.stringify(got))
  assert(isAllowanceNote('Phụ cấp 500k') && !isAllowanceNote('Lương thỏa thuận'), '수당 메모 판정')
  console.log('jobDetailSections: 기준 공고 상세 값 계산(복리후생·고용형태) 회귀 통과 (' + ids.length + '건)')
}

// 이메일 지원 버튼(Lee 2026-11-30): 원문에 이메일이 있어도 상세 4칸 구성·줄 배치는 달라지지 않고, 이메일은 원문 그대로 남는다(버튼은 연락 박스 안에만 추가).
{
  const base = detailSections(kda)
  const withEmail = detailSections(kda + '\nLiên hệ: hr@congty.vn')
  const baseKeys = base.sections.map((s) => s.key).join(',')
  const emailKeys = withEmail.sections.map((s) => s.key).join(',')
  assert(baseKeys === emailKeys || emailKeys.startsWith(baseKeys.split(',')[0]), '이메일 줄이 있어도 구성 칸 순서 유지')
  assert(withEmail.sections.some((s) => s.lines.some((l) => l.includes('hr@congty.vn'))), '이메일은 원문 그대로 상세요강에 남음')
  console.log('jobDetailSections: 이메일 줄 추가 시 구성 유지·원문 보존 통과')
}

{ // 대표 2026-12-06 "모든 상세 페이지 하단에 전화번호를 지워야": 연락 버튼에 나온 번호는 아래 칸에서 뺀다(KFC 7444 사례 모양).
  const desc = 'Vị trí: Nhân viên phục vụ đa năng\n- Làm việc theo ca.\nNhắn tin qua Zalo (HR) theo cú pháp: HỌ TÊN – NĂM SINH\nPhòng Nhân Sự KFC — 0907 197 320\nLiên hệ: 0907.197.320\nHotline khác: 0912 345 678'
  const r = detailSections(desc, { phones: ['0907197320', null] })
  const all = r.sections.flatMap((s) => s.lines)
  assert(r.preserved && !r.usedFallback, '번호 정리 후에도 원문 보존 확인 통과(빼기 전 판정)')
  assert(all.includes('Phòng Nhân Sự KFC'), '이름이 있는 줄은 번호만 지우고 이름은 남김')
  assert(!all.some((l) => l.startsWith('Liên hệ')), '이름표+같은 번호뿐인 줄은 통째로 뺌')
  assert(!all.some((l) => l.includes('0912 345 678')), '대표 2026-12-08: 버튼에 없는 다른 번호도 화면에서 뺌')
  assert(!all.some((l) => /0907/.test(l.replace(/\D/g, '').startsWith('0907') ? '0907' : l)), '버튼 번호는 아래 칸에 없음')
  assert(r.dropped.filter((d) => d.reason === 'contact_shown').length === 3, '원래 줄은 dropped(contact_shown)에 남음')
  const none = detailSections(desc, {})
  assert(!none.sections.flatMap((s) => s.lines).some((l) => /0907|0912/.test(l.replace(/\D/g, ''))), '대표 2026-12-08: 버튼이 없어도 번호는 화면에 안 보임')
  const plus84 = detailSections('- Làm việc theo ca.\nZalo: +84 907 197 320', { phones: ['0907197320'] })
  assert(!plus84.sections.flatMap((s) => s.lines).some((l) => l.includes('907')), '+84 표기도 같은 번호로 봄')
  // 운영 7444 실제 모양: "Cách ứng tuyển:" 소제목 아래(지원 방법 칸 06)에 이름+번호 줄 — 화면 하단 Liên hệ로 옮겨지는 줄이라 여기서도 지운다.
  const kfc = detailSections('Vị trí: Nhân viên phục vụ đa năng\nCách ứng tuyển:\nNhắn tin qua Zalo (HR) theo cú pháp: HỌ TÊN – NĂM SINH – CHI NHÁNH ỨNG TUYỂN\n\nPhòng Nhân Sự KFC — 0907 197 320', { phones: ['0907197320'] })
  const kfcAll = kfc.sections.flatMap((s) => s.lines)
  assert(kfcAll.includes('Phòng Nhân Sự KFC') && !kfcAll.some((l) => l.includes('197 320')), `지원 방법 칸의 버튼 번호도 지움: ${JSON.stringify(byKey(kfc))}`)
  // 금액 숫자는 번호로 보지 않음(전부 지우기로 넓힌 뒤 재발 방지)
  const pay = detailSections('- Lương 8.000.000-10.000.000đ/tháng\n- Thưởng 1.050.000.000 năm\n- Liên hệ: 0907 197 320')
  const payAll = pay.sections.flatMap((s) => s.lines)
  assert(payAll.includes('- Lương 8.000.000-10.000.000đ/tháng') && payAll.includes('- Thưởng 1.050.000.000 năm') && !payAll.some((l) => l.includes('197')), `금액은 그대로·번호만 뺌: ${JSON.stringify(payAll)}`)
  console.log('jobDetailSections: 연락 버튼 번호를 아래 칸에서 뺌 통과')
}

// 사진 분류 영구 강제(대표 2026-12-14): 상세 ④ 그림은 카드와 같은 입력 — 저장된 사진 분류(photoClass)·대표 직무 코드·고정 배정 번호만 넘기고, 회사 이름·제목·원문 글자는 넘기지 않는다(상세 화면에서 낱말로 종류를 다시 판정하지 않음).
{
  const fsModule = 'node:fs'
  const { readFileSync } = await import(fsModule)
  const src: string = readFileSync(new URL('../pages/JobDetail.tsx', import.meta.url), 'utf8')
  const call = src.match(/detailLook\(([^\n]*)\)\n/)?.[1] ?? ''
  if (!call.includes('job.occupationCode') || !call.includes('job.images') || call.includes('primaryRoleCode')) throw new Error('저장된 직무·사업장 사진 사용 필수')
  if (!call.includes('brandFor(job, brands)?.id')) throw new Error('상세 사진에 공통 브랜드 식별 결과가 없음')
  if (!call.includes('job.photoClass') || !call.includes('job.representativeImageId')) throw new Error(`상세 ④ 그림 입력에 저장된 사진 분류·고정 배정 번호가 없음: ${call}`)
  if (/lookText|job\.description|job\.title|job\.company/.test(call)) throw new Error(`상세 ④ 그림 입력에 글자(낱말 판정용)가 다시 들어감: ${call}`)
  console.log('jobDetailSections: 상세 ④ 그림은 저장된 사진 분류만 사용 통과')
}

// 번역 2단계(대표 2026-12-15): 상세요강에 보이는 줄(번호 지운 뒤)은 모두 번역기가 보낸 글자(src/lib/jobTranslation.ts)로 찾을 수 있어야 한다 — 열쇠가 어긋나면 그 줄만 번역 안 됨.
{
  const { translatableTexts, translationLookup } = await import('./jobTranslation.ts')
  const desc = `Mô tả công việc\n- Phục vụ bàn, dọn dẹp.\nQuyền lợi\n- Lương 6.000.000 - 8.000.000đ/tháng\n- Bao ăn trưa\nLiên hệ\n- Chị Lan: 0987 654 321\n- Zalo 0987654321`
  const texts = translatableTexts({ title: 'Quán Phở Hà Nội tuyển phục vụ', company: 'Quán Phở Hà Nội', description: desc })
  const look = translationLookup(Object.fromEntries(texts.map((t) => [t, `T:${t}`])))
  const shown = detailSections(desc).sections.flatMap((sec) => sec.lines)
  const missing = shown.filter((line) => /[a-zà-ỹđ]{2,}/i.test(line) && look(line) === null)
  assert(missing.length === 0, `번역 열쇠 불일치: ${JSON.stringify(missing)}`)
  assert(!texts.some((t) => /0987/.test(t)), '번역에 전화번호를 보내지 않음')
  console.log('jobDetailSections: 상세요강 줄 번역 열쇠 일치 통과')
}

// 번역 2단계 결함 수정(대표 2026-12-15 운영 검증): 여러 직무 공고(#4982 모양)의 근무조건 요약 칸은 화면이 원문에서 만들어 ';'에서 나눠 그린다 —
// 그 조각마다 번역 짝 + 화면 사전으로 찾혀야 한다(운영에서 'Rửa bát: nghỉ 4 ngày/tháng;'가 베트남어로 남았음). 같은 회사 다른 공고 제목은 저장된 제목 번역.
{
  const { translatableTexts } = await import('./jobTranslation.ts')
  const { roleConditionSummary } = await import('./jobRolePresentation.ts')
  const { compileDict, lookupIn, registerJobPairs } = await import('./i18nLookup.ts')
  const { KO } = await import('../data/i18n/ko.ts')
  const desc = 'CÔ RỬA BÁT FULL TIME — Tháng nghỉ 4 ngày\nCÔ RỬA BÁT FULL TIME — Bao ăn 2 bữa\nNHÂN VIÊN NAM/NỮ CHẠY BÀN PART TIME — Mức lương: 30k-35k/ 1h + thưởng + tip'
  const texts = translatableTexts({ title: 'Tuyển', company: 'C', description: desc })
  const off = registerJobPairs('ko', Object.fromEntries(texts.map((t) => [t, `T:${t}`])))
  const ko = compileDict(KO, 'ko')
  const days = roleConditionSummary(desc)?.workDays ?? ''
  const pieces = days.split(/(?<=;)\s+/)   // ConditionLines가 그리는 조각
  const missing = pieces.filter((p) => lookupIn(ko, p) === null)
  off()
  assert(pieces.length >= 2 && missing.length === 0, `근무조건 조각 번역 못 찾음: ${JSON.stringify(missing)}`)
  const fsName = 'node:fs'
  const { readFileSync: read } = await import(fsName)
  const src: string = read(new URL('../pages/JobDetail.tsx', import.meta.url), 'utf8')
  assert(/titleTr\(j\.id\) \?\? j\.title/.test(src), '같은 회사 다른 공고 제목 번역')
  assert(/\{tr\(extra\.label\)\}: \{tr\(extra\.text\)\}/.test(src), '상세요강 칸 위 근무조건 줄(모바일 Thời gian làm việc 등)도 번역')
  console.log('jobDetailSections: 직무별 요약 조각·다른 공고 제목 번역 통과')
}

// 대표 2026-12-22: 연락 버튼 번호는 누른 순간에만 받는다 — 상세·카드 화면 코드에 번호 링크를 미리 만드는 곳이 없어야 한다.
{
  const { readFileSync: read } = await import('node:' + 'fs')
  for (const f of ['../pages/JobDetail.tsx', '../app/detail/DetailScreen.tsx', '../app/ui/AppJobCard.tsx', '../app/map/MapScreen.tsx', '../app/data/applyAction.ts']) {
    const src: string = read(new URL(f, import.meta.url), 'utf8')
    assert(!/tel:|zaloMeUrl|public_job_contact/.test(src), `${f}: 번호 링크를 미리 만들지 않는다`)
  }
  const link: string = read(new URL('./JobContactLink.tsx', import.meta.url), 'utf8')
  assert(/onClick/.test(link) && !/useEffect/.test(link), '번호는 누를 때만 받는다')
  console.log('jobDetailSections: 연락 버튼은 누를 때만 번호를 받음 통과')
}

{ // 대표 2026-12-24 「화면 이름도 변경」 — 상세 화면 글자 속 서비스 이름(수수료 경고·같은 회사 공고 수)
  const fsName = 'node:fs'
  const { readFileSync: read } = await import(fsName)
  const src: string = read(new URL('../pages/JobDetail.tsx', import.meta.url), 'utf8')
  assert(!src.includes('Việc gần Bạn'), '상세 화면에 옛 서비스 이름이 남아 있으면 안 됨')
  assert(src.includes('Việc gần tôi không thu phí'), '수수료 경고 문구의 서비스 이름')
  assert(src.includes('tin tuyển dụng trên Việc gần tôi'), '같은 회사 공고 수 문구의 서비스 이름')
  console.log('jobDetailSections: 상세 화면 서비스 이름 Việc gần tôi 통과')
}

{ // 대표 2026-12-26 상단 직무별 급여: 승인된 틀(회사명 → 급여 → 복리후생) 안의 급여 자리에만 넣는다 — 새 칸을 만들거나 순서를 바꾸지 않고, 짝이 없는 공고는 예전 글자 그대로.
  const fsName = 'node:fs'
  const { readFileSync: read } = await import(fsName)
  const src: string = read(new URL('../pages/JobDetail.tsx', import.meta.url), 'utf8')
  const at = (s: string) => { const i = src.indexOf(s); assert(i >= 0, `상세 상단에 ${s} 있음`); return i }
  const box = at('className="jd2-hl-salary"'), roles = at('jd2-hl-salary__val jd2-hl-salary__val--roles')
  assert(src.split('className="jd2-hl-salary"').length === 2, '상단 급여 칸은 하나')
  assert(at('className="jd2-header__company') < box && box < roles && roles < at('className="jd2-benefits'), '직무별 급여는 회사명과 복리후생 사이 급여 칸 안')
  assert(/<span className="jd2-hl-salary__val">\{salaryText \?\? 'Thỏa thuận'\}<\/span>/.test(src), '짝이 없는 공고는 예전 급여 글자 그대로')
  assert(/!rolePay\.length && job\.salaryNote/.test(src), '직무별 급여를 보일 때 같은 내용의 메모를 겹쳐 보이지 않음')
  console.log('jobDetailSections: 상단 직무별 급여는 승인된 틀의 급여 자리 안 통과')
}
