// 12개 기능 블록 경계 시험(#1171): 소유 목록·허용 방향·연결 계약(src/archtest/blocks.ts)을 실제 import 그래프로 검사한다.
// layers.test(계층)·boundary.test(앱↔웹)와 같은 가져오기 도구(importGraph.ts)를 쓴다. 타입만 가져오는 것은 실행 코드가 아니라 제외.
import { apiCalls, blockOf, blockViolations, directWriters, testsForBlock, ALLOWED_DEPS, APP_DIRECT_API_CALLS, CONTRACTS, KNOWN_DIRECT_WRITERS, WRITE_OWNER_BLOCKS, type BlockId } from './blocks'
import { serverJobWriters, KNOWN_SERVER_JOB_WRITERS, SERVER_JOB_WRITE_ENTRIES, SERVER_JOB_WRITE_TOOLING } from './blocks'
import { KNOWN_BLOCK_VIOLATIONS } from './blocks'
// @ts-expect-error 타입 선언 없는 검사 도구(.mjs)
import { NO_WEB_AREA } from '../../scripts/ci/change-impact.mjs'
import { isSource, resolveImport, valueImports, type Files } from './importGraph'

function assert(c: unknown, m: string): asserts c { if (!c) throw new Error('FAIL: ' + m) }
const fx = (e: Record<string, string>): Files => new Map(Object.entries(e))
const check = (f: Files) => blockViolations(f, isSource, valueImports, resolveImport)

// ---- 자체 시험: 검사기가 위반을 실제로 잡고 정상은 통과시키는지 ----------------------------------------------
{
  // 정상: 화면→엔진, 검색→좌표, 지도→목록 조건(계약), 한국→로그인 맥락(계약)
  const ok = fx({
    'src/components/A.tsx': "import { f } from '../lib/jobRows'\n",
    'src/lib/jobRows.ts': 'export const f = 1',
    'src/lib/jobSearch.ts': "import { c } from './jobCoords'\nexport const s = c",
    'src/lib/jobCoords.ts': 'export const c = 1',
    'src/lib/mapR1.ts': "import { matchesFilters } from './homeMapFilters'\nexport const m = matchesFilters",
    'src/lib/homeMapFilters.ts': 'export const matchesFilters = 1',
    'src/pages/KoreaJobs.tsx': "import { useAuth } from '../context/AuthContext'\nexport const k = useAuth",
    'src/context/AuthContext.tsx': 'export const useAuth = 1',
  })
  assert(check(ok).length === 0, '정상 가져오기는 통과: ' + JSON.stringify(check(ok)))
  // 한국이 베트남 전용 함수를 가져오면 실패(계약 밖)
  const kr = check(fx({ 'src/pages/KoreaJobDetail.tsx': "import { resolveMapLocations } from '../lib/jobCoords'\n", 'src/lib/jobCoords.ts': 'export const resolveMapLocations = 1' }))
  assert(kr.some((v) => v.kind === 'direction' && v.to === 'src/lib/jobCoords.ts'), '한국 → 지도·위치(베트남) 직접 의존은 실패')
  const kr2 = check(fx({ 'src/lib/koreaJobsApi.ts': "import { x } from './jobUtils'\n", 'src/lib/jobUtils.ts': 'export const x = 1' }))
  assert(kr2.some((v) => v.kind === 'contract' && v.to === 'src/lib/jobUtils.ts'), '한국 → 공통 엔진은 저장·DB 클라이언트만(jobUtils 실패)')
  // 검색이 회원 저장소를 가져오면 실패(#1314에서 없앤 의존이 되살아나는 것)
  const s10 = check(fx({ 'src/lib/jobSearch.ts': "import { g } from './recommendStorage'\n", 'src/lib/recommendStorage.ts': 'export const g = 1' }))
  assert(s10.some((v) => v.kind === 'direction'), '검색·필터 → 회원·지원은 실패')
  // 지도가 목록 조건 외의 검색 모듈을 가져오면 계약 위반
  const c78 = check(fx({ 'src/lib/mapR1.ts': "import { s } from './jobSearch'\n", 'src/lib/jobSearch.ts': 'export const s = 1' }))
  assert(c78.some((v) => v.kind === 'contract'), '07→08은 homeMapFilters만')
  // 공통 엔진이 처리·검증을 가져오면 실패
  const e09 = check(fx({ 'src/lib/jobRows.ts': "import { r } from './screenAudit'\n", 'src/lib/screenAudit.ts': 'export const r = 1' }))
  assert(e09.some((v) => v.kind === 'direction'), '공통 엔진 → 처리·검증은 실패')
  // 블록 없는 소스는 실패
  assert(check(fx({ 'stray/x.ts': 'export {}' })).some((v) => v.kind === 'unmapped'), '소유 블록이 없는 소스는 실패')
  assert(blockOf('src/lib/brandNew.ts') === '03' && blockOf('src/app/X.tsx') === '02' && blockOf('src/components/korea/K.tsx') === '12', '소유 규칙')
  // 타입만 가져오는 것은 실행 코드가 아니라 통과
  assert(check(fx({ 'src/pages/KoreaJobs.tsx': "import type { Job } from '../lib/jobCoords'\n", 'src/lib/jobCoords.ts': 'export type Job = 1' })).length === 0, '타입 가져오기는 제외')
  // 블록별 시험 고르기
  const tf = fx({ 'src/lib/jobSearch.test.ts': "import { s } from './jobSearch'\n", 'src/lib/jobSearch.ts': 'export const s = 1', 'src/lib/jobCoords.test.ts': "import { c } from './jobCoords'\n", 'src/lib/jobCoords.ts': 'export const c = 1' })
  const picked = testsForBlock('08', tf, ['src/lib/jobSearch.test.ts', 'src/lib/jobCoords.test.ts'], valueImports, resolveImport)
  assert(picked.length === 1 && picked[0] === 'src/lib/jobSearch.test.ts', '블록 08 시험만 고름: ' + picked.join(','))
}

