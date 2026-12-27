// 원문에서 상세요강 만들기 시험 — 실제 운영 원문(jobDescriptionBuild.fixtures.ts, 2026-10-25 조회).
// 새 공고에서 문제가 나오면 그 공고 원문을 fixtures 파일에 넣고 여기 기대값을 한 줄 더한다(버그 하나 = 시험 하나).
import { DESCRIPTION_BUILD_JOBS as jobs } from './jobDescriptionBuild.fixtures.ts'
import { buildDescriptionFromSources, cleanSourceText, isPromoLine, sameLine } from './jobDescriptionBuild.ts'
import { bare, detailSections, headingOf } from './jobDetailSections.ts'
function assert(ok: boolean, name: string) { if (!ok) throw new Error(name) }

const run = (id: string) => {
  const j = jobs[id]
  const ctx = { title: j.title, company: j.company, phones: j.phones, addresses: j.addresses, salary: j.salary, values: j.values, valueGroups: j.valueGroups }
  const r = buildDescriptionFromSources([{ name: 'source_text', text: j.source_text }, { name: 'ocr_text', text: j.ocr_text }], ctx)
  return { j, ctx, r, view: detailSections(r.description, ctx) }
}
const linesOf = (view: ReturnType<typeof detailSections>, key: string) => view.sections.find((s) => s.key === key)?.lines ?? []
const all = (view: ReturnType<typeof detailSections>) => view.sections.flatMap((s) => s.lines)

for (const id of Object.keys(jobs)) {
  const { j, ctx, r, view } = run(id)
  // 화면이 그대로 칸을 읽는다(원문 통째로 기타란에 떨어지는 실패 없음)
  assert(view.preserved && !view.usedFallback, `#${id} 화면 칸 나누기 성공`)
  // 사이트 화면 글자·가려진 번호가 남지 않는다
  for (const line of all(view)) {
    assert(!/\*{2,}/.test(line), `#${id} 가려진 번호 남음: ${line}`)
    assert(!/^(?:hien so|thong tin co ban|ca nhan dang tuyen)$/.test(bare(line)), `#${id} 사이트 글자 남음: ${line}`)
  }
  // 같은 줄이 두 번 나오지 않는다
  const shown = all(view)
  shown.forEach((a, i) => shown.forEach((b, k) => assert(i === k || !sameLine(a, b), `#${id} 같은 줄 두 번: ${a} / ${b}`)))
  // 글자를 바꾸지 않는다: 남은 줄은 원문에 그대로 있다(이름표+값을 이은 줄은 두 조각이 각각 원문에 있다)
  const src = String(j.source_text) + '\n' + String(j.ocr_text ?? '')
  for (const line of shown) {
    const parts = line.includes(': ') && !src.includes(line) ? line.split(': ') : [line]
    assert(parts.every((p) => src.includes(p.trim())), `#${id} 원문에 없는 글자: ${line}`)
  }
  // 두 번 만들어도 같다(다시 돌려도 바뀌지 않음)
  const again = buildDescriptionFromSources([{ name: 'source_text', text: r.description }], ctx)
  assert(detailSections(again.description, ctx).sections.flatMap((s) => s.lines).length === shown.length, `#${id} 다시 만들어도 같은 줄 수`)
}

