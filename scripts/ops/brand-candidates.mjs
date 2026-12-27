// 브랜드 채용관 확대 — 후보 점검·등록 SQL 준비 (Lee 2026-12-04, 설계 docs/design/brand-hall-expansion.md §4·§6·§9).
// 새 시스템이 아니라 기존 규칙을 한 곳에서 확인하는 도구다: 별칭 규칙(`normalizeViText` 부분 일치 = 화면의 jobMatchesBrand와 같은 계산),
// 범용 단독 별칭 거부 목록(`admin_upsert_brand`의 denylist), 등록 기준(공식 출처 지점 3곳 이상 — Lee 2026-11-01).
// 하는 일: ① data/brand-candidates.json 구조·중복·별칭 충돌 점검 ② 공고 회사명 목록(--companies)과 대조해 이중 매칭 표 작성
// ③ 확인이 끝난(verified) 브랜드만 등록 migration SQL 초안 생성(--sql). 업종 판정은 업종 목록(src/data/brandIndustries.ts) 한 곳. DB·운영 접속 없음, 파일을 바꾸지 않는다.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeViText } from '../../src/lib/jobCoords.ts'
import { BRAND_INDUSTRIES, brandIndustryById, brandCategoryFamily } from '../../src/data/brandIndustries.ts'

/** admin_upsert_brand가 단독 등록을 거부하는 범용 낱말(supabase/migrations/20260910120000_job_brands_master.sql denylist와 같다). */
export const GENERIC_ALIASES = ['gsm', 'sm', 'coffee', 'cafe', 'food', 'mart', 'group', 'express', 'care', 'plus', 'tech', 'shop', 'store', 'vietnam', 'viet nam', 'jsc', 'tnhh', 'company', 'co', 'ltd', 'co ltd']
const STATUSES = ['registered', 'candidate', 'verified', 'held']
const HOLD_REASONS = ['policy_restricted', 'no_matching_industry']
/** 기존 7분류(DB job_brands.category check, 이 작업에서 바꾸지 않음). */
const CATEGORIES = ['fastfood', 'restaurant', 'cafe', 'bakery', 'convenience', 'retail', 'delivery']
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const norm = (s) => normalizeViText(String(s ?? ''))

/** migration에서 브랜드를 insert하는 slug — 데이터 파일의 registered와 어긋나면 안 된다(등록 현황 원본은 migration). */
export function migrationBrandSlugs(dir = 'supabase/migrations') {
  const inserted = new Set()
  let allText = ''
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(dir, f), 'utf8')
    allText += sql + '\n'
    // 브랜드 insert 문장 안의 ('이름', 'slug', '업종' 꼴만 읽는다(업종 허용 목록 check 문장의 따옴표 묶음과 섞이지 않게).
    for (const st of sql.matchAll(/insert\s+into\s+public\.job_brands\s*\([^)]*\)\s*(?:values|select)([\s\S]*?)(?:on\s+conflict|;)/gi))
      for (const m of st[1].matchAll(/\(\s*'(?:[^']|'')*'\s*,\s*'([a-z0-9-]+)'\s*,\s*'(?:fastfood|restaurant|cafe|bakery|convenience|retail|delivery)'/g)) inserted.add(m[1])
  }
  return { inserted, allText }
}

/**
 * 점검 결과. errors = 고쳐야 하는 구조·충돌, warnings = 등록 전에 확인할 것(후보 단계에서는 막지 않음).
 * ready = 지금 등록 migration을 만들 수 있는 브랜드(verified + 오류 없음).
 */
