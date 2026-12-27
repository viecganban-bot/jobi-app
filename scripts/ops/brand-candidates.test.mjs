// 브랜드 채용관 후보 점검 시험(Lee 2026-12-04). 실제 데이터 파일이 규칙을 지키는지와, 규칙이 실제 위반을 잡는지(음성 사례)를 함께 본다.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { analyzeCandidates, parseCompanyTexts, companyCollisions, migrationBrandSlugs, registrationSql } from './brand-candidates.mjs'
import { analyzeBrandRows } from './brand-hall-check.mjs'
import { pageTitle, locatorLinks, addressCount, logoCandidates, addressSamples } from './brand-verify.mjs'
import { BRAND_INDUSTRIES, BRAND_INDUSTRY_IDS, brandIndustryById, brandIndustryOf, isLegacyBrandCategory, brandCategoryFamily, LEGACY_BRAND_CATEGORY_IDS, BRAND_INDUSTRY_LIST } from '../../src/data/brandIndustries.ts'

const data = JSON.parse(readFileSync('data/brand-candidates.json', 'utf8'))
const { inserted, allText } = migrationBrandSlugs()

// 1) 실제 데이터: 오류 0, migration 등록 현황과 일치, 보류 업종 때문에 나머지가 막히지 않음.
const real = analyzeCandidates(data, { insertedSlugs: inserted, migrationText: allText })
assert.deepEqual(real.errors, [], real.errors.join('\n'))
assert.ok(inserted.has('jollibee') && inserted.has('joythai') && inserted.has('wallace'), 'migration 브랜드 slug 읽기')
assert.ok(!inserted.has('cafe') && !inserted.has('restaurant'), '업종 허용 목록(check) 따옴표 묶음을 브랜드로 읽지 않음')
assert.ok(data.brands.filter((b) => b.status === 'registered').length >= 17, '기존 등록 17개 보존')
assert.ok(data.brands.some((b) => b.status === 'candidate'), '보류가 아닌 후보가 있음(제한 업종이 전체를 막지 않음)')
for (const b of data.brands.filter((x) => x.status === 'held')) assert.ok(b.holdReason, `${b.slug} 보류 사유`)
assert.equal(real.ready.length, data.brands.filter((b) => b.status === 'verified').length, 'verified 브랜드는 모두 오류 없이 등록 준비(근거·충돌 확인·로고 근거 갖춤)')