// ── #4878 TEFAL: AI가 고친 글 + 원문이 두 번 나오던 공고 ──
{
  const { view } = run('4878')
  const shown = all(view)
  assert(shown.filter((l) => /chăm sóc quầy kệ/.test(l)).length === 1, '#4878 진열 업무 한 번만(원문 글자 그대로)')
  assert(shown.includes('- Trưng bày, chăm sóc quầy kệ, đảm bảo sản phẩm đẹp, gọn gàng.'), '#4878 원문 그대로(đẹp 포함)')
  // 2026-11-01 Lee "빠짐 0"(10-30 ④ 원문 전체): 위쪽 칸과 겹치는 급여·회사명 줄도 보여 준다(이전 10-25 빼기 폐지).
  assert(shown.some((l) => /^Lương tối (?:đa|thiểu)/.test(l)), '#4878 급여 줄도 원문대로 보임')
  assert(linesOf(view, '06').some((l) => l.startsWith('Ứng tuyển:')), '#4878 지원 방법 → 채용절차')
  assert(shown.includes('Độ tuổi: 22 - 35 tuổi'), '#4878 나이 줄도 원문대로 보임')
  assert(shown.some((l) => l.startsWith('Thời gian: Ca xoay 8 tiếng')), '#4878 근무시간 줄도 원문대로 보임(빠짐 0)')
  assert(linesOf(view, '02').includes('Kinh nghiệm: < 1 năm'), '#4878 위에 없는 값(경력 < 1 năm)은 남김')
}
// ── #4879 ADTEK: 사이트 화면 글자가 섞여 있던 공고 ──
{
  const { view } = run('4879')
  assert(linesOf(view, '02').includes('- Nam/nữ, tuổi từ 18 đến 45'), '#4879 긴 소개 문단이 짧은 자격 줄을 지우지 않음')
  assert(linesOf(view, '05').includes('- Có ký túc xá cho công nhân'), '#4879 기숙사 → 복리후생')
  assert(linesOf(view, '04').includes('Lương tối thiểu: 9 triệu'), '#4879 상단 급여가 비어 있으면 원문 급여는 남김')
  assert(!all(view).some((l) => /Học vấn tối thiểu: Khác/.test(l)), '#4879 뜻 없는 값(Khác) 제외')
}
// ── 청소 규칙 단위 시험 ──
{
  const c = cleanSourceText('Liên hệ: \n033 715 ****\nHiện số\nNgành nghề:\nBán hàng\nGiới tính:\nĐộ tuổi:\n22 tuổi')
  assert(c.text === 'Ngành nghề: Bán hàng\nĐộ tuổi: 22 tuổi', 'clean: ' + JSON.stringify(c.text))
  assert(c.dropped.some((d) => d.reason === 'label_without_value' && d.line === 'Giới tính:'), '값 없는 이름표 제외')
}

// 2026-11-04 Lee "상세 페이지는 중요한 내용만": #5437 DOOKKI — 포스터 글자 조각·홍보 인사말·해시태그·같은 연락처 반복을 화면에서 뺀다(뺀 줄은 dropped에 남김).
{
  const post = 'DOOKKI ĐANG TUYỂN:\n- Phục vụ\nBẮC BLING CÓ GÌ?\nCó DOOKKI + JOB XỊN chứ có gì!\nKhông cần đi đâu xa tìm việc — job xịn ngay tại Bắc Ninh đây rồi!\nDOOKKI TỪ SƠN\n368 Minh Khai, P. Từ Sơn\nHotline/Zalo: 097 270 5674 – 036 336 2409\nHotline: 0972705674\n#DOOKKI #TuyenDung'
  const r = buildDescriptionFromSources([{ name: 'source_text', text: post }, { name: 'ocr_text', text: 'Topokki\nTÌM BẠN\nBắc Ninh 2\n368 Minh Khai, P. Bắc Ninh' }], {})
  for (const gone of ['BẮC BLING CÓ GÌ?', 'Có DOOKKI + JOB XỊN chứ có gì!', 'Topokki', 'TÌM BẠN', '368 Minh Khai, P. Bắc Ninh', 'Hotline: 0972705674', '#DOOKKI #TuyenDung']) {
    assert(!r.description.includes(gone), '#5437 뺄 줄: ' + gone)
    assert(r.dropped.some((d) => d.line === gone), '#5437 뺀 줄 기록: ' + gone)
  }
  for (const kept of ['- Phục vụ', '368 Minh Khai, P. Từ Sơn', 'DOOKKI TỪ SƠN', 'Hotline/Zalo: 097 270 5674 – 036 336 2409']) assert(r.description.includes(kept), '#5437 남길 줄: ' + kept)
  // 주소·회사·숫자·이름표가 있는 "!" 줄은 남긴다(애매하면 남김)
  assert(!isPromoLine('Làm việc tại xã Yên Trung, Bắc Ninh!') && !isPromoLine('Công ty TNHH ABC tuyển gấp!') && !isPromoLine('Lương 10 triệu!') && !isPromoLine('Công việc lâu dài!') && !isPromoLine('Ứng viên vui lòng gửi CV để được trao đổi chi tiết!'), '정보 있는 줄은 홍보 아님(#4824 Công việc lâu dài!)')
}

