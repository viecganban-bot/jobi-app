// 주소 읽기 한 곳(Lee 2026-11-07). 실제 공고 사례를 모두 여기 모은다 — 새 사례는 여기 추가하고 addressReader.ts를 고친다.
// (옛 페이스북 수집기 crawl_facebook.extract_district 시험 사례를 그대로 옮겼다.)
import { companyBranch, parkUnnamed, readAddress, readAddresses, readLocationText, readLocationTexts, readSiteAddresses } from './addressReader.ts'
function eq(a: string, b: string, name: string) { if (a !== b) throw new Error(`${name}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`) }

// 대표 2026-12-23: 어느 공단인지 안 적힌 주소만 true — 공단 이름·번지·동이 하나라도 있으면 false, 지역만 적힌 주소는 areaOnly 몫.
for (const [a, want] of [['KCN KCN - Bắc Ninh', true], ['KCN KCN – Bắc Ninh', true], ['KCN, TP. Bắc Ninh', true], ['Khu công nghiệp', true], ['KCN Thái Nguyên', true], ['KCN Yên Bình, Thái Nguyên', false], ['KCN Quế Võ 3', false], ['KCN Tiên Sơn – Bắc Ninh', false],
  ['KCN VSIP Bắc Ninh', false], ['Lô A2, KCN, Bắc Ninh', false], ['KCN, phường Nam Sơn, Bắc Ninh', false], ['Bắc Ninh', false], ['12 Trần Phú, Bắc Ninh', false], ['', false]] as [string, boolean][])
  eq(String(parkUnnamed(a)), String(want), `공단 이름 없는 주소: ${a}`)

const HIGHLANDS_5157 = `🎉 HIGHLANDS COFFEE TÌM ĐỒNG ĐỘI 🎉
📍 Khu vực làm việc: Highlands Coffee Mường Thanh Bắc Ninh
🏠 Địa điểm:  Số 395 Ngô Gia Tự, Phường Kinh Bắc, Tỉnh Bắc Ninh
🔎 Vị trí tuyển dụng:
• Nhân viên Bán hàng (Sales)  Fulltime- partime
• Nhân viên Pha chế (Barista) Fulltime- partime
💎 Quyền lợi:
• Thu nhập cạnh tranh, có hỗ trợ ăn ca khi làm ca 8 tiếng, ca gãy
📩 Cách nộp hồ sơ:
👉 Ibox hoặc liên hệ Mr Tuấn Minh: 0365102703
👉 Nộp trực tiếp CV tại cửa hàng: Highlands Coffee Mường Thanh Bắc Ninh- Số 395 Ngô Gia Tự, Phường Kinh Bắc, Tỉnh Bắc Ninh`

const NETCO_5599 = `NETCO POST TUYỂN DỤNG TÀI XẾ – BẮC NINH
KHÔNG CỌC – KHÔNG PHÍ TUYỂN DỤNG
THỬ VIỆC 01 THÁNG NHẬN 100% LƯƠNG
Ca ngày - ca đêm
Thu nhập: 13 – 15 triệu/tháng
📍 Tiểu KCN Ba Bên, Từ Sơn, Bắc Ninh
Yêu cầu: Nam, bằng lái hạng C, có kinh nghiệm 1 năm lái xe
ỨNG TUYỂN NGAY: 0585 812 600 – Hải Yến (Zalo)`

// ① 이름표 붙은 주소 줄(#5157): 번지 포함 그대로
eq(readAddress(HIGHLANDS_5157), 'Số 395 Ngô Gia Tự, Phường Kinh Bắc, Tỉnh Bắc Ninh', '#5157 labeled address line')
// ② 이름표 없는 주소 줄(#5599)
eq(readAddress(NETCO_5599), 'Tiểu KCN Ba Bên, Từ Sơn, Bắc Ninh', '#5599 unlabeled address line')
eq(readAddress('NETCO POST TUYỂN DỤNG TÀI XẾ – BẮC NINH\nLương 8 triệu, thưởng, Bắc Ninh'), '', 'title/salary lines are not addresses')
eq(readAddress('🏢 Làm việc tại: Lý Đạo Thành, Phường Kinh Bắc, Bắc Ninh'), 'Lý Đạo Thành, Phường Kinh Bắc, Bắc Ninh', 'other label prefix removed')
// ③ 조각: 베트남어 낱말 속 p는 위치가 아님(FUSHAN)
eq(readAddress('Làm ngồi, phòng thường\nđộ tuổi từ 18 đến 45\nđịa chỉ tại Vsip - Bắc Ninh'), '', 'plain p in Vietnamese words must not become location')
eq(readAddress('Cần tuyển phục vụ quán ăn\nZalo 0911111111'), '', 'no address text → empty')
// 조합 글자(NFD)로 적힌 글도 같게 읽음
eq(readAddress(HIGHLANDS_5157.normalize('NFD')), 'Số 395 Ngô Gia Tự, Phường Kinh Bắc, Tỉnh Bắc Ninh', 'combining marks')
// 위치 글자 = 원문 주소 + 그룹 지역(수집기가 원문에 이름이 있을 때만 넘김)
eq(readLocationText(NETCO_5599, 'Bắc Ninh'), 'Tiểu KCN Ba Bên, Từ Sơn, Bắc Ninh, Bắc Ninh', 'address + group region (같은 결합 방식)')
eq(readLocationText('Cần tuyển ở BẮC NINH', 'Bắc Ninh'), 'Bắc Ninh', 'region only')
console.log('addressReader: #5157 이름표 줄 · #5599 이름표 없는 줄 · 제목/급여 줄 제외 · 낱말 속 p 제외 통과')

