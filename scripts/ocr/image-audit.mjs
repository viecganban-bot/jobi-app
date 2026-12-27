// 대표 이미지 전체 점검(감사) — 대표 2026-12-14 이미지 체계 재설계 B단계. 설계: docs/plans/2026-12-14-image-system-redesign.md §6·§8.
// 하는 일(읽기 전용 계산): 공개 후보 공고 전체를 공고 분류(jobPhotoProfile)와 사진 분류(목록 v2)로 따로 만들어 대조한다.
//  ① 이미 고정 배정된 사진이 지금 공고에 맞는지(auditAssigned) ② 새 규칙이 고를 사진(selectImage) ③ 맞는 사진이 없는 곳 = 제작 필요 목록.
// 공고 번호·파일 이름별 예외는 없다. 화면·공고·위치는 바꾸지 않는다(이 함수는 계산만 하고, 제작 필요 목록 기록은 recordNeeds가 따로).
import { assembleBrands } from '../../src/lib/brandRows.ts'
import { NEUTRAL_PHOTO, jobPhotoProfile, photoManifestData, resolveImage } from '../../src/lib/cardPhoto.ts'
import { jobImagePublicUrl, jobRepresentativeImageUrl, jobSubPhoto } from '../../src/lib/companyLogo.ts'
import { auditAssigned, isExactImage, selectImage } from '../../src/lib/imageMatch.ts'

/** 제작 필요 목록 한 줄의 이름 — `<업종>/<환경|->/<직무코드|->` (같은 곳은 한 줄, 건수는 덮어씀). */
export const needKey = (p) => `${p.industry ?? '-'}/${p.env ?? '-'}/${p.roleCode ?? '-'}`

// 사진이 있는데 환경을 확인하지 못한 경우까지 제작 수요에 넣지 않는다.
export const needsClassification = (profile, selection) => !profile.roleCode || profile.roleCode.length < 2 || selection.missingEnvironment

export async function photoBrands(client) {
  const brands = await client.query('select id,name,category,industry,domain,logo_url,initial,color,featured from public.job_brands where active')
  const aliases = await client.query('select brand_id,alias,is_primary from public.job_brand_aliases where active')
  // node-postgres는 bigint를 문자열로 돌려준다. 별칭을 연결한 뒤 화면·사진 목록과 같은 숫자로 맞춘다.
  return assembleBrands(brands.rows, aliases.rows).map(b => ({ ...b, id: Number(b.id) }))
}

const rowJob = (j) => ({ id: j.id, category: j.category, company: j.company, title: j.title, images: j.images, imageUrl: j.image_url ?? undefined,
  companyDomain: j.company_domain ?? undefined, occupationCode: j.occupation_code, photoClass: j.photo_class, representativeImageId: j.representative_image_id })
export function rowProfile(j, brands = []) {
  return jobPhotoProfile(rowJob(j), brands)
}

/** 서브 사진 부족(대표 2026-12-15): 화면과 같은 순서로 메인 이미지를 정하고(로고 → 사업장 사진 → 사이트 아이콘 → 공용 사진), 메인과 같은 사진을 뺀 뒤의
 *  서브 사진(companyLogo.jobSubPhoto 한 곳)이 정확한 사진인지 본다. 없으면 제작 필요(needs, 환경 미확인이면 분류 확인 review), 대체 사진이면 정확한 사진 부족(fallbacks). */
function countSubShortage(out, j, profile, images, brands) {
  const job = rowJob(j)
  const seed = Number(String(j.id ?? '').replace(/\D/g, ''))
  const card = resolveImage(profile, { assignedId: j.representative_image_id, seed, images })
  const main = jobRepresentativeImageUrl(job, brands, card?.file ?? NEUTRAL_PHOTO)
  const sub = jobSubPhoto(job, brands, main, images)
  const key = needKey(profile)
  const inc = (m) => m.set(key, (m.get(key) ?? 0) + 1)
  if (!sub) {
    const rest = images.filter((m) => m.file !== main && !(m.workplace_ref && jobImagePublicUrl(m.workplace_ref) === main))
    inc(needsClassification(profile, selectImage(profile, rest)) ? out.review : out.needs)
    return
  }
  if (!needsClassification(profile, { missingEnvironment: false }) && !isExactImage(profile, sub, auditAssigned(profile, sub).tier)) inc(out.fallbacks)
}

