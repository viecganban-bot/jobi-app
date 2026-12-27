// 수집 첫 단계 = 위치 확인(Lee 2026-11-06). 지도와 같은 resolver 결과 → 찾을 수 있음/없음.
import { agencyByPhone, aiAddressesInSource, findableWithoutCompany, precheckCompany, precheckJob, precheckLocationText, precheckVerdict } from './locationPrecheck.ts'
import { resolveAutoLocation } from './autoLocationResolver.ts'
function assert(ok: boolean, name: string) { if (!ok) throw new Error(name) }
const v = (d: object) => precheckVerdict(d as never)
assert(v({ kind: 'exact', lat: 21, lng: 106, source: 'VietMap x' }).findable, 'exact address → findable')
assert(v({ kind: 'gate', lat: 21, lng: 106, source: 'OSM y' }).findable, 'park gate → findable')
assert(v({ kind: 'exact', lat: 21, lng: 106, source: 'Google ChIJabc (company)' }).findable, 'Google company place (adopted as exact, Lee 2026-11-23) → findable')
assert(v({ kind: 'exact', lat: 21, lng: 106, source: 'Goong g9 (company)' }).findable, 'Goong company place (adopted as exact) → findable')
assert(!v({ kind: 'area', lat: 21, lng: 106, source: 'Google ChIJabc (company)' }).findable, 'old area-kind Google company decision is no longer a pin source')
assert(!v({ kind: 'area', lat: 21, lng: 106, source: 'Original administrative area province:bac ninh' }).findable, 'province center → not findable')
assert(!v({ kind: 'area', lat: 21, lng: 106, source: 'OSM park center' }).findable, 'park/ward center → not findable')
assert(v({ kind: 'area', lat: 21, lng: 106, source: 'Original administrative area province:bac ninh', evidence: 'x\nadministrative_boundary:mismatch' }).reason === 'outside_original_province', 'outside province reason')
assert(!v({ kind: 'unresolved' }).findable, 'unresolved → not findable')
assert(precheckJob({ company: 'A' }) === null, 'no location text → null')
assert(precheckJob({ company: 'A', location: 'Bắc Ninh', addresses: ['', 5, 'KCN Yên Phong, Bắc Ninh'] })?.targets[0].address === 'KCN Yên Phong, Bắc Ninh', 'addresses cleaned')

// 실제 resolver로: Google이 회사를 알면 찾음, 성 대략 위치뿐이면 못 찾음
const noop = { async cached() { return null }, async cache() {}, async reserve() { return true }, async request() { return [] } }
const job = precheckJob({ company: 'NEW TEAM ROBOTICS VIETNAM', location: 'Bắc Ninh', addresses: ['NX 2-2, lô CN1-2 và CN1-3, KCN Yên Phong (khu mở rộng), xã Yên Trung, Bắc Ninh'] })!
const found = await resolveAutoLocation(job, { ...noop, async goong() { return { predictions: [] } },
  async google() { return { places: [{ id: 'nt1', displayName: { text: 'CÔNG TY TNHH NEW TEAMROBOTICS VIETNAM' }, formattedAddress: 'KCN Yên Phong, Bắc Ninh', location: { latitude: 21.22944, longitude: 106.00377 } }] } },
  async withinAdministrativeArea() { return true } })
assert(precheckVerdict(found).findable, 'Google knows the company → collect: ' + JSON.stringify(found))
const vague = precheckJob({ company: 'Cty ABC', location: 'Bắc Ninh' })!
const none = await resolveAutoLocation(vague, { ...noop, async goong() { return { predictions: [] } }, async google() { return { places: [] } },})
assert(!precheckVerdict(none).findable, 'only province → do not collect: ' + JSON.stringify(none))
console.log('locationPrecheck: findable verdicts and real resolver cases passed')