// 데이터 쓰기 입구 자체 시험: 화면이 표에 직접 쓰면 잡고, 데이터 모듈·DB 함수 호출은 통과
{
  const w = directWriters(fx({
    'src/pages/X.tsx': "await supabase.from('support_inquiries').insert({ a: 1 })",
    'src/lib/applicationsStorage.ts': "await supabase.from('applications').update({ s: 1 }).eq('id', 1)",
    'src/app/Y.ts': "await supabase.rpc('record_search_term', { p_term: t })",
    'src/components/Z.tsx': "await supabase.storage.from('job-images').upload(path, file)",
    'src/components/C.tsx': "// supabase.from('x').delete() 설명 주석",
  }))
  assert(JSON.stringify(w) === JSON.stringify(['src/components/Z.tsx', 'src/lib/applicationsStorage.ts', 'src/pages/X.tsx']), '직접 쓰기 찾기: ' + w.join(','))
}

// 서버·도구 공고 표 쓰기 찾기 자체 시험(#1171 B단계): 직접 SQL·클라이언트 쓰기는 잡고, DB 입구 호출·읽기·주석·시험 파일은 통과
{
  const w = serverJobWriters(fx({
    'scripts/ops/a.mjs': "await c.query(`update public.local_jobs set ocr_check = $2 where id = $1`)",
    'scripts/ocr/b.mjs': "await c.query('select public.job_judgment_write($1, $2::jsonb)', [id, p])",
    'api/_lib/c.js': "await db.from('local_jobs').update({ x: 1 }).eq('id', 1)",
    'crawler/d.py': 'supabase.table("local_jobs").update({"admin_hidden": True}).eq("id", 1).execute()',
    'crawler/e.py': '# supabase.table("local_jobs").update(...) 설명 주석\nsupabase.table("local_jobs").select("id").execute()',
    'scripts/ocr/f.test.mjs': "await c.query('update public.local_jobs set a = 1')",
    'crawler/test_g.py': 'supabase.table("local_jobs").delete().execute()',
    'scripts/ops/h.mjs': "const r = await db.from('local_jobs').select('id'); createHash('md5').update(x)",
    'src/lib/i.ts': "await c.query('update public.local_jobs set a = 1')",
  }))
  assert(JSON.stringify(w) === JSON.stringify(['api/_lib/c.js', 'crawler/d.py', 'scripts/ops/a.mjs']), '서버 직접 쓰기 찾기: ' + w.join(','))
}