// 1-1) 업종 목록: 대표 27업종(번호 1~27, 일반 식당에 전문 레스토랑 통합) + 유아용품(28, 대표 2026-12-04 지시) · DB 업종 check과 같은 값 · 기존 7분류는 같은 값(재분류 0).
assert.equal(BRAND_INDUSTRY_LIST.length, 28, '업종 28개')
assert.deepEqual([...BRAND_INDUSTRY_LIST.map((i) => i.no)].sort((a, b) => a - b), Array.from({ length: 28 }, (_, n) => n + 1), '업종 번호 1~28')
assert.equal(new Set(BRAND_INDUSTRY_IDS).size, 28, '업종 ID 중복 없음')
assert.equal(BRAND_INDUSTRY_LIST.find((i) => i.no === 28)?.id, 'baby_products', '28번 = 유아용품')
assert.deepEqual(BRAND_INDUSTRY_LIST.slice(0, 7).map((i) => i.id), ['fastfood', 'restaurant', 'cafe', 'bakery', 'convenience', 'retail', 'delivery'], '화면 순서: 기존 7분류가 그대로 맨 앞(새 업종은 그 뒤)')
assert.deepEqual([...LEGACY_BRAND_CATEGORY_IDS], BRAND_INDUSTRY_LIST.slice(0, 7).map((i) => i.id), '기존 7분류 = DB category 허용 값')
assert.deepEqual(BRAND_INDUSTRY_LIST.filter((i) => i.restriction).map((i) => i.id), ['finance'], '제한 업종 = 은행·금융(대출·신용 영업 직무 정책 제외, policy/job-posting-rules.json)')
assert.equal(isLegacyBrandCategory('cafe'), true)
assert.equal(isLegacyBrandCategory('pharmacy'), false)
assert.equal(brandIndustryOf({ industry: null, category: 'cafe' }), 'cafe', '업종 칸이 비면 기존 분류와 같은 값')
assert.equal(brandIndustryOf({ industry: 'pharmacy', category: 'retail' }), 'pharmacy', '새 업종은 업종이 화면 묶음')
assert.equal(brandIndustryById('retail')?.ko, '일반 소매점')
// 업종 CHECK 값은 그 CHECK를 마지막으로 정의한 migration(이름순)에서 읽는다 — 업종이 늘 때마다 이 시험이 목록과 대조한다.
const industryMigrations = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort().filter((f) => /add constraint job_brands_industry_check/.test(readFileSync(`supabase/migrations/${f}`, 'utf8')))
const lastDef = readFileSync(`supabase/migrations/${industryMigrations.at(-1)}`, 'utf8').match(/add constraint job_brands_industry_check check \(industry is null or industry in \(([\s\S]*?)\)\)/)[1]
const migrationIndustryIds = [...lastDef.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
assert.deepEqual([...migrationIndustryIds].sort(), [...BRAND_INDUSTRY_IDS].sort(), 'DB 업종 check 값 = 업종 목록(한 곳에서 맞춤)')
assert.ok(real.counts.candidate > 0, '새 업종 후보도 보류 없이 진행')
for (const i of BRAND_INDUSTRY_LIST) assert.ok(brandCategoryFamily(i.id) && LEGACY_BRAND_CATEGORY_IDS.includes(brandCategoryFamily(i.id)), `${i.id} DB 호환 상위 묶음(기존 7분류 값) 있음 — DB 구조 변경 없이 등록`)
assert.equal(brandCategoryFamily('pharmacy'), 'retail')
assert.equal(brandCategoryFamily('cafe'), 'cafe')
assert.equal(brandCategoryFamily('nope'), null)
for (const b of data.brands.filter((x) => x.status === 'registered' && x.industry)) assert.equal(b.category, brandCategoryFamily(b.industry), `${b.slug} registered도 category는 업종의 상위 묶음`)

const base = () => ({ brands: [] })
const mk = (o) => ({ slug: 'a-cafe', name: 'A Cafe', industry: 'cafe', category: 'cafe', aliases: ['A Cafe House'], status: 'candidate', ...o })
const errs = (brands) => analyzeCandidates({ ...base(), brands }).errors.join('\n')

// 2) 음성 사례
assert.match(errs([mk({ aliases: ['Coffee'] })]), /범용 단독 별칭/, '범용 단독 별칭 거부')
assert.match(errs([mk(), mk({ slug: 'a-cafe-2', name: 'B Cafe', aliases: ['A Cafe House Bắc Ninh'] })]), /별칭 충돌/, '다른 브랜드 별칭이 서로 포함되면 충돌')
assert.match(errs([mk(), mk({ slug: 'a-cafe', name: 'Other', aliases: ['Other Cafe'] })]), /slug 중복/, 'slug 중복')
assert.match(errs([mk({ status: 'verified' })]), /evidence\.url/, 'verified는 공식 출처 필요')
assert.match(errs([mk({ status: 'verified', evidence: { url: 'https://x.vn', branches: 2, verifiedOn: '2026-12-04' }, collisionCheckedOn: '2026-12-04', color: '#112233' })]), /지점 3곳/, '지점 3곳 미만 거부')
assert.match(errs([mk({ status: 'verified', evidence: { url: 'https://x.vn', branches: 3, verifiedOn: '2026-12-04' }, color: '#112233' })]), /충돌 표 확인일/, '충돌 확인 없이 verified 불가')
assert.match(errs([mk({ industry: 'mart', category: 'cafe' })]), /기존 7분류 값\(retail\)/, '새 업종의 category는 업종 목록의 family')
assert.equal(errs([mk({ industry: 'mart', category: 'retail' })]), '', '새 업종 후보는 보류 없이 진행')
assert.match(errs([mk({ status: 'held', industry: null, category: null })]), /holdReason/, '보류는 사유 필요')
assert.match(errs([mk({ industry: 'finance', category: null })]), /제한 업종/, '제한 업종은 후보로 올리지 않음')
assert.equal(errs([mk({ industry: 'finance', category: null, status: 'held', holdReason: 'policy_restricted' })]), '', '제한 업종은 보류로 관리')
assert.match(errs([mk({ industry: 'mart', category: null, status: 'held', holdReason: 'policy_restricted' })]), /제한 업종이 아님/, '제한 사유는 실제 제한 업종에만')
assert.equal(errs([mk({ industry: null, category: null, status: 'held', holdReason: 'no_matching_industry' })]), '', '맞는 업종이 없으면 임의로 끼워 넣지 않고 보류')
assert.match(errs([mk({ industry: 'factory' })]), /업종 목록에 없는 업종/, '업종 목록 밖의 업종 거부')
assert.match(errs([mk({ industry: 'cafe', category: 'retail' })]), /기존 7분류 값\(cafe\)/, '기존 7분류 업종은 category가 업종과 같아야 함')
assert.match(errs([mk({ slug: 'old', name: 'Old', status: 'registered', industry: 'cafe', category: 'retail', aliases: ['Old'] })]), /기존 7분류 값\(cafe\)/, 'registered도 상위 묶음 불일치는 거부')
assert.match(errs([{ ...mk(), status: 'registered' }]), /^$|migration/, 'registered 확인은 migration 본문이 있을 때만')
const warn = analyzeCandidates({ ...base(), brands: [mk({ aliases: ['KFC'] })] }).warnings.join()
assert.match(warn, /짧은 별칭/, '짧은 별칭은 경고')

// 3) 회사명 대조(이중 매칭 표)
const two = { brands: [mk({ slug: 'x', aliases: ['Alpha Coffee'] }), mk({ slug: 'y', name: 'Y', aliases: ['Coffee Beta'] })] }
const c = companyCollisions(two, ['Alpha Coffee Beta Hà Nội', 'Alpha Coffee Bắc Ninh', 'ADTEK'])
assert.equal(c.overlaps.length, 1, '한 글이 두 브랜드에 맞으면 이중 매칭')
assert.equal(c.perAlias.find((p) => p.slug === 'x').count, 2)

// 4) 등록 SQL 초안: 공고 이미지 적용 칸은 건드리지 않고(기본 false), 확인된 항목만 담는다.
const newInd = { slug: 'pharma-x', name: 'Pharma X', industry: 'pharmacy', category: 'retail', aliases: ['Pharma X'], color: '#112233', status: 'verified',
  evidence: { url: 'https://pharmax.vn/', branches: 5, verifiedOn: '2026-12-04' }, collisionCheckedOn: '2026-12-04' }
const approved = analyzeCandidates({ ...base(), brands: [newInd] })
assert.equal(approved.ready.length, 1, '새 업종도 DB 변경 없이 등록 준비(category = 상위 묶음)')
assert.match(registrationSql(approved.ready), /'pharma-x', 'retail', 'pharmacy'/, '새 업종은 category 상위 묶음 + industry로 등록')
const baby = { ...newInd, slug: 'baby-x', name: 'Baby X', industry: 'baby_products', aliases: ['Baby X'] }
assert.equal(analyzeCandidates({ ...base(), brands: [baby] }).ready.length, 1, '유아용품도 독립 업종으로 등록 준비')
const ready = { slug: 'new-brand', name: "New 'Brand'", industry: 'cafe', category: 'cafe', aliases: ['New Brand', 'NewBrand'], color: '#112233', domain: 'newbrand.vn', status: 'verified',
  evidence: { url: 'https://newbrand.vn/', branches: 5, verifiedOn: '2026-12-04', note: '공식 지점 5곳' }, collisionCheckedOn: '2026-12-04' }
assert.equal(analyzeCandidates({ ...base(), brands: [ready] }).ready.length, 1, '확인 끝난 브랜드는 등록 준비')
const sql = registrationSql([ready])
assert.match(sql, /insert into public\.job_brands/)
assert.match(sql, /\(name, slug, category, industry,/, '업종 칸도 함께 등록')
assert.match(sql, /'New ''Brand'''/, '따옴표 이스케이프')
assert.match(sql, /null, null, null\)/, '로고 없는 브랜드는 로고 칸 3개 모두 null(job_brands_logo_complete)')
const withLogo = registrationSql([{ ...ready, logo: { sourceUrl: 'https://newbrand.vn/logo.png', sha256: 'a'.repeat(64) } }])
assert.match(withLogo, /'\/brand-logos\/new-brand\.png', 'https:\/\/newbrand\.vn\/logo\.png', 'a{64}'/, '로고 3칸 함께 등록')
assert.match(errs([mk({ status: 'verified', evidence: { url: 'https://x.vn', branches: 3, verifiedOn: '2026-12-04' }, collisionCheckedOn: '2026-12-04', color: '#112233', logo: { sourceUrl: 'http://x', sha256: 'zz' } })]), /logo는 공식 그림 주소/, '로고 근거 필수')
assert.match(sql, /\('new-brand', 'New Brand', true\)/, '첫 별칭이 대표')
assert.doesNotMatch(sql, /apply_logo_to_jobs/i, '등록 초안은 공고 적용 칸을 만지지 않음(기본 true — 로고가 있으면 자동 적용)')
// 강제(대표 2026-12-09): 기본 적용을 끄는 migration·정상 로고 적용을 끄는 등록은 막는다 — 12-09 이후 migration은 apply_logo_to_jobs를 false로 두지 않는다.
{
  const { readdirSync, readFileSync } = await import('node:fs')
  const dir = new URL('../../supabase/migrations/', import.meta.url)
  const bad = readdirSync(dir).filter((f) => f.endsWith('.sql') && f >= '20261209100000_')
    .filter((f) => f !== '20261209100000_brand_apply_logo_default_on.sql')
    .filter((f) => /apply_logo_to_jobs\s*(=|set default)\s*false|apply_logo_to_jobs\)\s*values[\s\S]*,\s*false\)/i.test(readFileSync(new URL(f, dir), 'utf8')))
  assert.deepEqual(bad, [], '공식 로고 브랜드의 공고 적용을 끄는 migration 금지(대표 2026-12-09)')
}
assert.equal(registrationSql([]), '')