// 2026-11-07 주소 읽기 한 곳: 주소 칸이 없으면 원문에서 읽은 주소 + 그룹 지역, 주소 칸이 있으면 그 칸(원문은 읽지 않음)
const netco = 'NETCO POST TUYỂN DỤNG TÀI XẾ – BẮC NINH\nThu nhập: 13 – 15 triệu/tháng\n📍 Tiểu KCN Ba Bên, Từ Sơn, Bắc Ninh'
assert(precheckJob({ company: 'NETCO', location: 'Bắc Ninh', source_text: netco })?.location === 'Tiểu KCN Ba Bên, Từ Sơn, Bắc Ninh', 'source text address read for precheck')
assert(precheckJob({ company: 'NETCO', location: '', source_text: netco })?.targets[0].address === 'Tiểu KCN Ba Bên, Từ Sơn, Bắc Ninh', 'read address becomes the checked target')
// 11-07 '사이트 칸 먼저' 폐기(Lee 2026-12-06): 본문 근무지 이름표 줄이 사이트 칸과 다른 곳이면 칸 그대로(이름표 없는 줄은 칸을 바꾸지 않음)
assert(precheckJob({ company: 'A', location: 'Bắc Ninh', addresses: ['KCN Quế Võ, Bắc Ninh'], source_text: netco })?.targets[0].address === 'KCN Quế Võ, Bắc Ninh', 'site row kept when body names another place')
// 같은 곳을 빠짐없이 적은 본문 근무지 줄이 있으면 그 줄(2026-12-05 LF: 사이트 칸이 창고 이름 'Maersk'를 빠뜨림, 연락처 칸 끝 본사 주소는 아님)
{
  const lf = '* Địa điểm làm việc: Kho Maersk, Mappletree, Đường Số 6, KCN VSIP, Phù Chẩn, Thành phố Từ Sơn, Bắc Ninh\nThông tin liên hệ Tên liên hệ: Bộ phận Nhân sự 0900000000 Lô số 18 L1-2, Đường số 3, KCN VSIP II, Bình Dương'
  const j = precheckJob({ company: 'CÔNG TY TNHH LF LOGISTICS (VIỆT NAM)', location: 'Kho Mappletree, Đường Số 6, KCN VSIP, Phù Chẩn, Từ Sơn, Bắc Ninh', addresses: ['Kho Mappletree, Đường Số 6, KCN VSIP, Phù Chẩn, Từ Sơn, Bắc Ninh'], source_text: lf })!
  assert(j.targets.length === 1 && j.targets[0].address === 'Kho Maersk, Mappletree, Đường Số 6, KCN VSIP, Phù Chẩn, Thành phố Từ Sơn, Bắc Ninh', 'fuller body workplace line replaces site row')
}
assert(precheckLocationText({ location: 'Bắc Ninh', source_text: 'Cần tuyển phục vụ' }) === 'Bắc Ninh', 'no address in text → region only')