// 2026-11-09 #560 시험 원문
eq(readAddress('TUYỂN NHÂN VIÊN PARTIME\nLương 30k-35k/h\nĐịa chỉ: Nhà hàng Seoseo Galbi\n213 Ngọc Hân Công Chúa, Phường Võ Cường, TP Bắc Ninh\nLiên hệ qua zalo'), '213 Ngọc Hân Công Chúa, Phường Võ Cường, TP Bắc Ninh', '#560-1 shop name on label, street on next line')
eq(readAddress('Địa chỉ: Nhà hàng Seoseo Galbi\nLiên hệ 0912345678'), 'Nhà hàng Seoseo Galbi', 'next line not an address keeps label value')
eq(readAddress('em cần tìm việc ở thành phố bắc ninh\n댓글\nAi đó\nĐịa chỉ: 99 Lý Thái Tổ, Bắc Ninh'), 'thành phố bắc ninh', '#560-5 comment address is not the post address')
eq(readAddress('Địa chỉ: KCN Yên Phong, Bắc Ninh\n2 ca xoay: 6h-14h và 14h-22h'), 'KCN Yên Phong, Bắc Ninh', 'Codex #616: working-hours line is not an address')
eq(readAddress('Địa chỉ: Nhà hàng Hoa Sen\n20 người, ca xoay'), 'Nhà hàng Hoa Sen', 'Codex #616: head-count line is not an address')
eq(readAddress('ĐỢT TUYỂN DỤNG NHÂN VIÊN TẠI JOLLIBEE TRẦN HƯNG ĐẠO TỚI ĐÂY\nDo nhu cầu kinh doanh, Cửa hàng Jollibee 393 Trần Hưng Đạo tuyển dụng nhân viên part time:\n Tuổi từ 18- 25.'), '393 Trần Hưng Đạo', '#633 house number + street after shop name')
eq(readAddress('CÔNG TY JMT KCN QUẾ VÕ 2\nTuyển 20 nam nữ\nLương 9tr'), 'KCN QUẾ VÕ 2', '#633 KCN name only in title line')
eq(readAddress('CÔNG TY JMT KCN QUẾ VÕ 2 TUYỂN 20 NAM NỮ\nLương 9tr'), 'KCN QUẾ VÕ 2', '#633 KCN name stops before TUYỂN')
eq(readAddress('Tuyển nhân viên\nLàm việc ở huyện Cần Giờ'), 'huyện Cần Giờ', 'Codex #663 district name with Cần kept')
eq(readAddress('Tuyển nhân viên phục vụ\nNhà hàng 5 Sao rất đẹp'), '', '#633 number in shop name without street is not an address')
eq(readAddress('Cửa hàng Jollibee 393 Trần Hưng Đạo tuyển nhân viên\nLàm tại phường Kinh Bắc'), '393 Trần Hưng Đạo, phường Kinh Bắc', '#633 shop street joins the other fragments (one fragment step)')
eq(readAddress('BẮC BLING ĐANG HOT – JOB CIRCLE K ĐANG CHỜ BẠN!\nBắc Ninh mình đã đủ Bling chưa? Nếu vẫn đang thiếu một chiếc job để tăng thu nhập thì ghé Circle K ngay thôi!\n CỬA HÀNG LÀM VIỆC:\nTầng 5 Tòa Phúc Lợi\nSố 02 đường Hồ Ngọc Lân\nSố 341 Nguyễn Cao\nSố 125 Trần Hưng Đạo, khu phố 4\n ỨNG TUYỂN NGAY: ***067 – Ms Thảo\nGửi thông tin: Họ tên – SĐT – Cửa hàng àm việc.').includes('\\n') ? 'newline' : 'one-line', 'one-line', '#633 fragments stay inside one line (Circle K store list)')
eq(readAddress('GOERTEK VIỆT NAM TUYỂN DỤNG LAO ĐỘNG\n Làm việc tại: Nam Sơn / Quế Võ 1 - Bắc Ninh\n Nam/Nữ từ 18 đến 48 tuổi\n Liên hệ: Zalo Hiền HR'), 'Nam Sơn / Quế Võ 1, Bắc Ninh', '#633 GOERTEK labeled value with spaced dash before province')
eq(readAddress('Mỳ Cay SaSin - Bắc Ninh\nCần người phục vụ'), '', '#633 unlabeled line with dash is not read as address')
console.log('addressReader: #560 cases passed')

