// Runs only with separate administrator test credentials. Private record; always cleaned up.
import pg from 'pg'
import { chromium } from 'playwright'
import { randomUUID } from 'node:crypto'
import { checkDetailRegenerated, workflowState } from './admin-line-pick-detail.mjs'
import { openEmailLogin } from './web-login.mjs'

const { ADMIN_E2E_EMAIL, ADMIN_E2E_PASSWORD, SUPABASE_DB_URL } = process.env
if (!ADMIN_E2E_EMAIL || !ADMIN_E2E_PASSWORD || !SUPABASE_DB_URL) {
  console.log('FAILED: 비밀값 없음 (ADMIN_E2E_EMAIL / ADMIN_E2E_PASSWORD / SUPABASE_DB_URL)')
  process.exit(1)
}
const base = process.env.ADMIN_E2E_BASE_URL || 'https://www.viecganban.vn'
const db = new pg.Client({ connectionString: SUPABASE_DB_URL, connectionTimeoutMillis: 15000 })
let browser, jobId, line
try {
  await db.connect()
  const marker = randomUUID().replace(/-/g, '').slice(0, 12)
  line = 'E2E kiem tra muc tuyen dung ' + marker
  const check = { detail_fill: { unclassified: [line] } }
  // 등록은 입구(ingest_job) 하나만(Lee 2026-10-29). 비공개로 넣은 뒤 숨김·점검 칸은 DB 소유자 갱신으로(R7: 기계만).
  const inserted = await db.query('select public.ingest_job($1::jsonb) as id', [JSON.stringify({
    channel: 'sql_file', title: 'E2E PRIVATE ' + marker, company: 'E2E private validation', active: false, description: '',
    source_text: 'E2E private validation\n' + line,
    source_url: 'https://github.com/KHOAILANG0926/jobi-app/blob/master/scripts/ops/admin-line-pick-e2e.mjs#' + marker })])
  jobId = inserted.rows[0].id
  await db.query('update public.local_jobs set admin_hidden = true, ocr_check = $2::jsonb where id = $1', [jobId, JSON.stringify(check)])
  browser = await chromium.launch({ headless:true })
  const page = await browser.newPage()
  await page.goto(base + '/dang-nhap?redirect=/admin', { waitUntil:'domcontentloaded' })
  await openEmailLogin(page)
  await page.locator('input[type="email"]').fill(ADMIN_E2E_EMAIL)
  await page.locator('input[type="password"]').fill(ADMIN_E2E_PASSWORD)
  await page.locator('button[type="submit"]').click()
  await page.waitForURL(/\/admin(?:[?#]|$)/, { timeout:30000 })
  await page.getByRole('button',{name:/Jobs/}).click()
  const text = page.getByText(line, { exact:true })
  await text.waitFor({ state:'visible', timeout:30000 })
  console.log('PASS: 비공개 시험 줄이 관리자 목록에 표시됨 #' + jobId)
  const item = text.locator('xpath=..')
  await item.getByLabel(/^Chọn loại cho tin /).selectOption('02')   // 항목마다 종류·적용 범위 선택 칸 2개(#1633) — 종류 칸만, 범위는 기본 '이번 공고만'
  await item.getByRole('button',{ name:'Lưu lựa chọn' }).click()
  await page.getByText(line, { exact:true }).waitFor({ state:'detached', timeout:30000 })
  // 관리자 분류 재사용(대표 2026-12-17): 결정은 기록 표 job_ai_suggestions(model 'lee')에, 기본 범위는 이번 공고만 — 모든 공고에 퍼지는 detail_line_kinds에는 쓰지 않는다
  const kind = await db.query(`select value->>'section' as section, value->>'scope' as scope from public.job_ai_suggestions where job_id=$1 and field='line_kind' and evidence=$2 and model='lee' and status<>'rejected'`,[jobId,line])
  if(kind.rows[0]?.section!=='02' || kind.rows[0]?.scope!=='job') throw Error('DB 관리자 결정(section=02, 이번 공고만) 검사 실패')
  const spread = await db.query('select count(*)::int as n from public.detail_line_kinds where example=$1',[line])
  if(spread.rows[0]?.n!==0) throw Error('이번 공고만 선택이 공통 번호표(detail_line_kinds)에 퍼짐')
  console.log('PASS: 클릭 선택이 DB 관리자 결정(section=02, 이번 공고만)으로 저장되고 다른 공고로 퍼지지 않음')
  // Existing job-ocr-check workflow regenerates description from original, not manual edits.
  // 그 작업이 꺼져 있으면 이 단계만 건너뛴다(대표 2026-12-21) — 위 저장 검사와 아래 자동 채우기 검사는 그대로.
  const state = await workflowState('job-ocr-check.yml')
  const detail = await checkDetailRegenerated({ state, line, readDescription: async () => (await db.query('select description from public.local_jobs where id=$1',[jobId])).rows[0]?.description })
  console.log(detail === 'skipped' ? `SKIP: 상세 반영 확인 — 상세를 다시 만드는 작업(job-ocr-check)이 꺼져 있음(${state})` : 'PASS: DB 상세 내용에 Yêu cầu 영역의 원문 줄 반영됨')
  // #701 D(2026-11-26, #1083): 원문 붙여 넣기 → 'Phân tích tự động'이 공통 판독기로 칸을 채우는지(저장하지 않음 — DB 쓰기 없음).
  const sample = 'CTY KDA tuyển nam, nữ làm linh kiện tai nghe tại KCN Yên Phong\nCông ty TNHH KDA\nĐịa chỉ: Lô A1, KCN Yên Phong, Bắc Ninh\nLương: 8.000.000đ/tháng\nLH: 0877 880 756'
  await page.getByRole('button',{ name:/^Đăng tin trực tiếp/ }).click()   // 등록 양식은 '직접 등록' 구역 안(#1645)
  await page.locator('textarea[placeholder^="Dán nội dung bài đăng"]').fill(sample)
  await page.getByRole('button',{ name:/Phân tích tự động/ }).click()
  const filled = async (placeholder) => page.locator(`input[placeholder="${placeholder}"]`).inputValue()
  const got = { company: await filled('Tên công ty'), phone: await filled('0912 345 678'), salary: await filled('VD: 5-7 triệu/tháng'), location: await filled('VD: Hà Nội — Cầu Giấy') }
  if (got.company !== 'CTY KDA' || got.phone !== '0877880756' || got.salary !== '8.000.000đ/tháng' || !got.location.includes('Bắc Ninh'))
    throw Error('원문 자동 채우기 결과 불일치: ' + JSON.stringify(got))
  console.log('PASS: 원문 자동 채우기(공통 판독기) — ' + JSON.stringify(got))
  await page.screenshot({path:'admin-line-pick-e2e.png', fullPage:true})
  console.log('E2E PASS: 테스트 화면 확인 완료')
} catch(e) {
  console.error('E2E FAIL:', e instanceof Error?e.stack:String(e))
  process.exitCode=1
} finally {
  if(browser) await browser.close().catch(()=>{})
  if(jobId!==undefined) {
    await db.query('delete from public.local_jobs where id=$1',[jobId]).catch(e=>{console.error('CLEANUP job error:',e.message);process.exitCode=1})
    await db.query('delete from public.detail_line_kinds where example=$1 and decided_by=\'lee\'',[line]).catch(e=>{console.error('CLEANUP kind error:',e.message);process.exitCode=1})
    const remaining=await db.query('select count(*)::int as n from public.local_jobs where id=$1',[jobId]).catch(()=>null)
    const kindsLeft=await db.query('select count(*)::int as n from public.detail_line_kinds where example=$1',[line]).catch(()=>null)
    if(remaining?.rows[0]?.n!==0 || kindsLeft?.rows[0]?.n!==0) {console.error('CRITICAL: test row cleanup not confirmed #' + jobId);process.exitCode=1}
    else console.log('PASS: 비공개 시험 공고 및 분류 행 삭제 검증')
  }
  await db.end().catch(()=>{})
}