// 2026-11-07 회사 이름 규정: 사이트 칸 → 원문 → 포스터. 페이스북 기본값은 이름이 아님
assert(precheckCompany({ company: 'NEW TEAM ROBOTICS VIETNAM', source_text: 'x' }).from === 'site', 'site company field wins')
assert(precheckCompany({ company: 'Nhà tuyển dụng Facebook', source_text: 'CTY BÁNH KẸO HỮU NGHỊ – TUYỂN LIÊN TỤC' }).name === 'CTY BÁNH KẸO HỮU NGHỊ', 'facebook fallback → read text')
// 채용사이트 헤드헌팅 대행 공고의 자리 이름(실행 47109906414 CareerLink 4건): 회사로 쓰지 않음 → 원문에 회사가 없으면 '' (수집 안 함), 있으면 원문 판정
assert(precheckCompany({ company: "CareerLink's Client", source_text: 'Mô tả công việc: Vận hành máy CNC tại KCN VSIP Bắc Ninh.' }).name === '', "site placeholder client → no company")
assert(precheckCompany({ company: 'CareerLink’s Client', source_text: 'CTY BÁNH KẸO HỮU NGHỊ – TUYỂN LIÊN TỤC' }).name === 'CTY BÁNH KẸO HỮU NGHỊ', 'site placeholder client → read text')
// AI가 회사 이름이 없다고 답한 공단 공장 글(대표 2026-12-24): 규칙이 이름을 대신 지어 붙이지 않는다
assert(precheckCompany({ no_company: true, source_text: 'CTY BÁNH KẸO HỮU NGHỊ – TUYỂN LIÊN TỤC' }).name === '', 'AI said no company → rules do not invent one')
// 회사 이름이 없어도 받는 근무지(대표 2026-12-26, 2026-12-26 Facebook 실제 글 4건): 번지·길 이름이 있으면 받고, 지역뿐이거나 없으면 예전 그대로
for (const a of ['174 Hoàng Hoa Thám, Võ Cường, Bắc Ninh', 'Điện Máy Xanh – 33 Lý Thái Tổ, Bắc Ninh']) assert(findableWithoutCompany(a, false), `street address: ${a}`)
for (const a of ['TP Bắc Ninh', 'KCN Thái Nguyên', 'KCN Quang Châu, Bắc Giang', '']) assert(!findableWithoutCompany(a, false), `not findable: ${a}`)
assert(findableWithoutCompany('KCN Quang Châu, Bắc Giang', true) && !findableWithoutCompany('KCN, Bắc Giang', true), 'named park for factory posts only')
assert(precheckCompany({ company: 'Chị Cindy', source_text: 'SAIGON RETRO CẦN TUYỂN 5 NỮ NHÂN VIÊN PHỤC VỤ BAR, QUẬN 1' }).name === 'SAIGON RETRO', 'site contact person → read text (2026-12-03 Vieclam.net)')
assert(precheckCompany({ company: 'Chị Cindy', source_text: 'Cần tuyển nhân viên phục vụ' }).name === '', 'site contact person, no company in text → no company')
assert(precheckCompany({ company: 'Công ty TNHH Client Việt Nam', source_text: '' }).name === 'Công ty TNHH Client Việt Nam', 'real name containing Client kept')
assert(precheckCompany({ source_text: 'Nhà chị cần tuyển 3 phụ bếp' }).name === '', 'no company in text')
const fromPoster = precheckCompany({ source_text: 'Tuyển gấp LĐPT', poster_text: 'CÔNG TY TNHH HOJEONG VINA\nTuyển công nhân' })
assert(fromPoster.name === 'CÔNG TY TNHH HOJEONG VINA' && fromPoster.from === 'poster', 'poster company')
assert(precheckJob({ company: '', location: 'Bắc Ninh', source_text: 'CTY BÁNH KẸO HỮU NGHỊ – TUYỂN\nĐịa điểm: KCN Yên Phong Mở Rộng – Bắc Ninh' })?.company === 'CTY BÁNH KẸO HỮU NGHỊ', 'resolver gets read company')
// 전화번호 기록으로 소개소 보기(Lee 2026-11-07 5번 B)
assert(agencyByPhone('Nhân lực Minh Anh', [{ core: 'samsung' }]) === true, 'phone already used by another company → agency')
assert(agencyByPhone('CTY BÁNH KẸO HỮU NGHỊ', [{ core: 'banhkeohuunghi' }]) === false, 'same company name → not agency')
assert(agencyByPhone('Highlands Coffee', [{ core: 'p0912345678' }]) === false, 'nameless job record is not evidence')
assert(agencyByPhone('Highlands Coffee', []) === false, 'no record → not agency')

