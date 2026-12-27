// 받는 곳 종단 검증(작업 그룹 #1503 5-3): 가짜 원문 1건 → 받는 곳 요청 처리(api/intake.js) → AI 판독 → 위치 확인 → 등록 → 공개 → 공개 조회 → 앱 화면.
// 격리 스택 전용 — 운영 DB·운영 열쇠·운영 주소를 쓰지 않는다(로컬 주소가 아니면 시작 전에 중단). 실제로 도는 것:
//   받는 곳 요청 처리(열쇠 확인·칸 거르기) → 판정 엔진 → 위치 확인(precheckLocation·runLocationJob — 위치 원본 쓰기·위치 판정·중복 판정은 실제 DB 함수)
//   → 등록 입구 ingest_job → 검사표 → job_intake_publish → 비로그인 공개 조회(PostgREST) → 실제 브라우저의 앱 상세·앱 첫 화면.
// 가짜인 것: AI 답(회사·주소·직업·급여·칸 판정)과 바깥 지도 응답(Google 장소 2곳은 답하고 1곳은 '없음' — 지점 부분 실패 사례).
// 7번(대표 2026-12-12): 대표 제공 글 실행(crawler/intake_manual.py)이 보내는 묶음(기준 사례 파일 — crawler/test_intake_manual.py가 실제 변환 결과와 대조)을 그대로 보내
//   Facebook 형식·출처 기록이 거절 없이 등록·공개되고, 같은 회사의 두 지점이 서로 다른 지점 번호로 저장되는지 본다(#7687·#7691 사례).
// 출력에는 통과 여부·공고 번호·걸린 시간만 낸다(열쇠·전화번호 숫자는 내지 않는다).
import { readFileSync } from 'node:fs'
import { ensurePreload, PRELOAD, API, ANON, SERVICE, DB, BASE, local, requireLocalStack, rec, sql, finish } from '../ci/local-stack-kit.mjs'
ensurePreload(import.meta.url)
requireLocalStack()
const LIMIT_MS = 180_000   // 대표 확정 기준: 읽은 시각부터 앱에 보일 때까지 3분
const anon = async (path) => { const r = await fetch(`${API}/rest/v1/${path}`, { headers: { apikey: ANON, authorization: `Bearer ${ANON}` } }); return r.ok ? r.json() : null }

const RUN = Date.now().toString(36).toUpperCase()
const PHONE = '0912345678', KEY = `e2e-${RUN}-`.padEnd(40, 'k')
const COMPANY = `CÔNG TY TNHH FLOW${RUN} VINA`
const ADDR = { a: `Lô A${RUN}, KCN Yên Phong, Bắc Ninh`, b: `Lô B${RUN}, KCN Quế Võ, Bắc Ninh`, c: `Lô C${RUN}, KCN Tiên Sơn, Bắc Ninh` }
const TITLE = `Tuyển công nhân đóng gói FLOW${RUN}`
const TEXT = [`${COMPANY} tuyển công nhân đóng gói`, 'Mô tả công việc:', '- Đóng gói linh kiện điện tử', 'Quyền lợi:', '- Lương 8 - 10 triệu/tháng', 'Thời gian làm việc: 8h - 17h',
  'Địa điểm làm việc:', `- ${ADDR.a}`, `- ${ADDR.b}`, `- ${ADDR.c}`, `Liên hệ: ${PHONE}`].join('\n')
const post = () => ({ source: 'muaban', source_url: `https://src.example/intake-flow/${RUN}`, title: TITLE, company: COMPANY, location: 'Bắc Ninh',
  description: `[source:muaban] ${TEXT}`, source_text: TEXT, employer_phone: PHONE, images: [], job_id: 1, update_fields: ['active'] })   // 끝의 두 칸은 받는 곳이 버려야 하는 칸

// 대표 제공 글 실행이 보내는 묶음 — 기준 사례 파일 그대로(RUNID만 이 실행 값으로, 글 주소는 실행마다 다른 글 번호로)
const M_COMPANY = `CÔNG TY TNHH MANUAL${RUN} VINA`, M_PHONE = '0912345679', M_SOURCE = '대표 제공(원문 Facebook 등)'
const M_ADDR = { m1: `Lô M1${RUN}, KCN Yên Phong, Bắc Ninh`, m2: `Lô M2${RUN}, KCN Quế Võ, Bắc Ninh` }
const MANUAL = JSON.parse(readFileSync(new URL('../../crawler/fixtures/intake_manual_sample.json', import.meta.url), 'utf8').replaceAll('RUNID', RUN)).job
const manualPost = { ...MANUAL, posted_at: new Date().toISOString().slice(0, 10), source_url: `${MANUAL.source_url}${Date.now()}` }
const isManual = (text) => String(text ?? '').includes(`MANUAL${RUN}`)