// 2026-11-04 Lee "다 고치고": 칸 나누기 — 모집 소개 줄 아래 직무 목록은 업무 칸, "Vị trí: …"는 업무, "Địa điểm: …"는 복리후생이 아님, 신청 방법은 채용 절차.
{
  const post = 'DOOKKI ĐANG TUYỂN:\n- Cửa hàng trưởng\n- Tạp vụ\nFULL-TIME | PART-TIME\nQuét QR trên hình hoặc đăng ký tại: https://forms.gle/x\nEmail: hr@divina.vn\nVị trí: TRỢ LÝ NHÂN SỰ – 02 NGƯỜI\nQuyền lợi:\n• Môi trường làm việc chuyên nghiệp, đội ngũ trẻ.\nĐịa điểm: Nhà xưởng NX 2-2, KCN Yên Phong, xã Yên Trung, TP. Bắc Ninh.\nỨng viên vui lòng gửi CV để được trao đổi chi tiết!'
  const r = buildDescriptionFromSources([{ name: 'source_text', text: post }], {})
  const v = detailSections(r.description, {})
  const inKey = (k: string, t: string) => (v.sections.find((x) => x.key === k)?.lines ?? []).some((l) => l.includes(t))
  assert(inKey('01', 'Cửa hàng trưởng') && inKey('01', 'Tạp vụ') && inKey('01', 'TRỢ LÝ NHÂN SỰ'), '직무는 업무 칸')
  assert(inKey('03', 'FULL-TIME | PART-TIME'), '근무 형태는 시간·형태 칸')
  assert(inKey('06', 'Quét QR') && inKey('06', 'Email:') && inKey('06', 'gửi CV'), '신청 방법은 채용 절차 칸')
  assert(!inKey('05', 'Địa điểm:') && inKey('07', 'Địa điểm:'), '근무지 줄은 복리후생 칸이 아님')
}
console.log('jobDescriptionBuild.test.ts: 실제 원문 #4878·#4879 + 글자 그대로·중복 없음·사이트 글자 제거 검사 통과')