// 2026-11-11 Lee: 매장 여러 곳(KRIK 2곳, MediaMart 4곳) — 첫 주소는 그대로, 다른 줄 매장 주소도 읽는다
const KRIK = 'KRIK TUYỂN DỤNG NHÂN VIÊN BÁN HÀNG PARTTIME\n- Thu nhập: 25-35k/h\n- Thời gian làm việc: 8h30-12h hoặc 18h-22h30\nĐịa chỉ: 152 Trần Hưng Đạo - Kinh Bắc - Bắc Ninh\n148 Trần Phú - Từ Sơn - Bắc Ninh\n Quan tâm ib Ms. Trang: 0886530131'
const ka = readAddresses(KRIK)
eq(ka[0], readAddress(KRIK), 'KRIK first = readAddress')
eq(ka.length + ' ' + ka[1], '2 148 Trần Phú, Từ Sơn, Bắc Ninh', 'KRIK second store')
const MEDIAMART = 'HỆ THỐNG SIÊU THỊ ĐIỆN MÁY MEDIAMART TUYỂN DỤNG – KHU VỰC BẮC NINH\nLàm việc tại các trung tâm:\n- CN Bắc Ninh: Số 37 Đường Lý Thái Tổ, P. Võ Cường, TP. Bắc Ninh\n- CN Từ Sơn: Đường Trần Phú, Phường Từ Sơn, Thành phố Bắc Ninh, Việt Nam\n- Quế Võ: Khu phố Mao Dộc, Phường Phương Liễu , Tỉnh Bắc Ninh, Việt Nam\n- Quốc lộ 38, Ngã tư Đông Côi, Phường Thuận Thành, Tỉnh Bắc Ninh, Việt Nam\nCác vị trí tuyển dụng:\n1. Quản lý giao hàng lắp đặt\nYêu cầu chung:\nNam/Nữ, từ 18 tuổi trở lên\nQuyền lợi:\nThu nhập hấp dẫn, từ 10–15 triệu/tháng tùy vị trí và năng lực\nLiên hệ ứng tuyển:\nMs. Hải Anh – ***126'
const ma = readAddresses(MEDIAMART)
eq(String(ma.length), '4', 'MediaMart 4 stores: ' + JSON.stringify(ma))
eq(ma[3], 'Quốc lộ 38, Ngã tư Đông Côi, Phường Thuận Thành, Tỉnh Bắc Ninh', 'MediaMart national-road store, Việt Nam removed')
// 한 곳만 있는 글은 그대로 1곳(같은 주소를 다른 줄에 다시 적어도 1곳)
eq(String(readAddresses(HIGHLANDS_5157).length), '1', '#5157 same store repeated in apply line stays 1')
eq(String(readAddresses(NETCO_5599).length), '1', '#5599 one place')
eq(JSON.stringify(readAddresses('Cần tuyển phục vụ quán ăn\nZalo 0911111111')), '[]', 'no address → []')
eq(JSON.stringify(readLocationTexts(KRIK, 'Bắc Ninh')), JSON.stringify(['152 Trần Hưng Đạo - Kinh Bắc - Bắc Ninh, Bắc Ninh', '148 Trần Phú, Từ Sơn, Bắc Ninh']), 'first store keeps old location text; other store with its province gets no extra region')
// Codex #697: 다른 성 지점은 그룹 지역을 붙이지 않는다 / 성 없는 매장 줄은 붙인다
const HN = 'Tuyển nhân viên\nĐịa chỉ: 152 Trần Hưng Đạo, Phường Kinh Bắc, Bắc Ninh\n148 Trần Phú, Phường Mộ Lao, Hà Nội'
eq(readLocationTexts(HN, 'Bắc Ninh')[1], '148 Trần Phú, Phường Mộ Lao, Hà Nội', 'Codex #697 other-province branch keeps its own province')
// Codex #697: 성 없는 매장 줄 목록은 동 조각을 이어 붙인 가짜 주소 대신 매장 줄 그대로(2곳 = 2곳)
const NOPROV = 'Tuyển nhân viên\nCN 1: 152 Trần Hưng Đạo, Phường Kinh Bắc\nCN 2: 148 Trần Phú, Phường Từ Sơn\nLiên hệ Zalo'
eq(JSON.stringify(readAddresses(NOPROV)), JSON.stringify(['152 Trần Hưng Đạo, Phường Kinh Bắc', '148 Trần Phú, Phường Từ Sơn']), 'Codex #697 no synthetic fragment store')
eq(readAddresses('Địa chỉ: 12 Trần Phú, Phường Từ Sơn, Bắc Ninh\n112 Trần Phú, Phường Từ Sơn, Bắc Ninh').length + '', '2', 'Codex #697 12 vs 112 are different stores')
eq(JSON.stringify(readLocationTexts(NOPROV, 'Bắc Ninh')), JSON.stringify(['152 Trần Hưng Đạo, Phường Kinh Bắc, Bắc Ninh', '148 Trần Phú, Phường Từ Sơn, Bắc Ninh']), 'stores without province get the group region')
eq(readLocationTexts(NETCO_5599, 'Bắc Ninh')[0], readLocationText(NETCO_5599, 'Bắc Ninh'), 'first location text unchanged')
console.log('addressReader: 매장 여러 곳(KRIK·MediaMart) 통과')

