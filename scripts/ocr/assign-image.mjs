// 대표 이미지 고정 배정 실행기 — Lee 2026-11-27 (직무 중심 대표 이미지 3단계). 규칙: src/lib/imageMatch.ts (화면과 같은 selectImage).
// 대상: 기준 시각 이후 공고 중 representative_image_id가 아직 없는 공고(관리자 숨김 제외). 기존 공고는 자동으로 건드리지 않고(autoScope), 맞는 번호는 다시 바꾸지 않는다.
// 맞지 않는 고정 배정 교체(대표 2026-12-15 "그럼 바꿔야지"): 수동 배정 실행(이 파일 직접 실행 = job-ocr-check assign_images, dry-run → 대표 확인 → apply)에서만
// 전체 점검(image-audit)이 부적합으로 본 공용 사진 배정을 화면과 같은 선택(맞는 사진, 없으면 중립)으로 바꾼다. 사업장·브랜드 사진 배정·분류 없는 공고·기준 틀·제외 지정 공고는 바꾸지 않는다.
// 같은 단계 후보 중 가장 적게 배정된 이미지를 순서대로 고른다. 배정할 이미지가 없으면(기존 선택·중립 기본) 비워 둔다 — 화면이 지금처럼 계산한다.
// 이 파일은 업종 단계(business-type.mjs)가 같은 DB 연결로 부른다(새 워크플로·새 단계 없음). 직접 실행도 가능: SUPABASE_DB_URL=… node … scripts/ocr/assign-image.mjs
import { selectImage } from '../../src/lib/imageMatch.ts'
import { photoManifestData } from '../../src/lib/cardPhoto.ts'
import { autoScope } from '../ops/auto-cutoff.mjs'
import { auditJobs, loadAuditRows, recordNeeds, rowProfile, photoBrands, needsClassification } from './image-audit.mjs'

// dryRun(대표 2026-11-29 "운영 DB 변경 전 dry-run"): 쓰기 없이 같은 계산으로 배정 예정·이미지별 사용 수·후보 없는 업종/환경(= 사진 공급이 필요한 곳)만 기록한다.
// 켜는 법: 옵션 dryRun 또는 환경 변수 ASSIGN_DRY_RUN=1. 평소 실행(쓰기)은 그대로다.
/** 배정에서 뺄 공고 번호(대표 2026-12-02: 기존 보호 공고 지정). 수동 실행 입력(ASSIGN_EXCLUDE, 쉼표로 구분한 숫자)으로만 받는다 — 공고 번호를 코드에 적지 않는다. 숫자·쉼표 말고는 실행을 멈춘다. */
export function parseExclude(text) {
  const t = String(text ?? '').trim()
  if (!t) return []
  if (!/^\d{1,12}(\s*,\s*\d{1,12})*$/.test(t)) throw new Error('ASSIGN_EXCLUDE 형식 오류 — 공고 번호를 쉼표로만 적는다: ' + t.slice(0, 40))
  return [...new Set(t.split(',').map((x) => Number(x.trim())))]
}

export const NEUTRAL_IMAGE_ID = 'neutral-khac'

/** 부적합 고정 배정 교체 계획: 전체 점검의 개선 제안 중 '이미 배정된 공용 사진'만 고른다(사업장·브랜드 사진은 보호, 같은 번호면 그대로). scope = 바꿔도 되는 공고 번호(자동 처리 범위·제외 지정 반영). */
export function replacementPlan(proposals, { manifest = photoManifestData, scope = new Set() } = {}) {
  const byId = new Map(manifest.images.map((m) => [m.id, m]))
  const plan = []
  for (const p of proposals) {
    if (!p.from || !scope.has(Number(p.id))) continue
    const fixed = byId.get(p.from)
    if (fixed && (fixed.workplace_ref || fixed.brand_id != null)) continue
    const to = p.to ?? NEUTRAL_IMAGE_ID
    if (to !== p.from) plan.push({ id: p.id, from: p.from, to, why: p.why })
  }
  return plan
}