// REST 주소 직접 쓰기 찾기 자체 시험(2026-12-01 누락 보완): PATCH·POST·DELETE와 파이썬 post("local_jobs")는 잡고, 읽기·DB 함수 호출은 통과
{
  const w = serverJobWriters(fx({
    'crawler/r1.mjs': "await fetch(`${U}/rest/v1/local_jobs?id=eq.${id}`, {\n    method: 'PATCH',\n    body })",
    'scripts/research/r2.py': 'created = post("local_jobs", row)',
    'scripts/ops/r3.mjs': "await fetch(db + '/rest/v1/local_jobs?select=id', { headers })\nawait fetch(db + '/rest/v1/rpc/category_for_occupation', { method: 'POST' })",
    // 2026-12-03 #1380 5c: 크롤러가 requests·httpx로 REST에 직접 등록 — 막고, 읽기(get)·DB 입구(rpc/ingest_job)는 통과
    'crawler/r4.py': 'requests.post(u + "/rest/v1/local_jobs", json=row, headers=h)',
    'crawler/r5.py': 'httpx.request("PATCH", f"{U}/rest/v1/local_jobs?id=eq.{i}", json=p)',
    'crawler/r6.py': 'requests.get(u + "/rest/v1/local_jobs?select=id")\nrequests.post(u + "/rest/v1/rpc/ingest_job", json=row)',
    'crawler/r7.py': 'req = urllib.request.Request(u + "/rest/v1/local_jobs", data=b, method="POST")',
  }))
  assert(JSON.stringify(w) === JSON.stringify(['crawler/r1.mjs', 'crawler/r4.py', 'crawler/r5.py', 'crawler/r7.py', 'scripts/research/r2.py']), 'REST 직접 쓰기 찾기: ' + w.join(','))
}

// 서버 함수 호출 찾기 자체 시험
{
  const calls = apiCalls(fx({ 'src/lib/a.ts': "fetch('/api/admin?action=users')", 'src/app/b.ts': 'fetch(`/api/zalo-token`)', 'api/x.js': "fetch('/api/nope')" }))
  assert(JSON.stringify(calls) === JSON.stringify([{ from: 'src/lib/a.ts', route: 'admin' }, { from: 'src/app/b.ts', route: 'zalo-token' }]), '서버 함수 호출 찾기: ' + JSON.stringify(calls))
}

// ---- 표 자체 점검 --------------------------------------------------------------------------------------------
for (const [k, c] of Object.entries(CONTRACTS)) {
  const [a, b] = k.split('>') as [BlockId, BlockId]
  assert(ALLOWED_DEPS[a]?.includes(b), `계약 ${k}는 허용 방향이어야 함`)
  assert(c.targets.length > 0 && c.why.length > 8, `계약 ${k}: 대상과 이유가 있어야 함`)
}