// 2026-11-29 실제 공고(vieclam24h 박닌 검색 시험): 같은 공장 주소에 모집지역 라벨 꼬리만 다른 줄이 5개 — 서로 다른 매장 5곳으로 읽혀 위치 확인이 다른 성의 읍·면까지 5번 물었다.
const LABELS = [
  'Công Nhân Đứng Máy', 'Công Ty TNHH ABC (Bắc Ninh)', 'Địa điểm làm việc',
  'Bắc Ninh:Số 1, đường 11, Khu đô thị & Dịch vụ VSIP Bắc Ninh, phường Từ Sơn, tỉnh Bắc Ninh, Xã Bắc Lũng (Huyện Lục Nam, Bắc Giang cũ)',
  'Hà Nội:Số 1, đường 11, Khu đô thị & Dịch vụ VSIP Bắc Ninh, phường Từ Sơn, tỉnh Bắc Ninh, Phường Cầu Giấy (Quận Cầu Giấy, Hà Nội cũ)',
  'Lạng Sơn:Số 1, đường 11, Khu đô thị & Dịch vụ VSIP Bắc Ninh, phường Từ Sơn, tỉnh Bắc Ninh, Xã Ba Sơn (Huyện Cao Lộc, Lạng Sơn cũ)',
  'Bắc Ninh:Số 1, đường 11, Khu đô thị & Dịch vụ VSIP Bắc Ninh, phường Từ Sơn, tỉnh Bắc Ninh, Phường Bắc Giang (Thành phố Bắc Giang | Huyện Yên Dũng, Bắc Giang cũ)',
].join('\n')
const CORE = 'Số 1, đường 11, Khu đô thị & Dịch vụ VSIP Bắc Ninh, phường Từ Sơn, tỉnh Bắc Ninh'
eq(JSON.stringify(readAddresses(LABELS)), JSON.stringify([CORE]), '모집지역 라벨 꼬리만 다른 같은 주소는 한 곳(꼬리 뺀 주소)')
eq(readAddress(LABELS), CORE, '첫 주소도 조각을 이은 가짜 주소가 아니라 합친 주소')
// 서로 다른 주소의 실제 동 이름(옛 구 표기)은 그대로 둔다 — 라벨은 같은 앞부분 줄이 2곳 이상일 때만 뗀다
const TWO = 'Địa điểm làm việc\nBình Dương:45 Trần Mai Ninh, Phường Tân Bình (Quận Tân Bình, Hà Nội cũ)\nTP.HCM:12 Lê Lợi, Phường Bến Nghé (Quận 1 cũ)'
eq(JSON.stringify(readAddresses(TWO)), JSON.stringify(['45 Trần Mai Ninh, Phường Tân Bình (Quận Tân Bình, Hà Nội cũ)', '12 Lê Lợi, Phường Bến Nghé (Quận 1 cũ)']), '다른 주소의 동 이름은 그대로')
console.log('addressReader: 모집지역 라벨만 다른 같은 주소 한 곳 통과')
// 사이트 근무지 칸 주소(#1389 C — 크롤러의 파이썬 꼬리 규칙을 지우고 이 한 곳으로): 수집기가 합친 줄로 표시한 것(label_merged)만 꼬리를 뗀다.
const tailed = LABELS.split('\n').slice(3).map((l) => l.slice(l.indexOf(':') + 1))
eq(JSON.stringify(readSiteAddresses(tailed, tailed.map(() => true))), JSON.stringify(tailed.map(() => CORE)), '합쳐진 근무구역 줄들은 모두 같은 주소(순서·개수 그대로)')
eq(JSON.stringify(readSiteAddresses([tailed[2]], [true])), JSON.stringify([CORE]), '보류함의 합친 줄(표시 있음) 하나는 꼬리를 뗀다')
eq(JSON.stringify(readSiteAddresses([tailed[2]])), JSON.stringify([tailed[2]]), '합친 표시가 없으면 원문 그대로')
const single = '45 Trần Mai Ninh, Phường Tân Bình (Quận Tân Bình, Hà Nội cũ)'
eq(JSON.stringify(readSiteAddresses([single], [false])), JSON.stringify([single]), '줄 하나뿐인 주소의 실제 옛 구 이름은 그대로(정상 공고 그대로)')
eq(JSON.stringify(readSiteAddresses(['12 Lê Lợi, Phường Bến Nghé, Quận 1', CORE])), JSON.stringify(['12 Lê Lợi, Phường Bến Nghé, Quận 1', CORE]), '꼬리 없는 주소는 그대로')
// 2026-12-02 실제 수집분(vieclam24h 보관 자료): 같은 앞부분 + 서로 다른 동 라벨 5줄이 따로 된 근무지 줄 — 동 이름이 유일한 위치라 떼지 않는다(정상 공고 누락 방지)
const STORES = ['Phường Yên Dũng (Thành phố Bắc Giang | Huyện Yên Dũng, Bắc Giang cũ)', 'Phường Việt Yên (Huyện Việt Yên, Bắc Giang cũ)', 'Xã Lạng Giang (Huyện Lạng Giang, Bắc Giang cũ)']
  .map((t) => `Cửa hàng xe máy, xe điện trong toàn tỉnh, ${t}`)