// 2026-11-06 Lee "예외 말고 망가뜨린 단계를 고쳐라"(#5506): "~:" 제목 줄과 바로 아래 글머리 목록은 한 덩어리 — 줄 칸(AI)이 갈라도 같은 칸에 같이 나온다.
{
  const { lineKey } = await import('./aiClassifyGuard.ts')
  const { inspectJob } = await import('./jobInspect.ts')
  const post = 'Anh em sale tự do đang mệt mỏi? Về đội Phúc Lộc tại Bắc Ninh 9.171 ha.\n🌟 CƠ CHẾ "LẮP TÊN LỬA" DÀNH CHO BẠN:\n• Lương ổn định: 8 – 15 TRIỆU/tháng\n• Đột phá Marketing: Hỗ trợ tới 90% chi phí MKT\n• Đào tạo bài bản: cầm tay chỉ việc từ A-Z\n📍 Địa điểm làm việc: Văn phòng Dự án Vinhomes Olympic'
  // AI가 목록 줄을 제목과 다른 칸으로 나눈 상황(운영 #5506)
  const lineKinds = {
    [lineKey('🌟 CƠ CHẾ "LẮP TÊN LỬA" DÀNH CHO BẠN:')]: { section: '07' as const, by: 'ai' as const },
    [lineKey('• Đột phá Marketing: Hỗ trợ tới 90% chi phí MKT')]: { section: '05' as const, by: 'ai' as const },
    [lineKey('• Đào tạo bài bản: cầm tay chỉ việc từ A-Z')]: { section: '05' as const, by: 'ai' as const },
  }
  const d = buildDescriptionFromSources([{ name: 'source_text', text: post }], { lineKinds }).description.split('\n')
  const h = d.indexOf('🌟 CƠ CHẾ "LẮP TÊN LỬA" DÀNH CHO BẠN:')
  assert(h >= 0 && d[h + 1].startsWith('• Lương') && d[h + 2].startsWith('• Đột phá') && d[h + 3].startsWith('• Đào tạo'), '제목 줄 바로 아래 목록이 그대로 이어짐: ' + d.join(' | '))
  const r = inspectJob({ id: 19, description: d.join('\n'), source_text: post, pin: 'area', category: 'kinh_doanh', occupation_code: '3334', active: true })
  assert(r.items.find((i) => i.key === 'junk')!.ok, '검사기 예외 없이 빈 이름표 아님')
  // 아래가 목록이 아닌 제목 줄은 묶지 않는다(값 없는 이름표는 계속 검사기가 잡음)
  const e = buildDescriptionFromSources([{ name: 'source_text', text: 'Số điện thoại:\nThưởng tháng 13' }], {}).description
  const r2 = inspectJob({ id: 20, description: e, source_text: 'Số điện thoại:\nThưởng tháng 13', pin: 'area', category: 'x', occupation_code: '1', active: true })
  assert(!r2.items.find((i) => i.key === 'junk')!.ok, '아래가 목록이 아니면 계속 빈 이름표')
  console.log('jobDescriptionBuild.test.ts: 제목 줄+글머리 목록 한 덩어리 검사 통과')
}

// 2026-11-24 R #872(원문 재현 — 운영 공고 6337 원문 그대로): "VỊ TRÍ:"만 있는 줄도 모집 소개 줄이다(기존 규칙 hiring_intro_heading — "… ĐANG TUYỂN:"·"Vị trí tuyển dụng:"과 같은 종류).
// 규칙에 이 낱말이 없어 제목은 미분류 → AI 줄 칸이 제목을 업무 칸(01), 아래 직무 줄을 급여 칸(04)으로 나눠 업무 칸에 빈 이름표만 남았다(검사기 '빈 이름표' → 비공개 보류).
// 이제 제목과 아래 직무 줄이 규칙으로 같은 업무 칸에 들어가 AI 줄 칸이 가르지 못한다.
{
  const { lineKey } = await import('./aiClassifyGuard.ts')
  const { inspectJob } = await import('./jobInspect.ts')
  const post = 'MỲ CAY YAGAMI ĐANG TUYỂN NHÂN VIÊN \n VỊ TRÍ: \n 3 Nam & Nữ Phục Vụ : 7tr5~ 12tr \n 2 Nữ oder : 8tr~11tr + tip\n 1 Nam Làm Bếp : 8tr5 ~ 14tr\n 2 Cô Tạp Vụ : 7 - 8tr\n+500k phụ cấp\nHỖ TRỢ ĂN Ở ( phòng riêng,đầy đủ điều hòa nóng lạnh)\nĐịa chỉ : Lê Đức Thọ - Nam Từ Liêm - Hà Nội\nSdt: 0833.210.308'
  const ai = (section: '01' | '04' | '06') => ({ section, by: 'ai' as const })
  const lineKinds = {
    [lineKey('VỊ TRÍ:')]: ai('01'),
    [lineKey('3 Nam & Nữ Phục Vụ : 7tr5~ 12tr')]: ai('04'), [lineKey('2 Nữ oder : 8tr~11tr + tip')]: ai('04'),
    [lineKey('1 Nam Làm Bếp : 8tr5 ~ 14tr')]: ai('04'), [lineKey('2 Cô Tạp Vụ : 7 - 8tr')]: ai('04'), [lineKey('+500k phụ cấp')]: ai('04'),
    [lineKey('Sdt: 0833.210.308')]: ai('06'),
  }
  const d = buildDescriptionFromSources([{ name: 'source_text', text: post }], { lineKinds }).description.split('\n')
  const h = d.indexOf('VỊ TRÍ:')
  assert(h >= 0 && d[h + 1] === '3 Nam & Nữ Phục Vụ : 7tr5~ 12tr' && d[h + 2].startsWith('2 Nữ oder'), '제목 줄 바로 아래 직무 줄이 그대로 이어짐: ' + d.join(' | '))
  const r = inspectJob({ id: 21, description: d.join('\n'), source_text: post, pin: 'area', category: 'nha_hang', occupation_code: '5', active: true })
  assert(r.items.find((i) => i.key === 'junk')!.ok, '검사기 예외 없이 빈 이름표 아님: ' + JSON.stringify(r.items.find((i) => i.key === 'junk')))
  // Lee가 칸을 정한 줄은 그대로다
  const lee = buildDescriptionFromSources([{ name: 'source_text', text: post }], { lineKinds: { ...lineKinds, [lineKey('VỊ TRÍ:')]: { section: '01', by: 'lee' } } }).description.split('\n')
  assert(lee[lee.indexOf('VỊ TRÍ:') - 1] === 'Công việc', 'Lee가 정한 칸은 그대로: ' + lee.join(' | '))
  console.log('jobDescriptionBuild.test.ts: "VỊ TRÍ:" 제목 줄 + 글머리 없는 직무 줄(운영 6337 원문) 검사 통과')
}