/** rows: local_jobs 줄(id,title,company,category,subcategory,occupation_code,description,representative_image_id,google_types). */
export function auditJobs(rows, { manifest = photoManifestData, log = () => {}, brands = [], plans = new Map() } = {}) {
  const images = manifest.images
  const byId = new Map(images.map((m) => [m.id, m]))
  const usage = new Map()
  for (const r of rows) if (r.representative_image_id) usage.set(r.representative_image_id, (usage.get(r.representative_image_id) ?? 0) + 1)
  const out = { total: rows.length, fixed: 0, fixedFit: 0, fixedUnfit: 0, unfitReasons: {}, proposals: [], needs: new Map(), fallbacks: new Map(), review: new Map(), unchanged: 0, unclassified: 0 }
  for (const j of rows) {
    const plan = plans.get(j.id)
    const profile = plan?.profile ?? rowProfile(j, brands)
    // 사진 분류가 없는 공고(AI 분류 전)는 점검·제안·제작 필요에 넣지 않는다 — 임의 판정 금지, 분류가 채워진 뒤에 같은 규칙으로 다시 본다(건수만 기록).
    if (!profile.classified) { out.unclassified++; continue }
    countSubShortage(out, j, profile, images, brands)
    const fixed = j.representative_image_id ? byId.get(j.representative_image_id) : undefined
    let verdict = null
    if (j.representative_image_id) {
      out.fixed++
      verdict = auditAssigned(profile, fixed)
      if (verdict.fit) out.fixedFit++
      else { out.fixedUnfit++; out.unfitReasons[verdict.reason] = (out.unfitReasons[verdict.reason] ?? 0) + 1 }
    }
    // 개선 제안: 고정 배정이 맞지 않거나(점검 실패) 배정이 비어 있을 때만 새 사진을 제안한다. 맞는 배정은 바꾸지 않는다(불필요한 변경 금지).
    // 중립 고정 배정은 맞는 사진이 생기면 화면이 비켜 주므로(resolveImage) 아래에서 다시 고른다.
    if (verdict?.fit && !fixed?.neutral) { out.unchanged++; continue }
    const sel = plan?.selection ?? selectImage(profile, images, usage)
    if (sel.image) {
      usage.set(sel.image.id, (usage.get(sel.image.id) ?? 0) + 1)
      out.proposals.push({ id: j.id, from: j.representative_image_id ?? null, to: sel.image.id, tier: sel.tier, why: verdict ? `고정 배정 부적합(${verdict.reason})` : '배정 없음', env: profile.env, envConfidence: profile.envConfidence })
    } else {
      out.proposals.push({ id: j.id, from: j.representative_image_id ?? null, to: null, tier: null, why: verdict ? `고정 배정 부적합(${verdict.reason}) · 맞는 사진 없음 → 중립 이미지` : '맞는 사진 없음 → 중립 이미지', env: profile.env, envConfidence: profile.envConfidence })
    }
  }
  log(`[audit] 사진 분류 없음 ${out.unclassified}건(점검·제안 제외)`)
  log(`[audit] 대상 ${out.total}건 · 고정 배정 ${out.fixed}건(적합 ${out.fixedFit} · 부적합 ${out.fixedUnfit}) · 개선 제안 ${out.proposals.length}건(새 사진 ${out.proposals.filter((p) => p.to).length} · 중립 ${out.proposals.filter((p) => !p.to).length})`)
  if (out.fixedUnfit) log(`[audit] 부적합 사유: ${Object.entries(out.unfitReasons).map(([k, n]) => `${k} ${n}건`).join(', ')}`)
  log(`[audit] 분류 확인: ${[...out.review].map(([k,n]) => k + ' ' + n + '건').join(', ') || '없음'}`)
  const needText = [...out.needs].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}건`).join(', ')
  log(`[audit] 제작 필요(업종/환경/직무): ${needText || '없음'}`)
  log(`[audit] 정확한 사진 부족(대체 사진 표시 중): ${[...out.fallbacks].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}건`).join(', ') || '없음'}`)
  for (const p of out.proposals) log(`[audit] #${p.id} ${p.from ?? '(없음)'} → ${p.to ?? '중립'}${p.tier ? ` [${p.tier}]` : ''} — ${p.why}`)
  return out
}

/** 제작 필요 목록을 research_artifacts(kind='image-need')에 기록한다. 같은 이름은 한 줄(덮어쓰기 — 누적 없음).
 *  count = 맞는 사진이 없어 중립 이미지를 보이는 공고 수, fallback = 대체 사진을 보이지만 정확한 사진이 없는 공고 수(따로 셈, 대표 2026-12-15).
 *  이번 계산에 없는 예전 열린 줄은 'closed'로 바꾼다(사진이 들어와 더 필요 없음 — 줄은 지우지 않음). 쓰기 실행(dry-run 아님)에서만 부른다. */
export async function recordNeeds(client, needs, { log = console.log, now = new Date().toISOString(), fallbacks = new Map() } = {}) {
  const prev = (await client.query("select name, payload from public.research_artifacts where kind = 'image-need'")).rows
  let opened = 0, closed = 0
  for (const name of new Set([...needs.keys(), ...fallbacks.keys()])) {
    const before = prev.find((r) => r.name === name)?.payload
    const payload = { status: 'open', count: needs.get(name) ?? 0, ...(fallbacks.has(name) ? { fallback: fallbacks.get(name) } : {}), first_seen: before?.first_seen ?? now, updated: now }
    await client.query("insert into public.research_artifacts (kind, name, payload) values ('image-need', $1, $2::jsonb) on conflict (kind, name) do update set payload = excluded.payload", [name, JSON.stringify(payload)])
    opened++
  }
  for (const r of prev) {
    if (needs.has(r.name) || fallbacks.has(r.name) || r.payload?.status === 'closed') continue
    await client.query("update public.research_artifacts set payload = $2::jsonb where kind = 'image-need' and name = $1", [r.name, JSON.stringify({ ...r.payload, status: 'closed', count: 0, closed_at: now })])
    closed++
  }
  log(`제작 필요 목록 기록: 열림 ${opened}줄 · 닫음 ${closed}줄`)
  return { opened, closed }
}

/** DB에서 점검 대상을 읽는다(읽기 전용). 사진 분류는 저장된 photo_class만 쓴다(새 AI·Google 호출 없음). */
export async function loadAuditRows(client) {
  const { rows } = await client.query(`
    select id, title, company, category, subcategory, occupation_code, images, image_url, company_domain, representative_image_id, photo_class
    from public.local_jobs
    where not admin_hidden and active
    order by id`)
  return rows
}
