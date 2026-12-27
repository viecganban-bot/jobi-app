import { assignRepresentativeImages, parseExclude } from '../scripts/ocr/assign-image.mjs'

// 대표 이미지 고정 배정 실행기 시험(2026-11-27 Lee): 새 공고에 같은 단계 후보 중 가장 적게 쓰인 이미지를 순서대로 배정하고, 한 번 정해진 번호는 이미지가 추가돼도 바뀌지 않는다.
const eq = (a: unknown, b: unknown, note: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${note}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`) }
type Row = { id: number; title: string; company: string; category: string; subcategory: string | null; occupation_code: string | null; description: string; representative_image_id: string | null; photo_class?: unknown }
function fakeClient(rows: Row[]) {
  const updates: Array<[number, string]> = []
  return {
    updates,
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes('group by 1')) {
        const counts = new Map<string, number>()
        for (const r of rows) if (r.representative_image_id) counts.set(r.representative_image_id, (counts.get(r.representative_image_id) ?? 0) + 1)
        return { rows: [...counts].map(([id, n]) => ({ id, n })) }
      }
      if (sql.includes('research_artifacts')) return { rows: [], rowCount: 0 }   // 제작 필요 목록 기록(B단계)
      if (sql.includes('where not admin_hidden and active')) return { rows }   // 전체 점검(B단계) 읽기
      if (sql.includes('select id, title')) { const ex = ((params[0] as number[] | undefined) ?? []); return { rows: rows.filter((r) => !r.representative_image_id && !ex.includes(r.id)) } }
      if (sql.includes('public.job_judgment_write')) {   // 기계 배정 칸 쓰기 입구(#1171 B단계) — 비어 있을 때만(only_if_no_image)
        const p = JSON.parse(String(params[1])) as { representative_image_id: string; only_if_no_image: boolean }
        const row = rows.find((r) => r.id === params[0] && (!p.only_if_no_image || !r.representative_image_id))
        if (!row) return { rows: [{ n: 0 }] }
        row.representative_image_id = p.representative_image_id; updates.push([row.id, row.representative_image_id]); return { rows: [{ n: 1 }] }
      }
      if (sql.includes('update public.local_jobs')) {
        const row = rows.find((r) => r.id === params[0] && !r.representative_image_id)
        if (!row) return { rowCount: 0, rows: [] }
        row.representative_image_id = String(params[1]); updates.push([row.id, row.representative_image_id]); return { rowCount: 1, rows: [] }
      }
      throw new Error('unexpected sql: ' + sql.slice(0, 60))
    },
  }
}
const manifest = {
  images: [
    { id: 'g-guard-001', file: '/a.jpg', group: 'dich_vu', roles: ['540'], env: null, kind: 'ai', origin: 'test', scene: 'test', review: { by: 't', at: '2026-12-14' } },
    { id: 'g-guard-002', file: '/b.jpg', group: 'dich_vu', roles: ['540'], env: null, kind: 'ai', origin: 'test', scene: 'test', review: { by: 't', at: '2026-12-14' } },
    { id: 'g-guard-003', file: '/c.jpg', group: 'dich_vu', roles: ['540'], env: null, kind: 'ai', origin: 'test', scene: 'test', review: { by: 't', at: '2026-12-14' } },
  ],
}
const guard = (id: number): Row => ({ id, title: 'Tuyển nhân viên bảo vệ', company: 'Công ty Bảo vệ ' + id, category: 'dich_vu', subcategory: null, occupation_code: '540', description: 'Công việc\nNhân viên bảo vệ', representative_image_id: null, photo_class: { env: null, product: null, evidence: null, v: 1 } })
const other = (id: number): Row => ({ id, title: 'Tuyển nhân viên văn phòng', company: 'Công ty ' + id, category: 'van_phong', subcategory: null, occupation_code: '4110', description: 'Công việc\nNhập liệu', representative_image_id: null, photo_class: { env: null, product: null, evidence: null, v: 1 } })
const rows = [guard(1), guard(2), guard(3), guard(4), other(5)]
const client = fakeClient(rows)
const quiet = () => {}
const r1 = await assignRepresentativeImages(client, { manifest, log: quiet })
// 순차 배정: 가장 적게 쓰인 이미지를 목록 순서대로 → 001, 002, 003, 001. 목록에 없는 업종(van_phong)은 배정하지 않는다(화면이 기존 선택 그대로).
eq(client.updates, [[1, 'g-guard-001'], [2, 'g-guard-002'], [3, 'g-guard-003'], [4, 'g-guard-001']], 'sequential assignment')
eq(r1, { targets: 5, assigned: 4 }, 'counts')
// 고정: 다시 돌려도(대상은 아직 없는 공고뿐) 이미 정해진 번호는 그대로, 이미지가 추가돼도 기존 배정은 바뀌지 않는다.
const more = { ...manifest, images: [{ id: 'g-guard-000', file: '/z.jpg', group: 'dich_vu', roles: ['540'], env: null, kind: 'ai', origin: 'test', scene: 'test', review: { by: 't', at: '2026-12-14' } }, ...manifest.images] }
const r2 = await assignRepresentativeImages(client, { manifest: more, log: quiet })
eq(r2, { targets: 1, assigned: 0 }, 'only unassigned jobs are targets, other group stays unassigned')
eq(rows.slice(0, 4).map((r) => r.representative_image_id), ['g-guard-001', 'g-guard-002', 'g-guard-003', 'g-guard-001'], 'existing assignments never change')
// 새 공고는 새로 추가된 이미지(가장 적게 쓰임)부터.
rows.push(guard(6))
await assignRepresentativeImages(client, { manifest: more, log: quiet })
eq(rows[5].representative_image_id, 'g-guard-000', 'new job takes the least used (newly added) image')
// dry-run: 쓰기 없이 배정 예정·후보 없는 곳만 알려 준다(대표 2026-11-29). 실제 배정과 같은 계산이어야 한다.
const dryRows = [guard(11), guard(12), other(13)]
const dryClient = fakeClient(dryRows)
const dry = await assignRepresentativeImages(dryClient, { manifest, log: quiet, dryRun: true })
eq(dryClient.updates, [], 'dry-run never writes')
eq(dryRows.map((r) => r.representative_image_id), [null, null, null], 'dry-run leaves ids empty')
eq([dry.planned, dry.noCandidate, dry.shortage], [2, 1, { 'van_phong/-': 1 }], 'dry-run counts and shortage by category/env')
// 직무 코드까지 나눈 안내와 자체 사진 건수(대표 2026-12-02): 후보가 없는 이유가 업종·환경·직무 중 어디인지 로그로 가리고, 공고 자체 사진이 있는 공고는 화면에서 바뀌지 않음을 건수로 보인다.
const dryLog: string[] = []
const photoRows = [{ ...guard(31), has_photo: true } as Row & { has_photo: boolean }, { ...other(32), has_photo: false } as Row & { has_photo: boolean }]
const dryPhoto = await assignRepresentativeImages(fakeClient(photoRows), { manifest, log: (l: string) => dryLog.push(l), dryRun: true })
eq(dryPhoto.ownPhoto, 1, 'dry-run counts targets that already have their own photo')
eq(dryLog.some((l) => l.includes('업종/환경/직무') && l.includes('van_phong/-/4110 1건')), true, 'dry-run shows shortage by category/env/role code')
const real = await assignRepresentativeImages(fakeClient([guard(21), guard(22), other(23)]), { manifest, log: quiet })
eq(real.assigned, dry.planned, 'dry-run plan equals what a real run assigns')
// 제외 지정(대표 2026-12-02): 지정한 공고는 대상에서 빠지고(쓰기·예정 모두 없음) 나머지는 같은 규칙으로 배정된다. 번호는 코드가 아니라 실행 입력으로만 받는다.
eq(parseExclude(''), [], 'empty exclude'); eq(parseExclude(' 4982 , 5157,4982 '), [4982, 5157], 'exclude list parsed and deduplicated')
for (const bad of ['4982;drop', '4982,', 'abc', '49 82']) { let threw = false; try { parseExclude(bad) } catch { threw = true } eq(threw, true, 'bad exclude input stops the run: ' + bad) }
const exRows = [guard(41), guard(42), guard(43)]
const exClient = fakeClient(exRows)
const exLog: string[] = []
const exDry = await assignRepresentativeImages(exClient, { manifest, log: (l: string) => exLog.push(l), dryRun: true, exclude: [42] })
eq([exDry.targets, exDry.planned], [2, 2], 'excluded job is not a target in dry-run')
eq(exLog.some((l) => l.includes('제외 지정 1건') && l.includes('#42')), true, 'dry-run lists the excluded job numbers')
await assignRepresentativeImages(exClient, { manifest, log: quiet, exclude: [42] })
eq(exRows.map((r) => r.representative_image_id), ['g-guard-001', null, 'g-guard-002'], 'excluded job keeps an empty image id, others are assigned as usual')
console.log('assign-image: sequential, fixed, add-safe, dry-run and exclude assignment checks passed')

// 전용 사진 등록 시에만 활성 브랜드와 별칭을 한 번 읽는다.
{
  const rows = [{ ...guard(77), company: 'Demo Alias' }, guard(78)]
  const db = fakeClient(rows)
  const original = db.query
  const query = async (sql: string, args: unknown[]) => {
    if (sql.includes('public.job_brands')) return { rows: [{ id: '9', name: 'Demo', category: 'retail', domain: 'example.org' }] }
    if (sql.includes('public.job_brand_aliases')) return { rows: [{ brand_id: '9', alias: 'Demo Alias' }] }
    return original(sql, args)
  }
  const images = [...manifest.images, { ...manifest.images[0], id: 'exclusive', brand_id: 9 }]
  await assignRepresentativeImages({ query }, { manifest: { images }, log: quiet })
  eq(db.updates, [[77, 'exclusive'], [78, 'g-guard-001']], 'matching brand only, existing fixed writer')
}

// 맞지 않는 고정 배정 교체(대표 2026-12-15 "그럼 바꿔야지"): 수동 배정 실행(replaceUnfit)에서만 부적합 공용 사진을 맞는 사진(없으면 중립)으로 바꾼다.
// 기본 호출(30분 자동 실행)은 바꾸지 않고, 사업장·브랜드 사진 배정과 제외 지정 공고는 그대로이며, dry-run은 쓰지 않는다.
{
  const office = { ...manifest.images[0], id: 'g-office-001', group: 'van_phong', roles: ['4110'] }
  const workplace = { ...manifest.images[0], id: 'wp-office', group: 'van_phong', roles: ['4110'], kind: 'real', workplace_ref: 'job-images/x.jpg' }
  const images = [...manifest.images, office, workplace]
  const make = () => [
    { ...guard(61), representative_image_id: 'g-office-001' },   // 경비 공고에 사무실 사진 → 경비 사진으로
    { ...guard(62), representative_image_id: 'g-guard-002' },    // 맞음 → 그대로
    { ...guard(63), representative_image_id: 'wp-office' },      // 사업장 사진 → 보호
    { ...guard(64), representative_image_id: 'g-office-001' },   // 제외 지정 → 그대로
    { ...guard(65), occupation_code: '5120', title: 'Tuyển phụ bếp', description: 'Công việc\nPhụ bếp', category: 'am_thuc_do_uong', representative_image_id: 'g-guard-001' },   // 맞는 사진 없음 → 중립
  ]
  const scoped = (rows: Row[]) => { const c = fakeClient(rows); const q = c.query; return { updates: c.updates, async query(sql: string, p: unknown[] = []) { if (sql.startsWith('select id from public.local_jobs')) { const ex = (p[0] as number[]) ?? []; return { rows: rows.filter((r) => !ex.includes(r.id)).map((r) => ({ id: r.id })) } } return q(sql, p) } } }
  const plain = make(); const pc = scoped(plain)
  await assignRepresentativeImages(pc, { manifest: { images }, log: quiet })
  eq(pc.updates, [], 'default run never replaces an existing id')
  const dryRows = make(); const dc = scoped(dryRows); const dlog: string[] = []
  const d = await assignRepresentativeImages(dc, { manifest: { images }, log: (l: string) => dlog.push(l), dryRun: true, exclude: [64], replaceUnfit: true })
  eq([dc.updates, d.replacePlanned], [[], 2], 'dry-run lists replacements without writing')
  eq(dlog.some((l) => l.includes('#61 교체 예정: g-office-001 → g-guard')), true, 'dry-run shows from → to')
  const live = make(); const lc = scoped(live)
  const r = await assignRepresentativeImages(lc, { manifest: { images }, log: quiet, exclude: [64], replaceUnfit: true })
  eq(r.replaced, 2, 'apply replaces the unfit ones')
  eq(live.map((x) => x.representative_image_id).map((v, i) => i === 0 ? String(v).startsWith('g-guard') : v), [true, 'g-guard-002', 'wp-office', 'g-office-001', 'neutral-khac'], 'fit kept, workplace/excluded protected, no-fit → neutral')
  console.log('assign-image: unfit replacement checks passed')
}