eq(JSON.stringify(readSiteAddresses(STORES, STORES.map(() => false))), JSON.stringify(STORES), '따로 된 근무지 줄(합친 표시 없음)의 동 라벨은 그대로')
console.log('addressReader: 사이트 근무지 칸 주소 읽기(readSiteAddresses) 통과')

// 2단계(Lee 2026-12-06): 구직자에게 '여기로 오라'고 한 곳 — 근무지 이름표 → 없으면 면접 장소. 본사·연락처 줄은 아님. 찾아갈 곳 이름.
{
  const { readAddress: ra, readSiteAddresses: rs, visitPlaceName: vp } = await import('./addressReader.ts')
  // 면접 장소만 있는 공고
  eq(ra('Tuyển nhân viên kho\nPhỏng vấn tại: Số 12 Lý Thái Tổ, Phường Suối Hoa, Bắc Ninh\nLiên hệ 0900000000'), 'Số 12 Lý Thái Tổ, Phường Suối Hoa, Bắc Ninh', 'interview place when no workplace label')
  eq(ra('Phỏng vấn trực tiếp tại công ty\nĐịa điểm làm việc: KCN Quế Võ, Bắc Ninh'), 'KCN Quế Võ, Bắc Ninh', 'workplace label beats interview sentence')
  // 본사(trụ sở)·연락처 줄은 찾아갈 곳이 아니다 — 본사와 근무지가 다른 공고
  eq(ra('Địa chỉ trụ sở: Lô 18, KCN VSIP II, Bình Dương\nĐịa điểm làm việc: Lô CN5, KCN Yên Phong, Bắc Ninh'), 'Lô CN5, KCN Yên Phong, Bắc Ninh', 'head office line skipped')
  // 근무지 이름표 줄이 둘이고 뒤 줄이 같은 곳을 빠짐없이 적음 → 뒤 줄
  eq(ra('Địa điểm: Mappletree, KCN VSIP, Bắc Ninh\nĐịa điểm làm việc: Kho Maersk, Mappletree, KCN VSIP, Bắc Ninh'), 'Kho Maersk, Mappletree, KCN VSIP, Bắc Ninh', 'fuller same-place label line')
  // 사이트 칸: 다른 번지(숫자 낱말이 더 있음)는 같은 곳이 아니다 — 칸 그대로
  eq(rs(['Lô CN5, KCN Yên Phong, Bắc Ninh'], [], 'Địa điểm làm việc: Lô CN5, Nhà xưởng 2, KCN Yên Phong, Bắc Ninh')[0], 'Lô CN5, KCN Yên Phong, Bắc Ninh', 'extra number word means another place')
  eq(rs(['Bắc Ninh'], [], 'Địa điểm làm việc: Lô CN5, KCN Yên Phong, Bắc Ninh')[0], 'Lô CN5, KCN Yên Phong, Bắc Ninh', 'province-only site row takes the workplace line')
  // 찾아갈 곳 이름
  eq(vp('Kho Maersk, Mappletree, Đường Số 6, KCN VSIP'), 'Maersk', 'warehouse name')
  eq(vp('Nhà máy Samsung, KCN Yên Phong, Bắc Ninh'), 'Samsung', 'factory name')
  eq(vp('Kho số 3, KCN Quế Võ'), '', 'kind word + number is not a name')
  eq(vp('Đường Số 6, KCN VSIP'), '', 'no kind word → no name')
  // 2026-12-15 Muaban(코카콜라 영업 모집): 유통 거점(NPP·nhà phân phối) 이름도 찾아갈 곳 이름, 줄표 뒤 근처 표지는 이름이 아니다
  eq(vp('NPP Minh Đức - Gần cầu Ngà, Thành phố Bắc Ninh'), 'Minh Đức', 'distributor (NPP) name, landmark after dash dropped')
  eq(vp('NPP Minh Đức – gần cầu Ngà, TP. Bắc Ninh'), 'Minh Đức', 'distributor name, en dash')
  eq(vp('Nhà phân phối Hoàng Long, Phường Võ Cường, Bắc Ninh'), 'Hoàng Long', 'distributor full word')
  eq(vp('Kho Maersk - Cổng số 2, KCN VSIP'), 'Maersk', 'gate note after dash is not part of the name')
  eq(vp('NPP Đường 5, Bắc Ninh'), '', 'distributor word + street is not a name')
  console.log('addressReader: 2단계 찾아갈 곳(근무지 → 면접 장소)·본사 제외·찾아갈 곳 이름 통과')
}

