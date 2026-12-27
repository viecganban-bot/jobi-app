// 브랜드 채용관 운영 검사(Lee 2026-12-04, 통합 계획 "자동화 및 운영 검증") — 읽기 전용. 운영에 공개된 브랜드 표가 규칙을 지키는지 본다:
//  ① 업종이 업종 목록(28개)에 있고 DB category가 기존 7분류이며 새 업종이면 category = 업종의 상위 묶음(family) ② slug 중복·별칭 없는 브랜드 없음 ③ 별칭끼리 한쪽이 다른 쪽을 포함하는 이중 매칭 없음(다른 브랜드 사이)
//  ④ 로고 파일(/brand-logos/…)이 실제로 열림(BASE_URL이 있을 때).
// 이미 있는 읽기 경로(사이트 번들에 공개된 주소·anon 키, supabase-keepalive.yml·map-summary-check.mjs와 같은 방식)만 쓴다. 쓰기·비공개 키 없음.
// 사용: BASE_URL=https://viecganban.vn node scripts/ops/brand-hall-check.mjs
import { readFileSync } from 'node:fs'
import { normalizeViText } from '../../src/lib/jobCoords.ts'
import { brandCategoryFamily, brandIndustryById, isLegacyBrandCategory } from '../../src/data/brandIndustries.ts'

/** 브랜드 표 줄과 별칭 줄을 받아 규칙 위반 목록을 만든다(순수 함수 — 시험 대상). */
export function analyzeBrandRows(brands, aliases) {
  const errors = []
  const slugs = new Set()
  const aliasByBrand = new Map()
  for (const a of aliases) aliasByBrand.set(a.brand_id, [...(aliasByBrand.get(a.brand_id) ?? []), String(a.alias)])
  for (const b of brands) {
    const id = b.slug ?? `#${b.id}`
    if (slugs.has(b.slug)) errors.push(`${id}: slug 중복`)
    slugs.add(b.slug)
    const industry = b.industry ?? b.category
    if (!brandIndustryById(industry)) errors.push(`${id}: 업종 ${industry ?? '없음'}이 업종 목록에 없음`)
    if (!isLegacyBrandCategory(b.category)) errors.push(`${id}: category ${b.category ?? '없음'}이 기존 7분류가 아님`)
    else if (b.industry && b.category !== brandCategoryFamily(b.industry)) errors.push(`${id}: category ${b.category}가 업종 ${b.industry}의 상위 묶음(${brandCategoryFamily(b.industry)})과 다름`)
    if (!(aliasByBrand.get(b.id) ?? []).length) errors.push(`${id}: 별칭 없음`)
  }
  const owners = []
  for (const b of brands) for (const a of aliasByBrand.get(b.id) ?? []) owners.push({ slug: b.slug, alias: a, key: normalizeViText(a) })
  for (let i = 0; i < owners.length; i++) for (let j = i + 1; j < owners.length; j++) {
    const x = owners[i], y = owners[j]
    if (x.slug === y.slug || !x.key || !y.key) continue
    if (x.key.includes(y.key) || y.key.includes(x.key)) errors.push(`별칭 이중 매칭: ${x.slug} "${x.alias}" ↔ ${y.slug} "${y.alias}"`)
  }
  return errors
}

async function main() {
  const file = readFileSync('src/lib/supabase.ts', 'utf8')
  const url = process.env.SUPABASE_URL || file.match(/https:\/\/[a-z0-9]+\.supabase\.co/)?.[0]
  const key = process.env.SUPABASE_ANON_KEY || file.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)?.[0]
  if (!url || !key) throw new Error('공개 주소·키를 읽지 못함')
  const get = async (q) => {
    const res = await fetch(`${url}/rest/v1/${q}`, { headers: { apikey: key, authorization: `Bearer ${key}` } })
    if (!res.ok) throw new Error(`${q}: ${res.status}`)
    return res.json()
  }
  const brands = await get('job_brands?select=id,slug,name,category,industry,logo_url,active&active=eq.true&order=id')
  const aliases = await get('job_brand_aliases?select=brand_id,alias')
  const errors = analyzeBrandRows(brands, aliases)
  const base = process.env.BASE_URL
  if (base) {
    for (const b of brands.filter((x) => x.logo_url?.startsWith('/'))) {
      try {
        const r = await fetch(new URL(b.logo_url, base), { method: 'HEAD' })
        if (!r.ok || !/^image\//.test(r.headers.get('content-type') ?? '')) errors.push(`${b.slug}: 로고 ${b.logo_url} 이 열리지 않음(${r.status})`)
      } catch (e) { errors.push(`${b.slug}: 로고 ${b.logo_url} 요청 실패(${e?.message ?? e})`) }
    }
  }
  const perIndustry = {}
  for (const b of brands) perIndustry[b.industry ?? b.category] = (perIndustry[b.industry ?? b.category] ?? 0) + 1
  console.log(`공개 브랜드 ${brands.length}개, 별칭 ${aliases.length}개 — 업종별 ${Object.entries(perIndustry).map(([k, v]) => `${k} ${v}`).join(' · ')}`)
  for (const e of errors) console.log(`::error::${e}`)
  process.exitCode = errors.length ? 1 : 0
}

if (process.argv[1]?.endsWith('brand-hall-check.mjs')) await main()