// ---- 실제 저장소 ----------------------------------------------------------------------------------------------
// node:fs는 tsconfig(src)에 Node 타입이 없어 layers.test.ts와 같은 방식으로 불러온다.
type Fs = {
  readFileSync(p: URL, enc: string): string
  readdirSync(p: URL, o: { withFileTypes: true }): Array<{ name: string; isDirectory(): boolean }>
  existsSync(p: URL): boolean
}
const fsModule = 'node:fs'
const fs = (await import(/* @vite-ignore */ fsModule)) as Fs
const root = new URL('../../', import.meta.url)
const files: Files = new Map()
const walk = (rel: string) => {
  for (const e of fs.readdirSync(new URL(rel + '/', root), { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue
    const p = rel + '/' + e.name
    if (e.isDirectory()) walk(p)
    else files.set(p, isSource(p) ? fs.readFileSync(new URL(p, root), 'utf8') : '')
  }
}
for (const d of ['src', 'api', 'scripts', 'ops']) if (fs.existsSync(new URL(d + '/', root))) walk(d)
assert(files.has('src/archtest/blocks.ts') && files.has('src/app/main.tsx'), '저장소 파일을 읽지 못함')
const real = check(files)
assert(real.length === 0, '블록 경계 위반 — 의존을 고치거나, 정말 필요한 연결이면 src/archtest/blocks.ts의 허용 방향·계약과 docs/architecture/blocks.md를 같은 PR에서 고친다:\n  ' + real.map((v) => `[${v.kind}] ${v.from}${v.to ? ' → ' + v.to : ''}: ${v.detail}`).join('\n  '))
// C2: 표 직접 쓰기는 쓰기 소유 블록(10)의 데이터 모듈에서만(알려진 예외는 해소 조건과 함께)
const writers = directWriters(files)
const strayWriters = writers.filter((p) => !WRITE_OWNER_BLOCKS.includes(blockOf(p)!) && !(p in KNOWN_DIRECT_WRITERS))
assert(strayWriters.length === 0, '표 직접 쓰기는 회원·지원(10) 데이터 모듈에서만 — 데이터 모듈 함수로 옮긴다:\n  ' + strayWriters.join('\n  '))
const staleKnown = Object.keys(KNOWN_DIRECT_WRITERS).filter((p) => !writers.includes(p))
assert(staleKnown.length === 0, '해소된 직접 쓰기 예외는 KNOWN_DIRECT_WRITERS에서 지운다: ' + staleKnown.join(', '))
for (const [p, why] of Object.entries(KNOWN_DIRECT_WRITERS)) assert(/해소:/.test(why) && /#\d+/.test(why), `KNOWN_DIRECT_WRITERS ${p}: 해소 조건과 추적 번호 필요`)
// C2(서버·도구, #1171 B단계): 공고 표는 DB 입구(ingest_job·job_judgment_write)로만 — 입구 문장·시험 도구·알려진 빚 목록 밖의 직접 쓰기는 막는다
for (const d of ['crawler']) if (fs.existsSync(new URL(d + '/', root))) walk(d)
const serverFiles: Files = new Map([...files].map(([p, t]) => [p, t || (/\.(?:py|sh|sql)$/.test(p) ? fs.readFileSync(new URL(p, root), 'utf8') : t)]))   // 걷기는 import 그래프용이라 .py·.sh·.sql 내용을 읽지 않음
const serverWriters = serverJobWriters(serverFiles)
const listed = { ...SERVER_JOB_WRITE_ENTRIES, ...SERVER_JOB_WRITE_TOOLING, ...KNOWN_SERVER_JOB_WRITERS }
const strayServer = serverWriters.filter((p) => !(p in listed))
assert(strayServer.length === 0, '서버·도구가 공고 표에 직접 씀 — 내용 칸은 public.ingest_job, 판정 칸은 public.job_judgment_write로:\n  ' + strayServer.join('\n  '))
const staleServer = Object.keys(listed).filter((p) => !serverWriters.includes(p))
assert(staleServer.length === 0, '직접 쓰기가 없어진 파일은 서버 쓰기 목록에서 지운다: ' + staleServer.join(', '))
for (const [p, why] of Object.entries(KNOWN_SERVER_JOB_WRITERS)) assert(/해소:/.test(why) && /#\d+/.test(why), `KNOWN_SERVER_JOB_WRITERS ${p}: 해소 조건과 추적 번호 필요`)
// C1(수집기 가져오기, 2026-12-01 누락 보완): 위 경계 검사는 crawler/를 걷기 전에 돌아 수집기의 가져오기를 보지 않았다 — 걸은 뒤 수집기 파일만 다시 본다
const crawlerViol = check(files).filter((v) => v.from.startsWith('crawler/'))
const strayCrawler = crawlerViol.filter((v) => !(v.from in KNOWN_BLOCK_VIOLATIONS))
assert(strayCrawler.length === 0, '수집기(05) 블록 경계 위반:\n  ' + strayCrawler.map((v) => `[${v.kind}] ${v.from}${v.to ? ' → ' + v.to : ''}: ${v.detail}`).join('\n  '))
const staleViol = Object.keys(KNOWN_BLOCK_VIOLATIONS).filter((p) => !crawlerViol.some((v) => v.from === p))
assert(staleViol.length === 0, '해소된 경계 예외는 KNOWN_BLOCK_VIOLATIONS에서 지운다: ' + staleViol.join(', '))
for (const [p, why] of Object.entries(KNOWN_BLOCK_VIOLATIONS)) assert(/해소:/.test(why) && /#\d+/.test(why), `KNOWN_BLOCK_VIOLATIONS ${p}: 해소 조건과 추적 번호 필요`)
// C6: 브라우저 코드가 부르는 서버 함수는 실제로 있어야 하고, 앱(02)은 목록에 없는 서버 함수를 직접 부르지 않는다
const calls = apiCalls(files)
const missingApi = calls.filter((c) => !files.has(`api/${c.route}.js`))
assert(missingApi.length === 0, '없는 서버 함수를 부름(api/이름.js 없음):\n  ' + missingApi.map((c) => `${c.from} → /api/${c.route}`).join('\n  '))
const appCalls = calls.filter((c) => blockOf(c.from) === '02' && !(c.route in APP_DIRECT_API_CALLS))
assert(appCalls.length === 0, '앱(02)이 서버 함수를 직접 부름 — 공용 데이터 모듈을 쓰거나 APP_DIRECT_API_CALLS에 경로·이유를 적는다:\n  ' + appCalls.map((c) => `${c.from} → /api/${c.route}`).join('\n  '))
// 운영 검사 나누기(대표 2026-12-24): 지도·메뉴 검사를 부르지 않는 파일(change-impact.mjs NO_WEB_AREA)은 웹 화면·웹이 부르는 서버 함수에서 실제로 닿지 않아야 한다. 닿게 되면 그 목록에서 뺀다.
{
  const roots = [...files.keys()].filter((p) => /^src\/(?:main|entry-server)\.tsx$/.test(p) || (/^api\/[^_/]+\.js$/.test(p) && !/^api\/(?:intake|location-hook)\.js$/.test(p)))
  assert(roots.length >= 4, '웹 입구를 찾음: ' + roots.join(', '))
  const seen = new Set(roots), queue = [...roots]
  for (let p = queue.pop(); p; p = queue.pop()) for (const spec of valueImports(files.get(p) ?? '')) { const t = resolveImport(files, p, spec); if (t && !seen.has(t)) { seen.add(t); queue.push(t) } }
  assert(seen.has('src/pages/Home.tsx') || seen.size > 100, '그래프가 실제 화면까지 닿음')
  const leaked = [...seen].filter((p) => NO_WEB_AREA.some((r: RegExp) => r.test(p)))
  assert(leaked.length === 0, '웹이 쓰는 파일이 지도·메뉴 검사 생략 목록에 있음: ' + leaked.join(', '))
}
const counts: Record<string, number> = {}
for (const p of files.keys()) if (isSource(p)) { const b = blockOf(p)!; counts[b] = (counts[b] ?? 0) + 1 }
console.log('blocks.test.ts: 소유·방향·계약·쓰기 입구·서버 함수 호출(' + calls.length + '곳) 통과 ' + Object.entries(counts).sort().map(([b, n]) => `${b}:${n}`).join(' '))