export function analyzeCandidates(data, { insertedSlugs = null, migrationText = null } = {}) {
  const errors = []
  const warnings = []
  const brands = data.brands ?? []
  const seenSlug = new Map()
  const seenName = new Map()
  const aliasOwners = [] // { brand, alias(원문), key(정규화) }

  for (const b of brands) {
    const id = b.slug ?? `(slug 없음: ${b.name})`
    if (!SLUG_RE.test(b.slug ?? '')) errors.push(`${id}: slug 형식 오류`)
    if (seenSlug.has(b.slug)) errors.push(`${id}: slug 중복`)
    seenSlug.set(b.slug, true)
    const nameKey = norm(b.name)
    if (!nameKey) errors.push(`${id}: name 없음`)
    else if (seenName.has(nameKey)) errors.push(`${id}: 이름 중복(${seenName.get(nameKey)})`)
    seenName.set(nameKey, b.slug)
    if (!STATUSES.includes(b.status)) errors.push(`${id}: status는 ${STATUSES.join('/')} 중 하나`)

    // 업종(src/data/brandIndustries.ts)이 기준이다. category는 DB job_brands.category(기존 7분류)로, 기존 7분류 업종은 업종과 같은 값, 새 업종은 업종 목록의 family(DB 호환용 상위 묶음)다.
    const ind = brandIndustryById(b.industry)
    if (b.industry != null && !ind) errors.push(`${id}: 업종 목록에 없는 업종 ${b.industry}`)
    if (b.status === 'registered') {
      if (b.category != null && !CATEGORIES.includes(b.category)) errors.push(`${id}: registered인데 허용되지 않는 기존 분류 ${b.category}`)
      else if (ind && b.category != null && b.category !== brandCategoryFamily(ind.id)) errors.push(`${id}: category(${b.category})는 업종 ${ind.id}의 기존 7분류 값(${brandCategoryFamily(ind.id)})과 같아야 함`)
      if (migrationText != null && !migrationText.includes(`'${b.slug}'`)) errors.push(`${id}: registered인데 migration에 slug가 없음`)
    } else if (b.status === 'held') {
      if (!HOLD_REASONS.includes(b.holdReason)) errors.push(`${id}: held는 holdReason(${HOLD_REASONS.join('/')}) 필요`)
      else if (b.holdReason === 'no_matching_industry' && b.industry != null) errors.push(`${id}: no_matching_industry인데 업종(${b.industry})이 있음`)
      else if (b.holdReason === 'policy_restricted' && !ind?.restriction) errors.push(`${id}: policy_restricted인데 제한 업종이 아님(${b.industry ?? '없음'})`)
    } else {
      if (!ind) errors.push(`${id}: ${b.status}는 업종(industry) 필요`)
      else if (ind.restriction) errors.push(`${id}: ${b.status}인데 제한 업종(${ind.ko}) — held(policy_restricted)로 둔다`)
      else if (b.category !== brandCategoryFamily(ind.id)) errors.push(`${id}: category(${b.category ?? '없음'})는 업종 ${ind.id}의 기존 7분류 값(${brandCategoryFamily(ind.id)})과 같아야 함`)
    }

    const aliases = Array.isArray(b.aliases) ? b.aliases : []
    if (b.status !== 'registered' && aliases.length === 0) errors.push(`${id}: 별칭 없음`)
    for (const a of aliases) {
      const key = norm(a)
      if (!key) { errors.push(`${id}: 빈 별칭`); continue }
      if (GENERIC_ALIASES.includes(key)) errors.push(`${id}: 범용 단독 별칭 "${a}"은 등록할 수 없음`)
      else if (!key.includes(' ') && key.length < 4) warnings.push(`${id}: 짧은 별칭 "${a}" — 회사명 부분 일치로 다른 회사가 섞일 수 있어 충돌 표 확인 필요`)
      aliasOwners.push({ brand: b, alias: a, key })
    }

    if (b.status === 'verified') {
      const ev = b.evidence ?? {}
      if (!/^https:\/\//.test(ev.url ?? '')) errors.push(`${id}: verified는 evidence.url(https) 필요`)
      if (!Number.isInteger(ev.branches) || ev.branches < 3) errors.push(`${id}: verified는 공식 출처 지점 3곳 이상(evidence.branches)`)
      if (!DATE_RE.test(ev.verifiedOn ?? '')) errors.push(`${id}: verified는 evidence.verifiedOn(YYYY-MM-DD) 필요`)
      if (!DATE_RE.test(b.collisionCheckedOn ?? '')) errors.push(`${id}: verified는 별칭 충돌 표 확인일(collisionCheckedOn) 필요`)
      if (!/^#[0-9a-fA-F]{6}$/.test(b.color ?? '')) errors.push(`${id}: verified는 color(#rrggbb) 필요`)
      if (b.logo != null && (!/^https:\/\//.test(b.logo.sourceUrl ?? '') || !/^[0-9a-f]{64}$/.test(b.logo.sha256 ?? ''))) errors.push(`${id}: logo는 공식 그림 주소(https)와 원본 지문(sha256) 필요`)
    }
  }

  // 다른 브랜드의 별칭끼리 한쪽이 다른 쪽을 포함하면 한 공고가 두 브랜드에 맞는다(화면은 회사명·제목 부분 일치).
  for (let i = 0; i < aliasOwners.length; i++) {
    for (let j = i + 1; j < aliasOwners.length; j++) {
      const x = aliasOwners[i]
      const y = aliasOwners[j]
      if (x.brand === y.brand) continue
      if (x.key.includes(y.key) || y.key.includes(x.key)) errors.push(`별칭 충돌: ${x.brand.slug} "${x.alias}" ↔ ${y.brand.slug} "${y.alias}"`)
    }
  }

  if (insertedSlugs) {
    const registered = new Set(brands.filter((b) => b.status === 'registered').map((b) => b.slug))
    for (const s of insertedSlugs) if (!registered.has(s)) errors.push(`${s}: migration에 등록된 브랜드가 data/brand-candidates.json에 registered로 없음`)
  }

  const errorSlugs = new Set(errors.map((e) => e.split(':')[0]))
  // 검토 중 후보 업종(proposed, 예: 유아용품)은 DB 업종 CHECK에 값이 없어 확정·승인된 DB 변경 전에는 등록 준비로 보지 않는다.
  const ready = brands.filter((b) => b.status === 'verified' && !errorSlugs.has(b.slug) && !brandIndustryById(b.industry)?.proposed)
  const counts = {}
  for (const b of brands) {
    const k = `${b.status}${b.holdReason ? `(${b.holdReason})` : ''}`
    counts[k] = (counts[k] ?? 0) + 1
  }
  return { errors, warnings, ready, counts }
}

/**
 * 공고 회사명·제목 목록과 별칭을 대조한다(화면의 jobMatchesBrand와 같은 부분 일치).
 * overlaps = 한 글이 서로 다른 브랜드 둘 이상에 맞는 경우(이중 매칭, 등록 보류 사유), perAlias = 별칭별 맞는 글 표본.
 */
export function companyCollisions(data, texts, sample = 5) {
  const owners = []
  for (const b of data.brands ?? []) for (const a of b.aliases ?? []) owners.push({ slug: b.slug, alias: a, key: norm(a) })
  const perAlias = []
  const overlaps = []
  for (const o of owners) {
    if (!o.key) continue
    const hits = texts.filter((t) => norm(t).includes(o.key))
    if (hits.length) perAlias.push({ slug: o.slug, alias: o.alias, count: hits.length, sample: hits.slice(0, sample) })
  }
  for (const t of texts) {
    const n = norm(t)
    const slugs = [...new Set(owners.filter((o) => o.key && n.includes(o.key)).map((o) => o.slug))]
    if (slugs.length > 1) overlaps.push({ text: t, brands: slugs })
  }
  return { perAlias, overlaps }
}

/** ops-run-sql 로그(`brand-company-names-read.sql` 결과)에서 'BRANDTXT|글자' 줄만 모은다(로그 줄 앞 시각 등은 버림). JSON 배열 파일도 그대로 받는다. */
export function parseCompanyTexts(raw) {
  const t = raw.trim()
  if (t.startsWith('[')) return JSON.parse(t).map(String)
  const out = new Set()
  for (const line of raw.split(/\r?\n/)) { const i = line.indexOf('BRANDTXT|'); if (i >= 0) { const v = line.slice(i + 9).trim(); if (v) out.add(v) } }
  return [...out]
}

const sq = (s) => String(s).replace(/'/g, "''")

/** verified 브랜드의 등록 migration 초안. 공식 로고가 있으면 기존·신규 공고에 자동 적용된다(대표 2026-12-09, 칸 기본 true — 코드는 domain만 본다). 별칭 충돌은 collisionCheckedOn 확인으로 막는다. */
export function registrationSql(entries) {
  const known = new Set(BRAND_INDUSTRIES.map((i) => i.id))
  if (!entries.length) return ''
  const rows = entries.map((b) => {
    const initial = (b.initial ?? [...b.name.normalize('NFD').replace(/[̀-ͯ]/g, '')][0] ?? 'B').toUpperCase()
    const domain = b.domain ? `'${sq(b.domain)}'` : 'null'
    return `  ('${sq(b.name)}', '${sq(b.slug)}', '${sq(b.category)}', '${sq(known.has(b.industry) ? b.industry : b.category)}', ${domain}, '${sq(initial)}', '${sq(b.color)}', true, false, ${b.evidence.branches},\n   '${sq(b.evidence.url)}',\n   '${sq(b.evidence.note ?? '')}', '${sq(b.evidence.verifiedOn)}',\n   ${b.logo ? `'/brand-logos/${sq(b.slug)}.png', '${sq(b.logo.sourceUrl)}', '${sq(b.logo.sha256)}'` : 'null, null, null'})`
  })
  const aliasRows = entries.flatMap((b) => b.aliases.map((a, i) => `  ('${sq(b.slug)}', '${sq(a)}', ${i === 0})`))
  return `-- 브랜드 채용관 확대 등록(자동 초안, 공식 출처 지점 3곳 이상 확인분만). 공식 로고(domain)는 정확히 맞는 기존·신규 공고에 자동 적용된다(대표 2026-12-09).
begin;
insert into public.job_brands (name, slug, category, industry, domain, initial, color, active, featured, verified_branches, evidence_url, evidence_note, verified_on, logo_url, logo_source_url, logo_sha256) values
${rows.join(',\n')}
on conflict (slug) do nothing;

insert into public.job_brand_aliases (brand_id, alias, is_primary)
select b.id, v.alias, v.is_primary from public.job_brands b
join (values
${aliasRows.join(',\n')}
) as v(slug, alias, is_primary) on v.slug = b.slug
on conflict (brand_id, alias) do nothing;
commit;
`
}

function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
  const data = JSON.parse(readFileSync(arg('--data') ?? 'data/brand-candidates.json', 'utf8'))
  const { inserted, allText } = migrationBrandSlugs()
  const r = analyzeCandidates(data, { insertedSlugs: inserted, migrationText: allText })
  console.log(`브랜드 후보 ${data.brands.length}건 — ${Object.entries(r.counts).map(([k, v]) => `${k} ${v}`).join(' · ')}`)
  for (const w of r.warnings) console.log(`주의: ${w}`)
  for (const e of r.errors) console.log(`::error::${e}`)
  let bad = r.errors.length > 0
  const companiesFile = arg('--companies')
  if (companiesFile) {
    const texts = parseCompanyTexts(readFileSync(companiesFile, 'utf8'))
    const c = companyCollisions(data, texts)
    console.log(`회사명·제목 ${texts.length}건과 대조: 별칭이 맞은 ${c.perAlias.length}건, 이중 매칭 ${c.overlaps.length}건`)
    for (const p of c.perAlias) console.log(`  ${p.slug} "${p.alias}" ${p.count}건 예) ${p.sample.join(' | ')}`)
    for (const o of c.overlaps) { console.log(`::error::이중 매칭: "${o.text}" → ${o.brands.join(', ')}`); bad = true }
  }
  const sqlFor = argv.includes('--sql') ? (arg('--sql') ?? '') : undefined
  if (sqlFor !== undefined) {
    const want = new Set(sqlFor.split(',').filter((x) => x && !x.startsWith('--')))
    const pick = r.ready.filter((b) => want.size === 0 || want.has(b.slug))
    const missing = [...want].filter((s) => !pick.some((b) => b.slug === s))
    if (missing.length) { console.log(`::error::등록 준비가 안 된 브랜드(verified·오류 없음 아님): ${missing.join(', ')}`); bad = true }
    else process.stdout.write('\n' + registrationSql(pick))
  }
  process.exitCode = bad ? 1 : 0
}

if (process.argv[1]?.endsWith('brand-candidates.mjs')) main(process.argv.slice(2))