// 2026-11-27 #701(#5368 bảo an): 같은 원문 안에서 낱말이 많이 겹치는 줄을 '중복'으로 빼면 이름표가 다른 원문 줄('HỒ SƠ NHẬN VIỆC: …')이 사라져 검사표가 원문 줄 빠짐으로 잡았다.
// 같은 원문 안의 줄은 글자가 같을 때만 중복. (홍보 줄은 검사 쪽 판별이 #1133으로 맞아 이미 일치 — 5342·5437)
{
  const build = (text: string) => buildDescriptionFromSources([{ name: 'source_text', text }], { title: 't', company: 'Joy Thái' })
  const b = build('Yêu cầu\nHồ sơ đơn giản: Sơ yếu lý lịch, CCCD công chứng, Giấy khám sức khỏe.\nHỒ SƠ NHẬN VIỆC: Sơ yếu lý lịch. CCCD công chứng. Giấy khám sức khỏe.\nPhục vụ bàn\nPhục vụ bàn\n#TuyenDung #ViecLam')
  assert(b.description.includes('HỒ SƠ NHẬN VIỆC'), '이름표가 다른 비슷한 줄은 남김(#5368)')
  assert(b.description.split('\n').filter((l) => l.trim() === 'Phục vụ bàn').length === 1 && !b.description.includes('#TuyenDung'), '같은 글자 반복·해시태그는 뺌')
  console.log('jobDescriptionBuild.test.ts: 같은 원문 안 비슷한 줄은 남김·같은 글자 반복만 뺌(#5368) 통과')
}