// 2026-11-11 Lee 매장 여러 곳: 주소 칸 없는 원문은 매장마다 위치 찾기 대상, 첫 번째는 위치 글자와 같다. 주소 칸이 있으면 그 칸 그대로.
{
  const { precheckJob: pj, precheckLocationTexts: plt } = await import('./locationPrecheck.ts')
  const src = 'KRIK TUYỂN DỤNG\nĐịa chỉ: 152 Trần Hưng Đạo - Kinh Bắc - Bắc Ninh\n148 Trần Phú - Từ Sơn - Bắc Ninh\nLiên hệ 0886530131'
  const job = pj({ company: 'KRIK', location: 'Bắc Ninh', source_text: src })!
  if (job.targets.length !== 2 || job.targets[0].address !== job.location) throw new Error('multi-store targets: ' + JSON.stringify(job))
  if (plt({ location: 'Bắc Ninh', source_text: src }).length !== 2) throw new Error('location texts per store')
  const site = pj({ company: 'KRIK', location: 'Bắc Ninh', addresses: ['1 A, Bắc Ninh'], source_text: src })!
  // 2026-12-09(#1421 후속): 사이트 칸 줄은 그대로 앞에 두고, 본문에 적힌 다른 실제 근무지(지점)도 대상에 넣는다 — 칸이 있다는 이유로 본문의 다른 근무지를 건너뛰지 않는다.
  if (site.targets.length !== 3 || site.targets[0].address !== '1 A, Bắc Ninh' || !site.targets[1].address.startsWith('152 Trần Hưng Đạo') || !site.targets[2].address.startsWith('148 Trần Phú')) throw new Error('site row first, body workplaces follow: ' + JSON.stringify(site.targets))
  if (site.location !== 'Bắc Ninh') throw new Error('site column keeps the collection region as location')
  console.log('locationPrecheck: 매장 여러 곳 대상 통과')
}
// #1389 C: 사이트 근무지 칸 주소의 모집지역 라벨 꼬리는 수집기가 합친 줄로 표시한 것(label_merged)만 뗀다 — 따로 된 근무지 줄(2026-12-02 실제 수집분)의 동 이름은 그대로
{
  const { precheckSiteAddresses } = await import('./locationPrecheck.ts')
  const core = 'Số 1, đường 11, Khu đô thị & Dịch vụ VSIP Bắc Ninh, phường Từ Sơn, tỉnh Bắc Ninh'
  const tailed = `${core}, Xã Ba Sơn (Huyện Cao Lộc, Lạng Sơn cũ)`
  const store = 'Cửa hàng xe máy, xe điện trong toàn tỉnh, Phường Việt Yên (Huyện Việt Yên, Bắc Giang cũ)'
  const got = precheckSiteAddresses({ addresses: [tailed, store, ''], label_merged: [true, false, true] })
  if (JSON.stringify(got) !== JSON.stringify([core, store])) throw new Error('only marked merged rows lose the label tail: ' + JSON.stringify(got))
  if (JSON.stringify(precheckSiteAddresses({ addresses: [tailed] })) !== JSON.stringify([tailed])) throw new Error('no mark → unchanged')
  // 지점 수 상한 없음(2026-12-14): 사이트 칸 6줄·본문 6곳 모두 대상(예전 5곳 상한·overflow 없음)
  const sixRows = Array.from({ length: 6 }, (_, i) => `${i + 1}0 Trần Phú, Bắc Ninh`)
  if (precheckSiteAddresses({ addresses: sixRows }).length !== 6) throw new Error('six site rows all kept')
  const { precheckWorkplaces } = await import('./locationPrecheck.ts')
  const body = `Cửa hàng B tuyển\n📍 6 cửa hàng:\n${Array.from({ length: 6 }, (_, i) => `- ${i + 1}0 Trần Phú – P. Kinh Bắc`).join('\n')}`
  const wp = precheckWorkplaces({ source_text: body }) as Record<string, unknown>
  if ((wp.addresses as string[]).length !== 6 || 'overflow' in wp) throw new Error('six body workplaces all judged: ' + JSON.stringify(wp))
  console.log('locationPrecheck: 합친 줄 표시만 라벨 꼬리 정리 통과')
}

// 실제 근무지 이름(2026-12-09): 입력의 workplace가 위치 확인 대상(ResolverJob)에 실리고, 없으면 칸이 생기지 않는다(회사 이름은 그대로)
{
  const base = { company: 'Công ty TNHH Sức Bật - Spiral', location: 'TP. Bắc Ninh, Bắc Ninh', addresses: ['Ninh Xá, TP. Bắc Ninh'], source_text: 'Vinamilk tuyển' }
  const withName = precheckJob({ ...base, workplace: ' Vinamilk ' })
  if (withName?.workplace !== 'Vinamilk' || withName.company !== base.company) throw new Error('workplace name rides on the resolver job: ' + JSON.stringify(withName))
  const without = precheckJob(base)
  if (without && 'workplace' in without) throw new Error('no workplace key when none was read')
  console.log('locationPrecheck: 실제 근무지 이름 전달 통과')
}