async function replaceUnfitAssignments(client, audit, { manifest, dryRun, exclude, log }) {
  const { rows } = await client.query(`select id from public.local_jobs where not admin_hidden and ${autoScope()} and id <> all($1::bigint[])`, [exclude])
  const plan = replacementPlan(audit.proposals, { manifest, scope: new Set(rows.map((r) => Number(r.id))) })
  let replaced = 0
  for (const r of plan) {
    if (dryRun) { log(`[dry-run] #${r.id} 교체 예정: ${r.from} → ${r.to} — ${r.why}`); continue }
    const w = await client.query('select public.job_judgment_write($1, $2::jsonb) as n', [r.id, JSON.stringify({ representative_image_id: r.to })])   // 같은 쓰기 입구, 덮어쓰기
    if (w.rows[0]?.n) { replaced++; log(`#${r.id} 대표 이미지 교체: ${r.from} → ${r.to}`) }
  }
  log(`${dryRun ? '[dry-run] ' : ''}맞지 않는 고정 배정 교체: ${dryRun ? '예정' : '교체'} ${dryRun ? plan.length : replaced}건`)
  return dryRun ? plan.length : replaced
}

export async function assignRepresentativeImages(client, { log = console.log, manifest = photoManifestData, dryRun = process.env.ASSIGN_DRY_RUN === '1', exclude = parseExclude(process.env.ASSIGN_EXCLUDE), replaceUnfit = false } = {}) {
  const brands = manifest.images.some(m => m.brand_id != null) ? await photoBrands(client) : []
  const plans = new Map()
  const usage = new Map((await client.query('select representative_image_id as id, count(*)::int as n from public.local_jobs where representative_image_id is not null group by 1')).rows.map((r) => [r.id, Number(r.n)]))
  const { rows } = await client.query(`
    select id, title, company, category, subcategory, occupation_code, images, photo_class,
           (jsonb_typeof(images) = 'array' and jsonb_array_length(images) > 0) as has_photo   -- 공고 자체 사진 유무(첨부 파일 보유 건수. 포스터와 검수된 사업장 사진은 구분한다)
    from public.local_jobs
    where representative_image_id is null and not admin_hidden and ${autoScope()}
      and id <> all($1::bigint[])   -- 수동 실행 입력으로 지정한 제외 공고(없으면 빈 목록)
    order by id`, [exclude])
  if (exclude.length) log(`${dryRun ? '[dry-run] ' : ''}제외 지정 ${exclude.length}건(배정하지 않음): ${exclude.map((n) => '#' + n).join(', ')}`)
  let set = 0, noCandidate = 0, missed = 0, planned = 0
  const shortage = new Map() // 후보가 없는 '업종/환경' → 공고 수(사진을 더 넣어야 하는 곳)
  const shortageRole = new Map() // 같은 곳을 직무 코드까지 나눈 것(사진 후보는 직무 코드가 맞아야 해서, 원인이 업종·환경·직무 중 어디인지 로그만으로 가린다)
  let ownPhoto = 0 // 대상 중 공고 자체 사진이 있는 공고(실제 기업 사진은 바뀌지 않는다)
  let unclassified = 0 // 사진 분류(photo_class)가 아직 없는 공고 — 임의로 배정하지 않는다(분류 단계가 채운 뒤 배정, 대표 2026-12-14)
  for (const j of rows) {
    const input = rowProfile(j, brands)   // 화면과 같은 공고 분류(저장된 사진 분류만)
    if (!input.classified) { plans.set(j.id, { profile: input }); unclassified++; continue }
    const selection = selectImage(input, manifest.images, usage)
    plans.set(j.id, { profile: input, selection })
    const id = selection.image?.id
    if (j.has_photo) ownPhoto++
    if (!id) {
      noCandidate++
      if (needsClassification(input, selection)) continue
      const key = `${input.industry ?? '-'}/${input.env ?? '-'}`
      shortage.set(key, (shortage.get(key) ?? 0) + 1)
      const roleKey = `${key}/${input.roleCode ?? '-'}`
      shortageRole.set(roleKey, (shortageRole.get(roleKey) ?? 0) + 1)
      continue
    }
    if (dryRun) { usage.set(id, (usage.get(id) ?? 0) + 1); planned++; log(`[dry-run] #${j.id} 배정 예정: ${id}`); continue }
    // 이미 다른 실행이 정했으면(null 아님) 덮어쓰지 않는다.
    const w = await client.query('select public.job_judgment_write($1, $2::jsonb) as n', [j.id, JSON.stringify({ representative_image_id: id, only_if_no_image: true })])   // 기계 배정 칸 쓰기 입구(#1171 B단계)
    if (w.rows[0]?.n) { usage.set(id, (usage.get(id) ?? 0) + 1); set++; log(`#${j.id} 대표 이미지 배정: ${id}`) } else missed++
  }
  const shortageText = [...shortage].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}건`).join(', ')
  const shortageRoleText = [...shortageRole].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}건`).join(', ')
  if (dryRun) {
    const perImage = [...usage].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}=${n}`).join(', ')
    log(`[dry-run] 사진 분류가 없어 배정하지 않음 ${unclassified}건`)
    log(`[dry-run] 대표 이미지 배정: 대상 ${rows.length}건 · 배정 예정 ${planned}건 · 배정할 이미지 없음 ${noCandidate}건 (쓰기 없음)`)
    log(`[dry-run] 배정 뒤 이미지별 사용 수: ${perImage || '없음'}`)
    log(`[dry-run] 사진 공급이 필요한 곳(업종/환경): ${shortageText || '없음'}`)
    log(`[dry-run] 같은 곳을 직무 코드까지 나눈 것(업종/환경/직무): ${shortageRoleText || '없음'}`)
    log(`[dry-run] 대상 중 공고 자체 사진이 있는 공고 ${ownPhoto}건(첨부 파일 유지) · 배정은 비어 있는 공고에만, 이미 배정된 번호는 안 바꿈`)
    // 전체 점검(대표 2026-12-14 이미지 체계 재설계 B단계): 이미 고정 배정된 사진도 같은 목록 v2 규칙으로 대조한다 — 읽기 전용 계산, 아무것도 바꾸지 않는다.
    const audit = auditJobs(await loadAuditRows(client), { manifest, log, brands, plans })
    const replacePlanned = replaceUnfit ? await replaceUnfitAssignments(client, audit, { manifest, dryRun, exclude, log }) : 0
    return { targets: rows.length, assigned: 0, planned, noCandidate, shortage: Object.fromEntries(shortage), ownPhoto, replacePlanned, audit: { total: audit.total, fixedUnfit: audit.fixedUnfit, proposals: audit.proposals.length } }
  }
  // 제작 필요 목록(research_artifacts image-need) 갱신 — 공고·화면은 바꾸지 않고 목록 한 곳만 쓴다(같은 줄 덮어쓰기, 필요 없어진 줄은 closed).
  let audit = auditJobs(await loadAuditRows(client), { manifest, log, brands, plans })
  const replaced = replaceUnfit ? await replaceUnfitAssignments(client, audit, { manifest, dryRun, exclude, log }) : 0
  if (replaced) audit = auditJobs(await loadAuditRows(client), { manifest, brands })   // 교체 뒤 상태로 제작 필요 목록을 기록
  await recordNeeds(client, audit.needs, { log, fallbacks: audit.fallbacks })
  log(`사진 분류가 없어 배정하지 않음 ${unclassified}건`)
  log(`대표 이미지 배정: 대상 ${rows.length}건 · 배정 ${set}건 · 배정할 이미지 없음 ${noCandidate}건 · 이미 정해져 건너뜀 ${missed}건`)
  if (shortageText) log(`배정할 이미지가 없는 곳(업종/환경): ${shortageText}`)
  if (shortageRoleText) log(`같은 곳을 직무 코드까지 나눈 것(업종/환경/직무): ${shortageRoleText}`)
  return replaceUnfit ? { targets: rows.length, assigned: set, replaced } : { targets: rows.length, assigned: set }
}

if (process.argv[1]?.endsWith('/assign-image.mjs')) {
  const { SUPABASE_DB_URL } = process.env
  if (!SUPABASE_DB_URL) { console.error('SUPABASE_DB_URL 필요'); process.exit(1) }
  const { default: pg } = await import('pg')
  const client = new pg.Client({ connectionString: SUPABASE_DB_URL })
  await client.connect()
  try { await assignRepresentativeImages(client, { replaceUnfit: true }) } finally { await client.end() }
}