// 2026-12-14 #7780(합성 동등 원문, 가짜 번호): "Thời gian làm việc: … (xoay ca):" 이름표 아래 글머리 없는 교대 시간 줄이
// 앞 소제목(Yêu cầu) 칸으로 떨어져 이름표가 빈 채로 남았고, 검사표 junk(빈 이름표)가 공개를 막았다.
// '~:' 이름표 + 바로 아래 목록 줄(글머리·교대 시간)은 같은 칸에 원문 순서 그대로 남는다(keepListBlocks).
{
  const { inspectJob } = await import('./jobInspect.ts')
  const post = [
    'CỬA HÀNG RƯỢU & ĐẶC SẢN TỬU TIỂU NHỊ (酒小二) TUYỂN DỤNG NHÂN VIÊN BÁN HÀNG',
    ' Địa chỉ làm việc: 18 Đường Ngọc Hân Công Chúa, Phường Ninh Xá, TP. Bắc Ninh, Tỉnh Bắc Ninh',
    ' Vị trí tuyển dụng: Nhân viên nữ bán hàng / Nhân viên cửa hàng (số lượng: vài bạn)',
    ' Mô tả công việc',
    'Phụ trách bán hàng hằng ngày, trưng bày và sắp xếp rượu, thuốc lá, đồ uống và quà biếu trong cửa hàng.',
    'Đón tiếp khách hàng nhiệt tình, tư vấn và hỗ trợ khách chọn mua sản phẩm.',
    'Giữ gìn cửa hàng sạch sẽ, gọn gàng; thực hiện kiểm kê hàng hóa và quản lý tồn kho.',
    ' Yêu cầu ứng viên',
    'Nữ, độ tuổi từ 18 – 45 tuổi, sức khỏe tốt, ngoại hình gọn gàng, ưa nhìn.',
    'Biết nói tiếng Trung, trình độ từ HSK4 trở lên, giao tiếp cơ bản tốt, có tinh thần phục vụ khách hàng.',
    'Tính cách cởi mở, có trách nhiệm, làm việc cẩn thận.',
    'Không yêu cầu kinh nghiệm (ưu tiên ứng viên có kinh nghiệm làm bán lẻ hoặc ngành rượu, thuốc lá).',
    'Mong muốn gắn bó lâu dài, ổn định; ưu tiên các bạn ở gần khu vực cửa hàng.',
    ' Thời gian làm việc & Mức lương',
    'Mức lương: 12 – 14 triệu VNĐ / tháng',
    'Thời gian làm việc: 8 tiếng/ngày × 26 ngày/tháng (xoay ca):',
    'Ca sáng: 07:30 – 15:30',
    'Ca chiều tối: 15:00 – 23:00',
    ' Liên hệ ứng tuyển: 0912345678',
  ].join('\n')
  const r = buildDescriptionFromSources([{ name: 'source_text', text: post }], { phones: ['0912345678'] })
  const d = r.description.split('\n')
  const h = d.indexOf('Thời gian làm việc: 8 tiếng/ngày × 26 ngày/tháng (xoay ca):')
  assert(h >= 0 && d[h + 1] === 'Ca sáng: 07:30 – 15:30' && d[h + 2] === 'Ca chiều tối: 15:00 – 23:00', '근무시간 이름표 바로 아래 교대 줄이 원문 순서대로: ' + d.join(' | '))
  const req = d.slice(d.indexOf('Yêu cầu') + 1, d.indexOf('Thời gian làm việc'))
  assert(!req.some((l) => /^Ca /.test(l)), '교대 줄이 자격 칸(Yêu cầu)으로 떨어지지 않음: ' + req.join(' | '))
  // 소제목 줄(칸 제목으로 바뀜) 말고는 원문 줄이 모두 그대로 남는다
  for (const l of post.split('\n').map((x) => x.trim()).filter((x) => x && !headingOf(x))) assert(d.includes(l), '원문 줄 빠짐 없음: ' + l)
  const junk = inspectJob({ id: 7780, description: r.description, source_text: post, phones: ['0912345678'], pin: 'exact', category: 'ban_hang', occupation_code: '5', active: true }).items.find((i) => i.key === 'junk')!
  assert(junk.ok, '검사표 junk(빈 이름표) 통과: ' + JSON.stringify(junk))
  // 시간이 든 긴 설명 문장은 목록 줄이 아니다(이름표 아래로 끌려가지 않음)
  const s = buildDescriptionFromSources([{ name: 'source_text', text: 'Yêu cầu ứng viên\nThời gian: 8 tiếng/ngày (xoay ca):\nNữ, có thể làm ca 14h-22h khi cần, chăm chỉ.' }]).lines
  assert(s.find((l) => l.line.startsWith('Nữ'))!.key === '02', '시간이 든 설명 문장은 원래 칸: ' + JSON.stringify(s))
  console.log('jobDescriptionBuild.test.ts: 근무시간 이름표 + 교대 시간 줄 한 칸·원문 순서(#7780) 통과')
}