// 근무지 주소 AI 읽기(Lee 2026-12-10): 수집기가 보낸 AI 주소가 먼저 — 규칙 판독기가 고치거나 거부하지 않는다(결정 0010과 같은 틀).
//  실제 Muaban 71431458 사례 모양: "Khu vực làm việc:" 줄의 배송 거점(NPP)을 규칙은 못 읽고 지역 "TP. Bắc Ninh"만 남겼다.
{
  const npp = 'CÔNG TY TNHH SỨC BẬT tuyển nhân viên bán hàng\nKhu vực làm việc: NPP Minh Đức - gần Cầu Ngà, TP Bắc Ninh (đi tuyến TP, Từ Sơn, Yên Phong)\nLiên hệ: 0900.000.000'
  const ai = precheckJob({ company: 'CÔNG TY TNHH SỨC BẬT', location: 'TP. Bắc Ninh', source_text: npp, ai_addresses: ['NPP Minh Đức - gần Cầu Ngà, TP Bắc Ninh'] })!
  assert(ai.targets.length === 1 && ai.targets[0].address === 'NPP Minh Đức - gần Cầu Ngà, TP Bắc Ninh', 'AI address becomes the target')
  // 원문에 없는 주소가 섞인 답은 믿지 않고 규칙으로(서버 대조)
  const made = precheckJob({ company: 'CÔNG TY TNHH SỨC BẬT', location: 'TP. Bắc Ninh', source_text: npp, ai_addresses: ['Số 1 Lý Thái Tổ, Bắc Ninh'] })!
  assert(!made.targets.some((t) => t.address.includes('Lý Thái Tổ')), 'made-up AI address rejected by server')
  // AI가 '주소 없음'이라고 답하면 규칙으로 다시 읽지 않고 지역만
  const none = precheckJob({ company: 'A', location: 'Bắc Ninh', source_text: 'Địa chỉ: Số 5 đường Ngô Gia Tự, Bắc Ninh', ai_addresses: [] })!
  assert(none.targets.length === 1 && none.targets[0].address === 'Bắc Ninh', 'AI none → region only (rule does not override)')
  // AI 주소를 보내지 않은 경로(관리자·다시 수집)는 규칙 그대로
  const rule = precheckJob({ company: 'A', location: 'Bắc Ninh', source_text: 'Địa chỉ: Số 5 đường Ngô Gia Tự, Bắc Ninh' })!
  assert(rule.targets[0].address.includes('Ngô Gia Tự'), 'no ai_addresses → rule reader')
  // 사이트 칸 값도 원문으로 본다(칸 그대로 답하면 칸 줄 그대로)
  const site = precheckJob({ company: 'A', location: 'Bắc Ninh', addresses: ['KCN Quế Võ, Bắc Ninh'], source_text: 'Tuyển công nhân', ai_addresses: ['KCN Quế Võ, Bắc Ninh'] })!
  assert(site.targets[0].address === 'KCN Quế Võ, Bắc Ninh', 'AI answer equal to site field kept as site row')
  assert(aiAddressesInSource(['Ngo Gia Tu', 'Gia Tự Ngô'], 'Số 5 đường Ngô Gia Tự').length === 0, 'verbatim check keeps tones and word order (sourceVerbatim, 기준 그대로)')
  assert(aiAddressesInSource(['ngô gia tự', 'Ngô  Gia Tự', 'Hà Nội'], 'Số 5 đường Ngô Gia Tự') .join('|') === 'ngô gia tự', 'verbatim check folds case/space, dedupes, drops missing')
  // 2026-12-16 ①(AN café): 한 줄에 매장 여러 곳이 쉼표로 적힌 글 — AI가 매장마다 나눠 답한 조각이 원문 글자 그대로라 각각 남는다(한 덩어리로 합치지 않음)
  assert(aiAddressesInSource(['Võ Cường', 'Ngô Sĩ Liên', 'Lý Thái Tổ (Bắc Ninh)'], 'AN café tuyển pha chế\nCơ sở: Võ Cường, Ngô Sĩ Liên, Lý Thái Tổ (Bắc Ninh)').length === 3, 'list line split into separate verbatim stores')
}
// 2026-12-17 ① 근무지 번호: 위치 확인 대상마다 처음 한 번 번호(w1·w2…)를 붙인다 — 결과·저장 직전까지 이 번호로만 잇는다
{
  const { precheckJob: pj } = await import('./locationPrecheck.ts')
  const j = pj({ company: 'ABC', location: 'Bắc Ninh', addresses: ['Lô 1 KCN Quế Võ', 'Lô 2 KCN Yên Phong'], label_merged: [false, false], source_text: 'Lô 1 KCN Quế Võ\nLô 2 KCN Yên Phong' } as never)
  if (JSON.stringify(j?.targets.map((t) => t.workplaceId)) !== JSON.stringify(['w1', 'w2'])) throw new Error('근무지 번호: ' + JSON.stringify(j?.targets))
}
console.log('locationPrecheck AI address: ok')
// 지도 후보 AI(대표 2026-12-24)를 못 부른 것은 '못 찾음'이 아니라 '지금 확인 못 함', AI가 고르지 않은 것은 못 찾음(사람 확인)
{
  const reason = (evidence: string) => precheckVerdict({ kind: 'unresolved', evidence } as never).reason
  if (reason('google:no_core_name\nplace_ai:provider_failed') !== 'provider_failed') throw new Error('AI 장애는 보류')
  if (reason('google:no_core_name\nplace_ai:no_same_place') !== 'not_found') throw new Error('AI가 안 고르면 못 찾음')
}
console.log('locationPrecheck place AI: ok')