// 5) 공식 사이트 확인 도구의 읽기 함수(네트워크 없이): 제목·매장 목록 링크·주소 개수. 한 사이트 실패가 전체를 멈추지 않는 구조는 brand-verify.mjs checkBrand의 try/catch.
assert.equal(pageTitle('<html><title> Hệ thống\n Cửa hàng </title>'), 'Hệ thống Cửa hàng')
assert.deepEqual(locatorLinks('<a href="/ve-chung-toi">Về</a><a href="/he-thong-cua-hang">Cửa hàng</a><a href="http://x.vn/store">no https</a>', 'https://a.vn/'), ['https://a.vn/he-thong-cua-hang'])
assert.equal(addressCount('<li>12 Lê Lợi, Phường Bến Nghé, Quận 1</li><li>3 Hai Bà Trưng, Phường 6, Quận 3</li><li>3 Hai Bà Trưng, Phường 6, Quận 3</li>'), 2, '주소 줄 단위(같은 줄은 한 번만)')
assert.deepEqual(logoCandidates('<img class="site-logo" src="/img/logo.svg"><img src="/banner.jpg"><link rel="apple-touch-icon" href="/touch.png"><meta property="og:image" content="https://cdn.x.vn/og.png">', 'https://a.vn/'), ['https://a.vn/img/logo.svg', 'https://a.vn/touch.png', 'https://cdn.x.vn/og.png'], '로고 후보 순서: 로고 img → 아이콘 → og:image')
assert.deepEqual(addressSamples('<li>12 Lê Lợi, Phường Bến Nghé, Quận 1</li><li>3 Hai Bà Trưng, Phường 6, Quận 3</li>'), ['Phường Bến Nghé, Quận 1', 'Phường 6, Quận 3'], '주소 표본')
assert.deepEqual(parseCompanyTexts('2026-12-04T01:00:00Z BRANDTXT|Starbucks Hà Nội\nnoise\n2026-12-04T01:00:01Z BRANDTXT|Starbucks Hà Nội\nBRANDTXT|ADTEK'), ['Starbucks Hà Nội', 'ADTEK'], '로그에서 글자 줄만, 중복 제거')
assert.deepEqual(parseCompanyTexts('["A","B"]'), ['A', 'B'])
// 6) 운영 브랜드 표 검사 규칙(순수 함수)
const okB = [{ id: 1, slug: 'a-cafe', category: 'cafe', industry: 'cafe' }, { id: 2, slug: 'pharma-z', category: 'retail', industry: 'pharmacy' }, { id: 3, slug: 'old', category: 'bakery', industry: null }]
const okA = [{ brand_id: 1, alias: 'A Cafe House' }, { brand_id: 2, alias: 'Pharma Zed' }, { brand_id: 3, alias: 'Old Bakery' }]
assert.deepEqual(analyzeBrandRows(okB, okA), [], '정상 브랜드 표')
assert.match(analyzeBrandRows([{ id: 4, slug: 'x', category: 'cafe', industry: 'pharmacy' }], [{ brand_id: 4, alias: 'Xyz Name' }]).join(), /상위 묶음\(retail\)과 다름/, '새 업종의 category는 상위 묶음')
assert.match(analyzeBrandRows([{ id: 4, slug: 'x', category: 'pharmacy', industry: 'pharmacy' }], [{ brand_id: 4, alias: 'Xyz Name' }]).join(), /기존 7분류가 아님/, 'category는 기존 7분류만')
assert.match(analyzeBrandRows([{ id: 4, slug: 'x', category: 'retail', industry: 'factory' }], [{ brand_id: 4, alias: 'Xyz Name' }]).join(), /업종 목록에 없음/, '업종 목록 밖')
assert.match(analyzeBrandRows(okB, [...okA, { brand_id: 2, alias: 'A Cafe House Hà Nội' }]).join(), /이중 매칭/, '다른 브랜드 별칭 포함 관계')
assert.match(analyzeBrandRows([{ id: 5, slug: 'dup', category: 'cafe', industry: 'cafe' }, { id: 6, slug: 'dup', category: 'cafe', industry: 'cafe' }], [{ brand_id: 5, alias: 'Dup One' }, { brand_id: 6, alias: 'Other Two' }]).join(), /slug 중복/)
assert.match(analyzeBrandRows([{ id: 7, slug: 'noalias', category: 'cafe', industry: 'cafe' }], []).join(), /별칭 없음/)
console.log('brand-candidates.test.mjs: 통과')