// 같은 곳 비교 원칙(Lee 2026-12-08): 표기 변형(행정단위 낱말·약칭·성조 없는 글·이모지)은 같은 곳, 실제 지역·번지·lô·공단 차이는 다른 곳.
// 사례표(addressSamePlace.cases.json) — 파이썬 쪽 같은 비교(옛 크롤러 입구)는 #1503 8단계에서 없앴다(받는 곳이 이 함수 한 곳을 쓴다).
{
  const fsModule = 'node:fs' // 기존 시험(adminJobDraft.test.ts)과 같은 방식 — tsc가 node 모듈 형식을 보지 않게
  const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync: (path: URL, enc: string) => string }
  const { samePlace: sp, coversAddress: cv } = await import('./addressReader.ts')
  const cases = JSON.parse(readFileSync(new URL('./addressSamePlace.cases.json', import.meta.url), 'utf8')) as [string, string, boolean, string][]
  for (const [a, b, same, why] of cases) {
    if (sp(a, b) !== same || sp(b, a) !== same) throw new Error(`같은 곳 비교(${why}): ${a} | ${b} → 기대 ${same}`)
  }
  // 사이트 칸이 지역 표기이고 본문 근무지 줄이 같은 곳을 더 자세히 적었으면 본문 줄(단위 낱말만 다른 경우 포함). 다른 곳을 적었으면 칸 그대로.
  const body = '- Địa điểm: Kho hàng A, Cụm CN Xuân Lâm, Song Liễu, Thuận Thành, Bắc Ninh 📍\n- Lương: 10 triệu'
  eq(JSON.stringify(readSiteAddresses(['Huyện Thuận Thành, Bắc Ninh'], [false], body)), JSON.stringify(['Kho hàng A, Cụm CN Xuân Lâm, Song Liễu, Thuận Thành, Bắc Ninh']), '지역 표기 칸 → 같은 곳을 자세히 적은 본문 줄(끝 이모지 뗌)')
  eq(JSON.stringify(readSiteAddresses(['Huyện Yên Phong, Bắc Ninh'], [false], body)), JSON.stringify(['Huyện Yên Phong, Bắc Ninh']), '다른 구·군을 적은 본문 줄은 칸 그대로')
  // 한 방향 비교(coversAddress, 처리 엔진): 같은 사례표에서 같은 곳이면 둘 중 한 방향은 담고, 다른 곳이면 어느 방향도 담지 않는다.
  for (const [a, b, same, why] of cases) {
    if ((cv(a, b) || cv(b, a)) !== same) throw new Error(`한 방향 비교(${why}): ${a} | ${b} → 기대 ${same}`)
  }
  // 한 방향(빠짐없이 적었는가): 2026-12-05 LF — 사이트 칸이 창고 이름을 빠뜨렸을 때 본문 줄이 칸을 대신한다(크롤러 입구 _covers_place와 같은 판정, 처리 엔진이 씀)
  eq(String(cv('Kho LF, Lô 5 KCN Quế Võ, Bắc Ninh', 'Lô 5 KCN Quế Võ, Bắc Ninh')), 'true', '본문 줄이 사이트 칸을 빠짐없이 덮음')
  eq(String(cv('Lô 5 KCN Quế Võ, Bắc Ninh', 'Kho LF, Lô 5 KCN Quế Võ, Bắc Ninh')), 'false', '짧은 쪽은 긴 쪽을 덮지 못함')
  eq(String(cv('Lô 6 KCN Quế Võ, Bắc Ninh', 'Lô 5 KCN Quế Võ, Bắc Ninh')), 'false', '번호가 다르면 다른 곳')
  console.log('addressReader: 같은 곳 비교 원칙(표기 변형은 같게·실제 차이는 다르게) 통과')
}