/** 요청 한 번(서버리스 함수가 받는 모양 그대로) */
const call = async (handler, { token, body }) => {
  const out = { status: 0, body: null }
  const res = { setHeader() {}, status(c) { out.status = c; return res }, json(b) { out.body = b; return res } }
  await handler({ method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res)
  return out
}

let browser
try {
  const { createClient } = await import('@supabase/supabase-js')
  const { createIntakeHandler } = await import('../../api/intake.js')
  const { finishParts, receiveOne } = await import('../../api/_lib/intake-runtime.mjs')
  const { usesIntake } = await import('../../api/_lib/intake-store.ts')
  const { precheckLocation, readLocationOnly } = await import('../../api/_lib/auto-location-runtime.mjs')
  const { fillStamps } = await import('../ocr/fill-scope.mjs')
  const { KIND_RULES } = await import('../../src/lib/jobDetailFill.ts')
  const db = createClient(API, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } })
  // 격리 DB가 등록 때 바깥(위치 확인 서버)을 부르지 않게 출입증을 지운다(격리 DB 전용 — 로컬 주소가 아니면 위에서 이미 중단).
  try { sql(`delete from vault.secrets where name = 'map_r1_hook_token'`) } catch { /* 대역 스키마에는 없을 수 있음 */ }

  // ── 가짜 바깥: 지도(Google 장소 A·B만 안다, C는 어디에도 없음)·AI 답 ──
  const mapCalls = { google: 0, vietmap: 0 }
  const place = (tag, lat, lng, name = `FLOW${RUN} Vina`, address = ADDR[tag]) => ({ id: `flow-${RUN}-${tag}`, displayName: { text: name }, formattedAddress: address, location: { latitude: lat, longitude: lng }, types: ['manufacturer'], primaryType: 'manufacturer' })
  const google = async (text) => {
    mapCalls.google += 1
    if (String(text).includes(`M1${RUN}`)) return { places: [place('m1', 21.2101, 105.9611, `MANUAL${RUN} Vina`, M_ADDR.m1)] }
    if (String(text).includes(`M2${RUN}`)) return { places: [place('m2', 21.1611, 106.1411, `MANUAL${RUN} Vina`, M_ADDR.m2)] }
    if (String(text).includes(`A${RUN}`)) return { places: [place('a', 21.2051, 105.9553)] }
    if (String(text).includes(`B${RUN}`)) return { places: [place('b', 21.1532, 106.1508)] }
    return { places: [] }
  }
  const request = async () => { mapCalls.vietmap += 1; return null }
  const asked = (prompt) => JSON.parse(prompt.split('LINES (JSON array; copy each string exactly into "line"):\n')[1].split('\n\nFULL AD:')[0])
  const readers = {
    readCompanyByAi: async ({ text } = {}) => ({ name: isManual(text) ? M_COMPANY : COMPANY }), readWorkplaceByAi: async () => ({ name: '' }),
    readAddressesByAi: async ({ text } = {}) => ({ addresses: isManual(text) ? [M_ADDR.m1, M_ADDR.m2] : [ADDR.a, ADDR.b, ADDR.c] }),
    readOccupationByAi: async () => ({ code: '82022', evidence: 'Đóng gói linh kiện điện tử' }), readWorkDaysByAi: async () => ({ work_days: '' }),
  }
  const STAMPS = fillStamps(KIND_RULES, readFileSync(new URL('../ocr/detail-fill.mjs', import.meta.url), 'utf8'))
  const handler = createIntakeHandler({
    keyName: (token) => (token === KEY ? 'e2e' : null),
    accepts: (source) => usesIntake(source),  // 실제 판정 그대로(한국 수집원만 거절)
    receive: (job, times) => receiveOne(db, job, { times, baseUrl: API, readers, readPoster: async () => null,
      precheck: (input) => precheckLocation(db, request, input, null, google), readAddress: async (input) => readLocationOnly(input),
      finish: { ...finishParts(db, { request, google }),
        // 공개 조회 확인 부품(4-5b): 운영과 같은 부품을 격리 스택의 공개용 연결(비로그인 열쇠)로 — 위 기존 부품은 그대로
        listed: finishParts(db, { request, google, publicDb: createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } }) }).listed,
        readPayTime: async () => ({ salary: { salary: '8 - 10 triệu/tháng', period: 'month', evidence: ['8 - 10 triệu/tháng'] }, work: { hours: '8h - 17h', shiftType: 'day' }, reason: 'ok' }),
        classify: async (prompt) => ({ kinds: asked(prompt).map((line) => ({ line, section: '07' })), benefits: [] }),
        fillStamps: () => STAMPS } }),
    dryRun: async () => { throw new Error('이 검증에서는 쓰지 않는다') },
  })

  // ── 1. 열쇠 없는·틀린 요청은 아무것도 하지 않는다 ──
  {
    const before = sql(`select count(*) from public.local_jobs`)
    const none = await call(handler, { body: { job: post() } }), wrong = await call(handler, { token: 'x'.repeat(40), body: { job: post() } })
    rec('K1', '열쇠 없음·틀린 열쇠 → 401, 공고 수 그대로', none.status === 401 && wrong.status === 401 && sql(`select count(*) from public.local_jobs`) === before, `${none.status}/${wrong.status}`)
  }

  // ── 2. 원문 1건 보내기 → 같은 요청 안에서 공개까지 ──
  const read_at = new Date().toISOString(), t0 = Date.parse(read_at)
  const sent = await call(handler, { token: KEY, body: { job: post(), read_at } })
  const tDone = Date.now()
  const r = sent.body ?? {}
  const ids = Array.isArray(r.job_ids) ? r.job_ids : []
  rec('R1', '받는 곳 답: 등록 2건(찾은 지점 A·B) + 모두 공개, 못 찾은 지점은 등록하지 않음', sent.status === 200 && r.status === 'registered' && ids.length === 2 && (r.published ?? []).length === 2 && !(r.unpublished ?? []).length,
    `HTTP ${sent.status} · ${JSON.stringify({ status: r.status, job_ids: r.job_ids, published: r.published, unpublished: r.unpublished, held: r.held_branches, reason: r.reason })}`)
  rec('R2', '답에 원문·전화번호·주소가 없다(처리 결과와 시각뿐)', !JSON.stringify(r).includes(PHONE) && !JSON.stringify(r).includes('KCN'))
  if (ids.length) {
    const rows = JSON.parse(sql(`select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'active', j.active, 'origin', j.origin, 'location', j.location, 'screen_after', j.ocr_check->'inspect'->'screen_after', 'salary', j.salary,
      'pins', (select jsonb_agg(jsonb_build_object('kind', w.point_kind, 'verified', w.location_verified, 'source', w.geocode_source, 'lat', w.lat)) from public.job_work_locations w where w.job_id = j.id)) order by j.id), '[]') from public.local_jobs j where j.id in (${ids.join(',')})`))
    rec('D0', '저장 뒤 재검색 없이 지점별 사전 확인 좌표와 판독 시각을 그대로 사용',
      sql(`select count(distinct r.job_id) from public.job_ingest_raw r
        join public.map_r1_location_jobs m on m.job_id = r.job_id
        where r.job_id in (${ids.map(Number).join(',')})
          and jsonb_array_length(r.submitted->'_intake_points') = 1
          and r.submitted->'_intake_points'->0->>'checkedAt' = m.provider_result->>'checkedAt'
          and r.submitted->'_intake_points'->0->>'address' = m.provider_result->>'address'
          and r.submitted->'_intake_points'->0->'lat' = m.provider_result->'lat'
          and r.submitted->'_intake_points'->0->'lng' = m.provider_result->'lng'`) === '2')
    // 지점별 독립 공고: 공고 하나에 근무지 한 줄, 서로 다른 지점
    rec('D1', '지점별 독립 공고: 공고마다 확정 핀 1개(Google 채택 좌표), 두 공고의 근무지가 서로 다름',
      rows.length === 2 && rows.every((x) => x.pins?.length === 1 && x.pins[0].kind === 'exact' && x.pins[0].verified === true && x.pins[0].lat != null) && rows[0].location !== rows[1].location
        && rows.some((x) => x.location.includes(`A${RUN}`)) && rows.some((x) => x.location.includes(`B${RUN}`)), rows.map((x) => `${x.id}:${JSON.stringify(x.pins)}`).join(' ') + ' · 위치 대기 줄 ' + sql(`select coalesce(string_agg(job_id || ':' || state || '/' || calls || '/' || (snapshot = public.map_r1_snapshot(job_id)), ' '), '') from public.map_r1_location_jobs where job_id in (${ids.join(',')})`))
    rec('D2', '두 공고 모두 공개 + 수집 공고 + 공개 뒤 감사 대상 표시 + 급여 칸 채움', rows.every((x) => x.active === true && x.origin === 'crawler' && x.screen_after === true && x.salary), rows.map((x) => `${x.active}/${x.origin}/${x.screen_after}`).join(' '))
    rec('D3', '수집기가 보낸 기존 공고 지정 칸(job_id·update_fields)은 버려졌다 — 공고 1번을 건드리지 않고 새 번호로 등록', !ids.includes(1))
    // 원본 보관 줄(같은 원문 지문의 줄 전부)의 이력: 받음 → 지점 못 찾음 기록 → 저장
    const history = JSON.parse(sql(`select coalesce(jsonb_agg(h order by h->>'at'), '[]') from public.research_artifacts a, jsonb_array_elements(a.meta->'history') h where a.kind = 'crawl-source'
      and a.meta->>'text_sha256' = (select meta->>'text_sha256' from public.research_artifacts where kind = 'crawl-source' and meta::text like '%${read_at}%' limit 1)`))
    const lost = history.filter((h) => h.outcome === 'stores_not_found')
    rec('D4', '못 찾은 지점(C)은 대략 위치로 채우지 않고 원본 이력에 지점 기록으로 남는다(stores_not_found)', lost.length === 1 && (lost[0].skipped ?? []).length === 1 && String(lost[0].skipped[0]).includes(`C${RUN}`), `기록 ${lost.length}개 · 원인 ${JSON.stringify(lost[0]?.kinds ?? [])}`)
    rec('D5', `못 찾은 지점은 공고로 등록되지 않았다(이 원문의 공고 = 2건)`, sql(`select count(*) from public.local_jobs where source_url like '%intake-flow/${RUN}%'`) === '2')
    rec('D6', '원본 이력: 읽은 시각·받은 시각·저장 시각이 남는다(공고 2건 모두 저장 기록)', history.some((h) => h.read_at === read_at && h.received_at) && ids.every((id) => history.some((h) => h.job_id === id && h.saved_at)),
      history.map((h) => h.outcome ?? h.stage).join(' → '))
    // 공개 조회에 처음 나온 시각(4-5b): 받는 곳이 공개 직후 비로그인 공개 조회(실제 PostgREST·실제 공개 권한)로 확인해 저장 기록에 남긴다
    const stored = history.filter((h) => h.outcome === 'ingested')
    rec('D7', '원본 이력: 공개 시각 뒤에 공개 조회에 처음 나온 시각이 남는다(공고 2건 모두)', stored.length === 2 && stored.every((h) => h.published_at && h.listed_at && h.listed_at >= h.published_at),
      stored.map((h) => `${h.job_id}:${h.listed_at ? '기록' : h.listed === false ? '공개 조회에 없음' : '없음'}`).join(' '))

    // ── 3. 공개 조회(비로그인) ──
    const seen = await anon(`local_jobs?select=id,title&id=in.(${ids.join(',')})`)
    const tPublic = Date.now()
    rec('P1', '비로그인 공개 조회에 두 공고가 나온다', Array.isArray(seen) && seen.length === 2)
    const leaked = await anon(`local_jobs?select=source_url&id=in.(${ids.join(',')})`)
    rec('P2', '공개 조회로 원문 주소(source_url)는 읽지 못한다', leaked === null || leaked.every((x) => !x.source_url), leaked === null ? '칸 거절' : '빈 값')

    // ── 4. 앱 화면(실제 브라우저, 비로그인) ──
    const { chromium } = await import('playwright')
    browser = await chromium.launch(process.env.E2E_CHROMIUM_PATH ? { executablePath: process.env.E2E_CHROMIUM_PATH } : {})
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage()
    // 격리 스택: 빌드된 사이트가 부르는 DB 주소를 로컬 스택으로 보낸다(화면 감사 검증과 같은 방식)
    await page.route(/\/rest\/v1\//, async (route) => {
      const u = new URL(route.request().url())
      if (local(u.href)) return route.continue()
      const headers = { ...route.request().headers(), apikey: ANON, authorization: `Bearer ${ANON}` }
      try { return await route.fetch({ url: `${API}${u.pathname}${u.search}`, headers }).then((response) => route.fulfill({ response })) } catch { return route.abort() }
    })
    let detailOk = 0
    for (const id of ids) {
      await page.goto(`${BASE}/app/viec-lam/sb-${id}`, { waitUntil: 'domcontentloaded' })
      const shown = await page.getByText(TITLE, { exact: false }).first().waitFor({ timeout: 20000 }).then(() => true, () => false)
      const text = shown ? await page.locator('body').innerText() : ''
      if (shown && !text.replace(/\D/g, '').includes(PHONE)) detailOk += 1
    }
    rec('A1', '앱 상세 화면에 두 공고가 뜨고 화면 글자에 전화번호 숫자가 없다', detailOk === 2, `${detailOk}/2`)
    await page.goto(`${BASE}/app/`, { waitUntil: 'domcontentloaded' })
    const listed = await page.getByText(TITLE, { exact: false }).first().waitFor({ timeout: 20000 }).then(() => true, () => false)
    const tApp = Date.now()
    rec('A2', '앱 첫 화면(새로 연 앱) 목록에 새 공고가 보인다', listed)

    // ── 5. 걸린 시간(읽은 시각 → 받는 곳 처리 끝 → 공개 조회 → 앱 화면) ──
    const s = (ms) => `${(ms / 1000).toFixed(1)}초`
    rec('T1', '읽은 시각부터 앱에 보일 때까지 3분 안(가짜 AI·가짜 지도라 실제 바깥 응답 시간은 들어 있지 않다 — 실제 시간은 저장 없는 시험 실행 기록)', listed && tApp - t0 < LIMIT_MS,
      `받는 곳 처리 ${s(tDone - t0)} · 공개 조회까지 ${s(tPublic - t0)} · 앱 화면까지 ${s(tApp - t0)}`)
  }

  // ── H. 보류함 다시 확인(#1503 7-3): 지도 장애로 보류된 글은 다음 글을 받을 때 같은 처리로 다시 확인돼, 같은 보류 줄에서 등록으로 바뀐다(새 줄·새 경로 없음) ──
  {
    // 이 실행만의 수집원 이름(경로는 Muaban) — 격리 DB에 남아 있는 다른 시험의 보류 줄을 건드리지 않게 이 이름의 줄만 다시 확인한다. 공개 시도는 위 구역이 본다(여기서는 등록까지).
    const { retryOne } = await import('../../api/_lib/intake-runtime.mjs')
    const source = `muaban-h${RUN.toLowerCase()}`, company = `CÔNG TY TNHH HOLD${RUN} VINA`, address = `Lô H${RUN}, KCN Đại Đồng, Bắc Ninh`
    const text = [`${company} tuyển công nhân đóng gói`, 'Mô tả công việc:', '- Đóng gói linh kiện điện tử', '- Lương 8 - 10 triệu/tháng', '- Thời gian: 8h - 17h', `Địa điểm làm việc: ${address}`, `Liên hệ: ${PHONE}`].join('\n')
    const held = { source, source_url: `https://src.example/intake-hold/${RUN}`, title: `Tuyển công nhân đóng gói HOLD${RUN}`, company, location: 'Bắc Ninh', description: `[source:${source}] ${text}`, source_text: text, employer_phone: PHONE, images: [] }
    let down = true, retries = 0
    const map = async (query) => {
      if (!String(query).includes(`H${RUN}`)) return { places: [] }
      if (down) throw new Error('upstream_failed_503')
      return { places: [{ id: `flow-${RUN}-h`, displayName: { text: `HOLD${RUN} Vina` }, formattedAddress: address, location: { latitude: 21.1203, longitude: 106.0102 }, types: ['manufacturer'], primaryType: 'manufacturer' }] }
    }
    const parts = { baseUrl: API, readPoster: async () => null, readers: { ...readers, readCompanyByAi: async (a = {}) => (String(a.text ?? '').includes(`HOLD${RUN}`) ? { name: company } : readers.readCompanyByAi(a)),
        readAddressesByAi: async (a = {}) => (String(a.text ?? '').includes(`HOLD${RUN}`) ? { addresses: [address] } : readers.readAddressesByAi(a)) },
      precheck: (input) => precheckLocation(db, request, input, null, map), readAddress: async (input) => readLocationOnly(input),
      // 다시 확인해 등록되는 공고도 받은 글과 같은 저장 뒤 처리(위치 쓰기 → 공개 시도)를 탄다
      finish: { ...finishParts(db, { request, google: map }),
        readPayTime: async () => ({ salary: { salary: '8 - 10 triệu/tháng', period: 'month', evidence: ['8 - 10 triệu/tháng'] }, work: { hours: '8h - 17h', shiftType: 'day' }, reason: 'ok' }),
        classify: async (prompt) => ({ kinds: asked(prompt).map((line) => ({ line, section: '07' })), benefits: [] }),
        fillStamps: () => STAMPS } }
    const again = createIntakeHandler({ keyName: (token) => (token === KEY ? 'e2e' : null), accepts: () => true,
      receive: (job, times) => receiveOne(db, job, { ...parts, times }),
      retry: () => { retries += 1; return retryOne(db, { ...parts, accepts: (name) => name === source }) },
      dryRun: async () => { throw new Error('이 검증에서는 쓰지 않는다') } })
    const row = () => JSON.parse(sql(`select coalesce(jsonb_agg(jsonb_build_object('status', meta->>'status', 'reason', meta->>'reason', 'job_id', meta->'job_id', 'attempts', meta->'attempts', 'codes', meta->'location_check'->'codes',
      'history', meta->'history')), '[]') from public.research_artifacts where kind = 'location-hold' and payload->>'source' = '${source}'`))
    const first = await call(again, { token: KEY, body: { job: held, read_at: new Date().toISOString() } })
    const kept = row()
    rec('H1', '지도 장애: 등록하지 않고 보류함 한 줄(held) — 대략 위치로 채우지 않는다. 같은 요청의 다시 확인은 방금 넣은 줄을 집지 않는다', first.status === 200 && first.body?.status === 'held' && !('retried' in (first.body ?? {})) && kept.length === 1 && kept[0].status === 'held' && kept[0].attempts === 0
      && sql(`select count(*) from public.local_jobs where source_url like '%intake-hold/${RUN}%'`) === '0', `HTTP ${first.status} · ${first.body?.status}/${first.body?.reason} · 줄 ${kept.length} · 다시 확인 ${first.body?.retried ?? '없음'} · 장애 기록 ${JSON.stringify(kept[0]?.codes ?? null)}`)
    down = false
    sql(`update public.research_artifacts set meta = jsonb_set(meta, '{next_at}', to_jsonb('2026-01-01T00:00:00.000Z'::text)) where kind = 'location-hold' and payload->>'source' = '${source}'`)  // 다시 볼 때가 된 줄로(시간 흐름 대신)
    const next = await call(again, { token: KEY, body: { job: post(), read_at: new Date().toISOString() } })  // 다음 글(이미 등록된 글) 받기 → 그 뒤 보류 줄 하나 다시 확인
    const done = row()
    const jobs = sql(`select count(*) from public.local_jobs where source_url like '%intake-hold/${RUN}%'`)
    rec('H2', '다음 글을 받을 때 보류 줄을 다시 확인 → 같은 줄이 등록(registered)으로, 공고 1건·확정 핀 1개', next.status === 200 && next.body?.retried === 'registered' && done.length === 1 && done[0].status === 'registered' && Number(done[0].job_id) > 0 && done[0].attempts === 1 && jobs === '1'
      && sql(`select count(*) from public.job_work_locations where job_id = ${Number(done[0]?.job_id) || 0} and point_kind = 'exact' and location_verified`) === '1',
      `HTTP ${next.status} · 받은 글 ${next.body?.status} · 다시 확인 ${next.body?.retried ?? '없음'} · 줄 ${done.map((x) => `${x.status}/${x.attempts}/${x.job_id}`).join(' ')} · 공고 ${jobs}건 · 이력 ${JSON.stringify((done[0]?.history ?? []).map((h) => h.status))} · 근무지 줄 ${sql(`select coalesce(jsonb_agg(jsonb_build_object('kind', point_kind, 'verified', location_verified, 'source', geocode_source)), '[]') from public.job_work_locations where job_id = ${Number(done[0]?.job_id) || 0}`)} · 공개 ${sql(`select coalesce(bool_or(active), false) from public.local_jobs where id = ${Number(done[0]?.job_id) || 0}`)}`)
    const idle = await call(again, { token: KEY, body: { job: post(), read_at: new Date().toISOString() } })
    rec('H3', '끝난 줄은 다시 보지 않는다(다시 확인 대상 없음, 공고 1건 그대로) · 답에는 상태만(원문·주소 없음)', idle.status === 200 && !('retried' in (idle.body ?? {})) && retries === 3 && !JSON.stringify(next.body).includes('KCN')
      && sql(`select count(*) from public.local_jobs where source_url like '%intake-hold/${RUN}%'`) === '1', `다시 확인 호출 ${retries}번`)
  }

  // ── 6. 같은 원문을 다시 보내면 새로 등록하지 않는다 ──
  let resend = null   // 9번(무저장 검증)이 같은 원문의 실제 받는 곳 결과와 대조한다
  {
    const again = await call(handler, { token: KEY, body: { job: post(), read_at: new Date().toISOString() } })
    resend = again.body?.status ?? null
    const count = sql(`select count(*) from public.local_jobs where source_url like '%intake-flow/${RUN}%'`)
    rec('G1', '같은 원문 다시 보내기: 새 공고가 늘지 않는다(이 원문의 공고 2건 그대로)', again.status === 200 && count === '2' && again.body?.status !== 'registered', `HTTP ${again.status} · ${again.body?.status} · 공고 ${count}건`)
  }
  rec('M1', '지도 조회는 가짜 응답만 썼다(바깥 호출 없음) — 같은 지점을 되풀이해 묻지 않는다', mapCalls.google > 0 && mapCalls.google <= 12, `Google 대역 ${mapCalls.google}번 · VietMap 대역 ${mapCalls.vietmap}번`)

  // ── 7. 대표 제공 글(수동 실행이 보내는 묶음): Facebook 형식·출처 기록 그대로 등록·공개, 지점마다 다른 지점 번호 ──
  {
    const read_at = new Date().toISOString()
    const sent = await call(handler, { token: KEY, body: { job: manualPost, read_at } })
    const r = sent.body ?? {}, ids = Array.isArray(r.job_ids) ? r.job_ids : []
    rec('F1', '대표 제공 글 묶음(Facebook 형식): 받는 곳이 거절하지 않고 지점 2곳을 등록·공개', sent.status === 200 && r.status === 'registered' && ids.length === 2 && (r.published ?? []).length === 2 && !(r.unpublished ?? []).length,
      `HTTP ${sent.status} · ${JSON.stringify({ status: r.status, job_ids: r.job_ids, published: r.published, unpublished: r.unpublished, held: r.held_branches, reason: r.reason, error: r.error })}`)
    rec('F2', '답에 원문·전화번호·주소·글 주소가 없다(처리 결과와 시각뿐)', !JSON.stringify(r).includes(M_PHONE) && !JSON.stringify(r).includes('KCN') && !JSON.stringify(r).includes('facebook.com'))
    if (ids.length === 2) {
      const rows = JSON.parse(sql(`select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'active', j.active, 'origin', j.origin, 'source', j.source, 'company', j.company, 'location', j.location, 'source_url', j.source_url,
        'company_id', j.company_id, 'branch_id', j.company_branch_id, 'branch', (select b.branch from public.job_company_branches b where b.id = j.company_branch_id),
        'pins', (select count(*) from public.job_work_locations w where w.job_id = j.id and w.location_verified and w.lat is not null)) order by j.id), '[]') from public.local_jobs j where j.id in (${ids.join(',')})`))
      rec('F3', '출처 "대표 제공(원문 Facebook 등)"·글 주소(DB 전용)·수집 공고로 저장되고 공개, 회사 이름은 원문에서 읽은 이름(수집기 자리표시자 아님), 공고마다 확정 핀 1개',
        rows.length === 2 && rows.every((x) => x.source === M_SOURCE && x.origin === 'crawler' && x.source_url === manualPost.source_url && x.company === M_COMPANY && x.active === true && Number(x.pins) === 1),
        rows.map((x) => `${x.id}:${x.active}/${x.origin}/${x.source === M_SOURCE}/${x.source_url === manualPost.source_url}/${x.company === M_COMPANY}/${x.pins}`).join(' '))
      rec('F4', '지점마다 다른 지점 번호(#7687·#7691 재발 방지): 같은 회사 번호 · 지점 값은 지점 주소(빈 값 아님) · 지점 번호가 서로 다름',
        rows.length === 2 && rows[0].company_id != null && rows[0].company_id === rows[1].company_id && rows.every((x) => x.branch_id != null && String(x.branch ?? '').trim()) && rows[0].branch_id !== rows[1].branch_id && rows[0].branch !== rows[1].branch,
        rows.map((x) => `${x.id}: 회사 ${x.company_id} · 지점 ${x.branch_id} · 지점 값 ${String(x.branch ?? '').length}자`).join(' / '))
      const leaked = await anon(`local_jobs?select=source_url&id=in.(${ids.join(',')})`)
      rec('F5', '공개 조회로 글 주소(source_url)는 읽지 못한다', leaked === null || leaked.every((x) => !x.source_url), leaked === null ? '칸 거절' : '빈 값')
    }
    const again = await call(handler, { token: KEY, body: { job: manualPost, read_at: new Date().toISOString() } })
    const count = sql(`select count(*) from public.local_jobs where source_url = '${manualPost.source_url}'`)
    rec('F6', '같은 글 다시 보내기: 새 공고가 늘지 않는다(이 글의 공고 2건 그대로)', again.status === 200 && count === '2' && again.body?.status !== 'registered', `HTTP ${again.status} · ${again.body?.status} · 공고 ${count}건`)
  }

  // ── 8. 같은 지점 최신 공고 우선(대표 2026-12-18, JoyThai 사례): 같은 식당·같은 지점(주소 표기만 다름)의 새 글이 겹치는 직무(세부 코드 + 원문 직무 이름)를 다시 뽑으면
  //  새 공고가 실제로 공개된 뒤에만 예전 공고가 비공개(duplicate·대신한 공고 번호 기록)로 바뀐다. 이웃 번지(80m 안)는 자동 교체하지 않고 관리자 게시판(suspect),
  //  관리자 '신규 유지'(같은 DB 함수 job_duplicate_decide)는 실제 공개 규정을 통과해 공개된 뒤에만 기존 공고를 내린다. 실제: 받는 곳·엔진·위치 쓰기·중복 판정·공개 함수·공개 조회.
  {
    const J = `JOY${RUN}`, JPHONE = '0912345670'
    const dayAgo = (d) => new Date(Date.now() + 7 * 3600000 - d * 86400000).toISOString().slice(0, 10)   // 베트남 날짜 기준 d일 전(원문 게시일)
    const POSTS = {
      old: { name: `${J} THÁI`, addr: '100 Huyền Quang, P.Kinh Bắc, TP. Bắc Ninh', roles: [['5131', 'Nhân viên phục vụ'], ['5120', 'Bếp phụ']], posted: dayAgo(10) },
      new: { name: `${J}THAI`, addr: '100 Huyền Quang, Kinh Bắc, Bắc Ninh', roles: [['5120', 'Bếp Phụ'], ['5120', 'Bếp chính']], posted: dayAgo(1) },
      near: { name: `${J} THÁI`, addr: '102 Huyền Quang, Kinh Bắc, Bắc Ninh', roles: [['5120', 'Bếp phụ']] },
    }
    const textOf = (p) => [`${p.name} tuyển ${p.roles.map((r) => r[1]).join(', ')}`, ...p.roles.map((r) => `- ${r[1]}: 7 triệu/tháng`), 'Thời gian làm việc: 10h - 22h', `Địa chỉ: ${p.addr}`, `Liên hệ: ${JPHONE}`].join('\n')
    const postOf = (tag) => { const p = POSTS[tag], text = textOf(p)
      return { source: 'facebook', source_url: `https://src.example/joy/${RUN}/${tag}`, title: `Tuyển ${p.roles[0][1]}`, company: '', location: 'Bắc Ninh', description: text, source_text: text, employer_phone: JPHONE, images: [], _company_from_text: true, ...(p.posted ? { source_posted_on: p.posted } : {}) } }
    const which = (text) => Object.keys(POSTS).find((k) => String(text ?? '').includes(POSTS[k].addr)) ?? 'old'
    const jmap = async (query) => {
      mapCalls.google += 1
      if (!String(query).includes(J)) return google(query)
      const near = String(query).includes('102 Huyền Quang'), b = String(query).includes('200 Huyền Quang') || String(query).includes(`${J}B`)
      if (b) return { places: [{ id: `joy-${RUN}-200`, displayName: { text: `${J}B Thái` }, formattedAddress: POSTS.kitchen.addr,
        location: { latitude: 21.1802, longitude: 106.0701 }, types: ['restaurant'], primaryType: 'thai_restaurant' }] }
      return { places: [{ id: `joy-${RUN}-${near ? 102 : 100}`, displayName: { text: `${J} Thái` }, formattedAddress: near ? POSTS.near.addr : POSTS.new.addr,
        location: near ? { latitude: 21.1758, longitude: 106.0643 } : { latitude: 21.1752386, longitude: 106.0643009 }, types: ['restaurant'], primaryType: 'thai_restaurant' }] }
    }
    const jreaders = { ...readers,
      readCompanyByAi: async (a = {}) => (String(a.text ?? '').includes(J) ? { name: POSTS[which(a.text)].name } : readers.readCompanyByAi(a)),
      readAddressesByAi: async (a = {}) => (String(a.text ?? '').includes(J) ? { addresses: [POSTS[which(a.text)].addr] } : readers.readAddressesByAi(a)),
      readOccupationByAi: async (a = {}) => { if (!String(a.text ?? '').includes(J)) return readers.readOccupationByAi(a)
        const p = POSTS[which(a.text)]; return { code: p.roles[0][0], evidence: p.roles[0][1], roles: p.noRoles ? [] : p.roles.map(([code, role]) => ({ role, code })) } } }
    const jhandler = createIntakeHandler({ keyName: (token) => (token === KEY ? 'e2e' : null), accepts: (source) => usesIntake(source),
      receive: (job, times) => receiveOne(db, job, { times, baseUrl: API, readers: jreaders, readPoster: async () => null,
        precheck: (input) => precheckLocation(db, request, input, null, jmap), readAddress: async (input) => readLocationOnly(input),
        finish: { ...finishParts(db, { request, google: jmap }),
          readPayTime: async () => ({ salary: { salary: '7 triệu/tháng', period: 'month', evidence: ['7 triệu/tháng'] }, work: { hours: '10h - 22h', shiftType: 'day' }, reason: 'ok' }),
          classify: async (prompt) => ({ kinds: asked(prompt).map((line) => ({ line, section: '07' })), benefits: [] }),
          fillStamps: () => STAMPS } }),
      dryRun: async () => { throw new Error('이 검증에서는 쓰지 않는다') } })
    const send = async (tag) => { const got = await call(jhandler, { token: KEY, body: { job: postOf(tag), read_at: new Date().toISOString() } }); return { ...got, id: Number((got.body?.job_ids ?? [])[0]) || 0 } }
    const stateOf = (id) => JSON.parse(sql(`select coalesce((select jsonb_build_object('active', active, 's', duplicate_status, 'of', duplicate_of, 'reason', duplicate_reason, 'roles', occupation_roles,
      'branch', (select b.branch from public.job_company_branches b where b.id = j.company_branch_id)) from public.local_jobs j where id = ${Number(id) || 0}), 'null')`))
    const o = await send('old'), os = stateOf(o.id)
    rec('J1', '예전 글(서빙·주방): 등록·공개, 직무 목록(세부 코드 + 원문 직무 이름)과 지점 값(번지+거리) 저장', o.status === 200 && o.body?.status === 'registered' && os?.active === true
      && Array.isArray(os.roles) && os.roles.length === 2 && os.branch === '100 huyen quang', `${o.body?.status} #${o.id} · ${JSON.stringify({ active: os?.active, roles: os?.roles?.length, branch: os?.branch, s: os?.s })}`)
    // J2 — 일부 직무만 겹침(대표 2026-12-20 가안): 예전 글(서빙·주방) → 새 글(주방만, 게시일이 더 늦음) = 자동 교체하지 않고 관리자 게시판(겹친 코드 기록), 예전 공고 그대로 공개
    const n = await send('new'), ns = stateOf(n.id), os2 = stateOf(o.id)
    rec('J2', '새 글(같은 지점·주소 표기만 다름·주방만): 일부 직무만 겹침 → 관리자 게시판(비공개 suspect, 겹친 코드), 예전 공고 그대로 공개',
      n.body?.status === 'registered' && ns?.active === false && ns.s === 'suspect' && Number(ns.of) === o.id && ns.reason === 'partial_role_overlap:5120' && os2?.active === true,
      `새 #${n.id} ${JSON.stringify({ a: ns?.active, s: ns?.s, of: ns?.of, reason: ns?.reason })} · 예전 #${o.id} 공개 ${os2?.active}`)
    const { data: kept, error: keepError } = await db.rpc('job_duplicate_decide', { p_job: n.id, p_decision: 'keep_new' })
    const ns1 = stateOf(n.id), os3 = stateOf(o.id)
    const seen = await anon(`local_jobs?select=id&id=in.(${o.id},${n.id})`)
    rec('J2b', "관리자 '신규 유지'(일부 겹침): 새 공고 공개 → 예전 공고 비공개(대신한 공고 번호 기록), 공개 조회에는 새 공고만",
      !keepError && kept === 'replaces' && ns1?.active === true && os3?.active === false && os3.s === 'duplicate' && Number(os3.of) === n.id && String(os3.reason).startsWith('replaced_by_latest')
        && Array.isArray(seen) && seen.length === 1 && seen[0].id === n.id,
      `${keepError?.message ?? kept} · 새 #${n.id} ${ns1?.active} · 예전 #${o.id} ${JSON.stringify({ a: os3?.active, s: os3?.s, of: os3?.of })} · 공개 조회 ${JSON.stringify(seen)}`)
    const leaked = await anon(`local_jobs?select=occupation_roles,source_posted_on&id=eq.${n.id}`)
    rec('J3', '직무 목록·원문 게시일은 공개 조회로 읽지 못한다', leaked === null || leaked.every((x) => x.occupation_roles == null && x.source_posted_on == null), leaked === null ? '칸 거절' : '빈 값')
    const nb = await send('near'), nbs = stateOf(nb.id), ns2 = stateOf(n.id)
    rec('J4', '이웃 번지(80m 안·같은 직무): 자동 교체하지 않고 관리자 게시판(비공개 suspect), 새 공고는 그대로 공개',
      nb.body?.status === 'registered' && nbs?.active === false && nbs.s === 'suspect' && Number(nbs.of) === n.id && nbs.branch === '102 huyen quang' && ns2?.active === true,
      `#${nb.id} ${JSON.stringify({ a: nbs?.active, s: nbs?.s, of: nbs?.of, reason: nbs?.reason, branch: nbs?.branch })} · 새 공고 공개 ${ns2?.active}`)
    const { data: decided, error: decideError } = await db.rpc('job_duplicate_decide', { p_job: nb.id, p_decision: 'keep_new' })
    const nbs2 = stateOf(nb.id), ns3 = stateOf(n.id)
    rec('J5', "관리자 '신규 유지'(같은 DB 함수): 신규가 공개 규정을 통과해 공개된 뒤 기존 공고 비공개",
      !decideError && decided === 'replaces' && nbs2?.active === true && ns3?.active === false && ns3.s === 'duplicate' && Number(ns3.of) === nb.id,
      `${decideError?.message ?? decided} · 신규 #${nb.id} ${nbs2?.active} · 기존 #${n.id} ${JSON.stringify({ a: ns3?.active, s: ns3?.s, of: ns3?.of })}`)
    // J6 — 실제 예전 공고 구조(JoyThai #5342: 2026-11-06 회사 코드 붙이기 기록 = 지점 값 빈 칸, 대표 코드 5131 하나·직무 목록·게시일 없음).
    //  다른 식당의 예전 글을 같은 받는 곳 경로로 그 구조 그대로 만든다(근무지가 지역만 적힘 → 지점 값 빈 칸, 직업분류 읽기가 직무 목록 없이 대표 코드 5131만).
    //  새 글(주방만, 5자리 51200) → 대표 코드가 다르다는 이유로 new 통과하지 않고 관리자 게시판(suspect), 예전 공고는 관리자 결정 전까지 공개 그대로.
    POSTS.legacy = { name: `${J}B THÁI`, addr: 'TP. Bắc Ninh', roles: [['5131', 'Nhân viên phục vụ'], ['5132', 'Pha chế'], ['5120', 'Bếp phụ']], noRoles: true }
    POSTS.kitchen = { name: `${J}BTHAI`, addr: '200 Huyền Quang, Kinh Bắc, Bắc Ninh', roles: [['51200', 'Phụ bếp']] }
    const lg = await send('legacy')
    const lgs = stateOf(lg.id)
    const kn = await send('kitchen'), kns = stateOf(kn.id), lgs2 = stateOf(lg.id)
    rec('J6', '실제 예전 공고 구조(#5342 — 지점 값 빈 칸·대표 코드 5131·직무 목록 없음) + 새 글(주방만 51200): new로 통과하지 않고 관리자 게시판, 예전 공고 그대로 공개',
      lgs?.active === true && lgs.roles === null && lgs.branch === '' && kn.body?.status === 'registered' && kns?.active === false && kns.s === 'suspect' && Number(kns.of) === lg.id
        && kns.reason === 'job_and_location_unclear' && lgs2?.active === true,
      `예전 #${lg.id} ${JSON.stringify({ a: lgs?.active, roles: lgs?.roles, branch: lgs?.branch })} · 새 #${kn.id} ${JSON.stringify({ a: kns?.active, s: kns?.s, of: kns?.of, reason: kns?.reason, branch: kns?.branch })} · 예전 공개 ${lgs2?.active}`)
  }

  // ── 8-2. 회사 이름 없는 공단 공장 글(대표 2026-12-24): 공단의 Google 위치(gate)로 등록·공개, 회사 칸은 비움. 같은 번호라도 다른 공단은 따로 공개,
  //  같은 번호·같은 공단·같은 직무는 하나만 공개(관리자 게시판), 식당은 수집하지 않는다. 실제: 받는 곳·엔진·위치 확인·위치 쓰기·중복 판정·공개 함수.
  {
    const KPHONE = '0912345611', PARKS = { 'Quang Châu': [21.2269, 106.1106], 'Vân Trung': [21.2451, 106.1322] }
    const parkOf = (t) => Object.keys(PARKS).find((k) => String(t).includes(k))
    const kmap = async (q) => { mapCalls.google += 1; const k = parkOf(q); return { places: k ? [{ id: `kcn-${RUN}-${k.length}`, displayName: { text: `Khu công nghiệp ${k}` }, formattedAddress: `${k}, Việt Yên, Bắc Giang`,
      location: { latitude: PARKS[k][0], longitude: PARKS[k][1] }, types: ['industrial_park'], primaryType: 'industrial_park' }] : [] } }
    const kreaders = { ...readers, readCompanyByAi: async () => ({ name: '' }), readAddressesByAi: async (a = {}) => ({ addresses: [`KCN ${parkOf(a.text)}, Bắc Giang`] }),
      readOccupationByAi: async (a = {}) => (String(a.text).includes('phục vụ') ? { code: '5131', evidence: 'phục vụ', photo_class: { env: 'nha_hang' } }
        : { code: '82022', evidence: 'lắp ráp linh kiện', roles: [{ code: '82022', role: 'lắp ráp linh kiện' }], photo_class: { env: 'nha_may_dien_tu' } }) }
    const khandler = createIntakeHandler({ keyName: (token) => (token === KEY ? 'e2e' : null), accepts: (source) => usesIntake(source),
      receive: (job, times) => receiveOne(db, job, { times, baseUrl: API, readers: kreaders, readPoster: async () => null,
        precheck: (input) => precheckLocation(db, request, input, null, kmap), readAddress: async (input) => readLocationOnly(input),
        finish: { ...finishParts(db, { request, google: kmap }),
          readPayTime: async () => ({ salary: { salary: '10 triệu/tháng', period: 'month', evidence: ['10 triệu/tháng'] }, work: { hours: '8h - 17h', shiftType: 'day' }, reason: 'ok' }),
          classify: async (prompt) => ({ kinds: asked(prompt).map((line) => ({ line, section: '07' })), benefits: [] }), fillStamps: () => STAMPS } }),
      dryRun: async () => { throw new Error('이 검증에서는 쓰지 않는다') } })
    const ksend = async (tag, park, work) => {
      const text = [`Tuyển ${work} ${RUN}${tag}`, '- Lương 10 triệu/tháng', 'Thời gian làm việc: 8h - 17h', `Địa điểm: KCN ${park}, Bắc Giang`, `Liên hệ: ${KPHONE}`].join('\n')
      const got = await call(khandler, { token: KEY, body: { read_at: new Date().toISOString(), job: { source: 'zalo', source_url: `https://src.example/park/${RUN}/${tag}`, title: `Tuyển ${work}`, company: '', location: 'Bắc Giang',
        description: text, source_text: text, employer_phone: KPHONE, images: [], _company_from_text: true } } })
      const id = Number((got.body?.job_ids ?? [])[0]) || 0
      return { got, id, row: JSON.parse(sql(`select coalesce((select jsonb_build_object('active', active, 's', duplicate_status, 'company', coalesce(company, ''), 'reason', publish_gate_reason,
        'pins', (select jsonb_agg(point_kind || ' ' || round(lat::numeric, 4)) from public.job_work_locations w where w.job_id = j.id)) from public.local_jobs j where id = ${id}), 'null')`)) }
    }
    const show = (x) => `${x.got.status} ${x.got.body?.status}/${x.got.body?.reason ?? '-'} #${x.id} ${JSON.stringify(x.row)}`
    const k1 = await ksend('1', 'Quang Châu', 'lắp ráp linh kiện')
    rec('K1', '회사 이름 없는 공단 공장 글: 공단 위치(gate)로 등록·공개, 회사 칸은 빈칸', k1.row?.active === true && k1.row.company === '' && JSON.stringify(k1.row.pins) === '["gate 21.2269"]', show(k1))
    const k2 = await ksend('2', 'Vân Trung', 'lắp ráp linh kiện')
    rec('K2', '같은 번호·다른 공단: 따로 공개', k2.row?.active === true && JSON.stringify(k2.row.pins) === '["gate 21.2451"]', show(k2))
    const k3 = await ksend('3', 'Quang Châu', 'lắp ráp linh kiện')
    rec('K3', '같은 번호·같은 공단·같은 직무: 하나만 공개(새 글은 관리자 게시판)', k3.row?.active === false && k3.row.s === 'suspect', show(k3))
    const k4 = await ksend('4', 'Quang Châu', 'phục vụ')
    rec('K4', '공단 근처 식당 글: 회사 이름이 없으면 예전처럼 수집하지 않음', k4.got.body?.status === 'refused' && k4.got.body?.reason === 'no_company_text' && !k4.id, show(k4))
  }

  // ── 9. 무저장 검증 단계(대표 2026-12-22 #1681 2단계): 보관 원문 다시 판정(replayOne)이 받는 곳과 같은 차례로 단계별 결과를 낸다 —
  //    ① 기존 공고(같은 원본 글·같은 지점) ② 연락처 사전 검사 ③ 판정 뒤 지점별 기존 공고 ④ 공개 판정은 쓰기 경로라 부르지 않음.
  //    읽기 전용 DB(readOnlyDb)로만 돌리고, 쓰기 함수는 막힌 것을 확인한다. 공개 판정(DB 공개 규정·중복 판정)은 격리 DB의 합성 공고에서만 읽기 함수로 본다.
  {
    const { readOnlyDb, replayOne, PUBLISH_NOT_RUN } = await import('../../api/_lib/intake-runtime.mjs')
    const { holdName: nameOf } = await import('../../api/_lib/intake-store.ts')
    const { intakeDb } = await import('../../api/_lib/intake-runtime.mjs')
    // 표 전체 내용의 지문(줄 수만이 아니라 칸 값까지) — 다시 판정 전후로 한 글자라도 바뀌면 다르다
    const snapshot = () => sql(['local_jobs', 'research_artifacts', 'job_work_locations'].map((t) => `(select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from public.${t} x)`).join(` || '/' || `).replace(/^/, 'select '))
    const replay = async (name) => {
      const ro = readOnlyDb(db)
      const got = await replayOne(ro, name, { readers, readPoster: async () => null, readAddress: async (input) => readLocationOnly(input),
        precheck: (input) => precheckLocation(ro, request, input, null, google) })
      return { got, blocked: ro.blocked }
    }
    const before = snapshot()
    const { got, blocked } = await replay(await nameOf(post()))
    const g = got.gates ?? {}
    const branchIds = (g.branches ?? []).map((b) => b.existing?.job_id).filter(Boolean).sort((a, b) => a - b)
    rec('V1', '같은 보관 원문 다시 판정: 연락처 통과 → 등록 가능 판정 지점 수가 실제 등록(2번)과 같음',
      got.kind === 'register' && g.contact?.ok === true && g.contact.reason === 'ok' && (got.after ?? []).length === ids.length,
      `판정 ${got.kind} · 연락처 ${g.contact?.reason} · 지점 ${(got.after ?? []).length}/실제 ${ids.length}`)
    rec('V2', '지점별 기존 공고 대조 = 실제 다시 보내기(6번) 결과: 두 지점 모두 기존 공고(새 등록 아님)',
      branchIds.length === ids.length && branchIds.every((id, i) => id === [...ids].sort((a, b) => a - b)[i]) && resend !== 'registered',
      `원문 단위 ${g.existing?.status} · 지점 ${JSON.stringify((g.branches ?? []).map((b) => [b.workplace, b.existing?.status, b.existing?.job_id]))} · 실제 ${resend}`)
    rec('V3', '공개 판정은 운영 경로에서 부르지 않음(쓰기 경로) — 답에 그 사실이 남는다', g.publish?.status === 'not_run' && g.publish.reason === PUBLISH_NOT_RUN)
    rec('V4', '다시 판정 뒤 DB 그대로(공고·보관함·위치 줄 수·마지막 고친 시각) · 답에 전화번호 없음',
      snapshot() === before && !JSON.stringify(got).includes(PHONE),
      `막은 쓰기 ${blocked.writes} · 막은 함수 ${JSON.stringify([...new Set(blocked.rpc)])}`)
    // 연락처 없는 합성 원문: 보관 줄 하나를 격리 DB에 넣고(합성) 다시 판정 → AI·지도 없이 검토 보류(no_contact). 끝나면 그 줄을 지운다.
    const silent = { ...post(), source_url: `https://src.example/intake-flow/${RUN}-silent`, employer_phone: '', source_text: `${COMPANY} tuyển công nhân đóng gói`, description: `[source:muaban] ${COMPANY} tuyển công nhân đóng gói` }
    const silentName = await nameOf(silent)
    await intakeDb(db).artifactInsertIfAbsent('crawl-source', silentName, silent, { text_sha256: 'synthetic', history: [] })
    const mid = snapshot(), callsBefore = mapCalls.google
    const quiet = await replay(silentName)
    rec('V5', '연락처 없는 합성 원문: 연락처 사전 검사에서 검토 보류(no_contact), 지도·AI·기존 공고 보완 없이 끝, DB 그대로',
      quiet.got.kind === 'review' && quiet.got.reason === 'no_contact' && quiet.got.gates?.contact?.ok === false && quiet.got.gates?.existing?.status === 'new' && !quiet.got.calls
        && mapCalls.google === callsBefore && snapshot() === mid, `${quiet.got.kind}/${quiet.got.reason} · 기존 ${quiet.got.gates?.existing?.status}`)
    sql(`delete from public.research_artifacts where kind = 'crawl-source' and name = '${silentName}'`)
    rec('V6', '합성 보관 줄 정리 뒤 DB가 이 단계 시작 때와 같다', snapshot() === before)
    // 쓰기 경로를 부르면 실제로 보내지 않고 막힌 것으로 센다(등록·공개·중복 판정·위치 쓰기·보류함·공고 고치기)
    const ro = readOnlyDb(db)
    const tries = await Promise.all(['ingest_job', 'job_intake_publish', 'job_duplicate_check', 'job_judgment_write'].map((fn) => ro.rpc(fn, { p_job: ids[0], p: { active: false } })))
    await ro.from('research_artifacts').update({ status: 'x' }).eq('kind', 'crawl-source')
    await ro.from('research_artifacts').insert({ kind: 'location-hold', name: `x${RUN}`, payload: {}, meta: {} })
    rec('V7', '쓰기 함수·쓰기 요청은 막힌다(보내지 않음) — 공고는 공개 그대로, 보관함 줄 없음',
      tries.every((t) => t.error?.message === 'blocked_in_replay') && ro.blocked.writes === 6 && sql(`select bool_and(active) from public.local_jobs where id in (${ids.join(',')})`) === 't'
        && sql(`select count(*) from public.research_artifacts where name = 'x${RUN}'`) === '0' && snapshot() === before, `막은 함수 ${JSON.stringify(ro.blocked.rpc)} · 막은 쓰기 ${ro.blocked.writes}`)
    // 공개 판정(격리 DB, 읽기 함수만): 저장된 합성 공고의 공개 규정(job_publish_gate_reason)·중복 판정(dedupe_private.verdict) — 실제 공개 결과와 같아야 한다.
    //  연락처 없는 합성 줄(저장하지 않은 값)은 공개 규정이 no_application_path로 막는다.
    const gate = JSON.parse(sql(`select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'gate', public.job_publish_gate_reason(j), 'verdict', (dedupe_private.verdict(j.id)).verdict, 'active', j.active) order by j.id), '[]')
      from public.local_jobs j where j.id in (${ids.join(',')})`))
    const unsaved = sql(`select public.job_publish_gate_reason(jsonb_populate_record(null::public.local_jobs, '{"id": -1, "location": "Bắc Ninh", "description": "tuyển công nhân", "employer_phone": ""}'::jsonb))`)
    rec('V8', '격리 DB 공개 판정: 저장된 합성 공고 = 공개 규정 ok·중복 new·실제 공개, 연락처 없는 합성 값 = no_application_path',
      gate.length === ids.length && gate.every((x) => x.gate === 'ok' && x.verdict === 'new' && x.active === true) && unsaved === 'no_application_path' && snapshot() === before,
      `${JSON.stringify(gate.map((x) => [x.id, x.gate, x.verdict]))} · 합성 ${unsaved}`)
  }
} catch (e) { rec('X0', '검증 실행', false, String(e?.stack ?? e?.message ?? e).slice(0, 500)) } finally { await browser?.close().catch(() => {}) }

finish('받는 곳 종단: 가짜 원문 → 공개 조회 → 앱 화면(격리 스택)')