// 2026-12-09 #1421 후속 — 사이트 주소 칸·글 머리 지역 줄·본문 주소를 모두 읽어 실제 근무지만 개별 판정 대상으로(Muaban 실제 원문 4건, 기대값은 원문과 확정 규정에서 정함).
// 사례표(addressWorkplaces.cases.json) — 종단간 시험(api/auto-location-runtime.test.ts)도 읽는다.
{
  const fsModule = 'node:fs'
  const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync: (path: URL, enc: string) => string }
  const { readWorkplaces: rw, areaOnly: ao } = await import('./addressReader.ts')
  const cases = JSON.parse(readFileSync(new URL('./addressWorkplaces.cases.json', import.meta.url), 'utf8')) as { name: string; site_address: string; source_text: string; workplaces: string[]; why: string }[]
  for (const c of cases) {
    const got = rw(c.source_text, [c.site_address], [false])
    if (JSON.stringify(got.addresses) !== JSON.stringify(c.workplaces) || 'overflow' in got) throw new Error(`${c.name}: ${JSON.stringify(got)} ≠ ${JSON.stringify(c.workplaces)} (${c.why})`)
    // 사이트 칸이 없는 소스(Facebook)도 같은 원문이면 같은 근무지(칸 유무가 결과를 바꾸지 않는다)
    const noSite = rw(c.source_text, [], [])
    if (JSON.stringify(noSite.addresses) !== JSON.stringify(c.workplaces)) throw new Error(`${c.name}: 사이트 칸 없음 ${JSON.stringify(noSite.addresses)}`)
  }
  if (!ao('TP. Bắc Ninh, Bắc Ninh') || !ao('Huyện Thuận Thành, Bắc Ninh') || ao('Ninh Xá, TP. Bắc Ninh') || ao('393 Trần Hưng Đạo, P. Võ Cường')) throw new Error('areaOnly')
  const eq2 = (a: unknown, b: unknown, name: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${name}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`) }
  // 사이트 칸이 구체적이어도 본문의 다른 실제 근무지는 따로(지점별 독립 공고) — 합치지 않는다
  eq2(rw('Cửa hàng A\nĐịa điểm làm việc: 5 Lê Lợi, Phường Ninh Xá, Bắc Ninh\n- 12 Trần Phú, Từ Sơn, Bắc Ninh', ['1 Hai Bà Trưng, Phường Võ Cường, Bắc Ninh'], [false]).addresses,
    ['1 Hai Bà Trưng, Phường Võ Cường, Bắc Ninh', '5 Lê Lợi, Phường Ninh Xá, Bắc Ninh', '12 Trần Phú, Từ Sơn, Bắc Ninh'], 'site concrete + other body workplaces stay separate')
  // 같은 곳이면 빠진 정보가 없는 쪽 한 곳(사이트 칸이 번지를 빠뜨림)
  eq2(rw('Địa điểm: 5 Lê Lợi, Phường Ninh Xá, Bắc Ninh', ['Phường Ninh Xá, Bắc Ninh'], [false]).addresses, ['5 Lê Lợi, Phường Ninh Xá, Bắc Ninh'], 'same place → fuller')
  // 본사·대표 사무소 줄은 근무지가 아니다
  eq2(rw('Trụ sở chính: 12 Láng Hạ, Hà Nội\nĐịa điểm làm việc: 5 Lê Lợi, Phường Ninh Xá, Bắc Ninh', ['5 Lê Lợi, Phường Ninh Xá, Bắc Ninh'], [false]).addresses, ['5 Lê Lợi, Phường Ninh Xá, Bắc Ninh'], 'head office excluded')
  // 사이트 칸이 이미 여러 줄인 기존 다중 근무지 공고는 그대로(본문을 더하지 않음)
  eq2(rw('Địa điểm: 9 X, Bắc Ninh', ['1 A, Bắc Ninh', '2 B, Bắc Ninh'], [false, false]).addresses, ['1 A, Bắc Ninh', '2 B, Bắc Ninh'], 'multi-site rows unchanged')
  // 매장 수 상한 없음(2026-12-14): 6곳 모두 근무지로 돌려준다
  const six = ['1', '2', '3', '4', '5', '6'].map((n) => `- ${n}0 Trần Phú – P. Kinh Bắc`).join('\n')
  const over = rw(`Cửa hàng B tuyển\n📍 6 cửa hàng:\n${six}`, [], [])
  if (over.addresses.length !== 6 || !over.addresses[5]!.startsWith('60 Trần Phú') || 'overflow' in over) throw new Error('six ' + JSON.stringify(over))
  eq(over.addresses.join(' | '), ['1', '2', '3', '4', '5', '6'].map((n) => `${n}0 Trần Phú, P. Kinh Bắc`).join(' | '), 'six stores, none dropped')
  // 나열 표지가 없는 평범한 주소는 쪼개지 않는다(여러 칸 주소·동 이름 나열)
  eq2(rw('Địa chỉ: Phường A, Phường B và Phường C, Hà Nội', [], []).addresses, ['Phường A, Phường B và Phường C, Hà Nội'], 'admin names are one address')
  console.log('addressReader: 근무지 목록(사이트 칸·글 머리·본문 통합, 실제 Muaban 사례표)·본사 제외·매장 수 상한 없음 통과')
}

// 2026-12-10 Muaban 71431512(실행 48559603076): 소제목만 있는 "Địa điểm:" 다음 줄("- Nhà phân phối: …")은 주소가 아니다 — 같은 줄에 값이 있는 "- Địa chỉ:" 줄이 근무지
eq(readAddress('Tuyển NV bán hàng\nĐịa điểm:\n- Nhà phân phối: công ty / đơn vị phân phối\n- Địa chỉ: Làng Giang, Phương Liễu, Quế Võ, Bắc Ninh\n- Tuyến bán hàng: Quế Võ 1 – Quế Võ 3'),
  'Làng Giang, Phương Liễu, Quế Võ, Bắc Ninh', '71431512 same-line labeled address beats heading next line')

// 2026-12-09 #1421 후속 — 실제 Muaban 원문 사례(Vinamilk 71404059, Coca-Cola 71428592): 머리말 "Làm việc tại" 제거·지역만 줄은 근무지가 아님
{
  const { readWorkplaces: rwp } = await import('./addressReader.ts')
  const vina = rwp('Nhân viên bán hàng Vinamilk\nLàm việc tại Ninh Xá, TP. Bắc Ninh\nLiên hệ: 0900.000.000', ['TP. Bắc Ninh, Bắc Ninh'], [false])
  eq(vina.addresses[0] ?? '', 'Ninh Xá, TP. Bắc Ninh', 'Vinamilk: 머리말 제거·Ninh Xá 반영')
  const coca = rwp('Tuyển nhân viên Coca-Cola\nLiên hệ: 0900.000.000', ['TP. Bắc Ninh, Bắc Ninh'], [false])
  eq(coca.addresses.join('|'), 'TP. Bắc Ninh, Bắc Ninh', 'Coca-Cola: 근무지 정보 없으면 사이트 칸 그대로')
}

// 회사 코드표의 지점 값(대표 2026-12-12): #7687·#7691 — 회사 이름이 "ANTA"뿐인 두 매장 공고가 빈 지점 값 하나(지점 번호 2220)로 묶였다.
// 회사 이름에 지점명이 없으면 지점 주소가 지점 값이다(매장마다 다른 값). 지점명이 있으면 예전 그대로, 지역만 적힌 주소는 지점이 아니다.
{
  const vincom = companyBranch('ANTA', 'L1 TTTM Vincom Bắc Ninh'), street = companyBranch('ANTA', '255 Nguyễn Gia Thiều, Tiền An, Kinh Bắc, Bắc Ninh')
  eq(vincom, 'l1 tttm vincom bac ninh', 'ANTA Vincom: 지점 주소가 지점 값')
  eq(street, '255 nguyen gia thieu', 'ANTA Nguyễn Gia Thiều: 지점 주소의 자리(번지+거리)가 지점 값(대표 2026-12-18)')
  eq(String(vincom !== street), 'true', '같은 회사의 두 매장은 지점 값이 다르다')
  eq(companyBranch('ANTA', '255  NGUYỄN GIA THIỀU - Tiền An, Kinh Bắc, Bắc Ninh'), street, '표기(대소문자·기호·띄어쓰기)만 다른 같은 주소는 같은 지점 값')
  eq(companyBranch('Highlands Coffee Mường Thanh Bắc Ninh', '12 Lý Thái Tổ, Bắc Ninh'), 'muong thanh bac ninh', '회사 이름에 지점명이 있으면 그 지점명 그대로(주소로 바꾸지 않음)')
  eq(companyBranch('ANTA', 'Bắc Ninh'), '', '지역만 적힌 주소는 지점이 아니다(성)')
  eq(companyBranch('ANTA', 'Huyện Thuận Thành, Bắc Ninh'), '', '지역만 적힌 주소는 지점이 아니다(군, 성)')
  eq(companyBranch('ANTA', ''), '', '주소가 없으면 빈 값')
  eq(companyBranch('', '12 Lý Thái Tổ, Bắc Ninh'), '12 ly thai to', '회사 이름이 없어도(번호가 곧 회사) 지점 주소의 자리가 지점 값')
  // 대표 2026-12-18 최신 공고 우선 중복 판정 3: 같은 자리를 다르게 적은 주소는 같은 지점 값, 이웃 번지·다른 로트는 다른 값
  eq(companyBranch('JOYTHAI', '100 Huyền Quang, P.Kinh Bắc, TP. Bắc Ninh'), companyBranch('JOY THÁI', '100 Huyền Quang, Kinh Bắc, Bắc Ninh'), 'JoyThai: 행정구역 표기만 다른 같은 번지·거리 = 같은 지점')
  eq(companyBranch('JOYTHAI', '100 Huyền Quang, Kinh Bắc, Bắc Ninh'), '100 huyen quang', 'JoyThai 지점 값 = 번지+거리')
  eq(String(companyBranch('ANTA', '102 Huyền Quang, Kinh Bắc, Bắc Ninh') !== companyBranch('ANTA', '100 Huyền Quang, Kinh Bắc, Bắc Ninh')), 'true', '이웃 번지는 다른 지점')
  eq(companyBranch('Hojeong', 'Lô A1, KCN Quế Võ, Bắc Ninh'), 'lo a1 que vo', '로트+공단 = 지점 값')
  eq(String(companyBranch('Hojeong', 'Lô A2, KCN Quế Võ, Bắc Ninh') !== companyBranch('Hojeong', 'Lô A1, KCN Quế Võ, Bắc Ninh')), 'true', '같은 공단의 다른 로트는 다른 지점')
  eq(companyBranch('Hojeong', 'KCN Quế Võ, Bắc Ninh'), 'kcn que vo bac ninh', '로트 없는 공단 이름뿐 = 예전처럼 주소 글자(자리 미확인)')
}
