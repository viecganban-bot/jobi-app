// 운영 - 지정 SQL 실행(ops-run-sql.yml)이 실제로 돌릴 SQL을 만든다(Lee 2026-11-09 "좁히기").
// 허용: ① 정식 입구로 기존 공고 고치기 1줄 — select public.ingest_job($ingest${...}$ingest$::jsonb) as job_id \gset
//          (JSON 안에 job_id 숫자 + update_fields 목록 필수. 새 공고 등록은 받는 곳(api/intake)으로만.)
//       ② 조회 1줄 문장 — select/with 로 시작, 끝에만 세미콜론, psql 명령(\) 없음, 변수는 :job_id만.
// 글자 검사만 믿지 않는다: 만든 SQL은 입구 호출 바로 뒤(입구 호출이 없으면 처음부터)에 SET TRANSACTION READ ONLY를 건다.
// 그 뒤 문장은 DB가 쓰기를 거부한다(함수 안 쓰기 포함). 한 트랜잭션이라 하나라도 실패하면 입구 호출까지 전부 취소된다.
import { readFileSync } from 'node:fs'

const INGEST = /^select public\.ingest_job\(\$ingest\$(.*)\$ingest\$::jsonb\) as job_id \\gset$/
const QUERY = /^(?:select|with)\s/i
// 읽기 전용 트랜잭션도 막지 못하는 관리 함수(접속 끊기·설정 바꾸기·서버 파일·외부 연결·잠금·대기)는 조회 줄에서 금지.
const ADMIN_FN = /\b(?:pg_\w+|lo_\w+|dblink\w*|set_config|current_setting|query_to_xml\w*|txid_\w*)\s*\(/i

// 화면 표시만 바꾸는 psql 명령(조회 결과를 GitHub 주석으로 찍을 때 씀)과 이미 넣는 읽기 전용 선언은 허용.
const DISPLAY = /^\\pset (?:tuples_only (?:on|off)|format (?:unaligned|aligned)|footer (?:on|off))$/
const READ_ONLY = /^set transaction read only;$/i

// 승인 범위 고정(Lee 2026-12-10 승인 구조 개선): 고치기 파일은 실행 전에 그 공고 한 줄을 찍어 두고, 입구 호출 뒤
// ① 입구가 돌려준 공고 번호 = 파일에 적은 job_id ② 바뀐 칸 ⊆ update_fields + 시스템 기록 칸 + 파일의 '-- 허용 변화:' 줄
// 을 DB 안에서 확인한다. 하나라도 어긋나면 0으로 나누기 오류 → 한 트랜잭션 전체 취소(승인 범위 초과 자동 차단).
// 시스템 기록 칸 = 입구·트리거가 고친 내용에 따라 다시 적는 장부(공개 상태·직업분류·원문·회사는 여기 없다 — 바뀌려면 허용 변화로 승인 요청에 보인다).
export const BOOKKEEPING = ['updated_at', 'ocr_check', 'logo_lookup', 'normalized_address', 'duplicate_status', 'duplicate_reason', 'duplicate_of', 'alerts_since']
// 입구가 함께 맞추는 칸: 직업 코드를 고치면 업종·근거가 같이 바뀐다(sync_occupation_category).
const DERIVED = { occupation_code: ['category', 'occupation_evidence'] }
const ALLOW_LINE = /^--\s*허용 변화:\s*(.*)$/
const FIELD = /^[a-z_][a-z0-9_]*$/

// 승인 요청·실행 기록에 보일 범위: 목적(첫 설명 줄)·대상 표·대상 행·변경 칸·값·허용 변화. 고치기 줄이 없으면 읽기 전용.
export function sqlScope(text) {
  const raw = String(text).split(/\r?\n/).map((l) => l.trim())
  const purpose = (raw.find((l) => l.startsWith('--') && !ALLOW_LINE.test(l)) ?? '').replace(/^--\s*/, '').slice(0, 300)
  const allow = raw.flatMap((l) => { const m = l.match(ALLOW_LINE); return m ? m[1].split(/[,\s]+/).filter(Boolean) : [] })
  const m = raw.map((l) => l.match(INGEST)).find(Boolean)
  if (!m) return { writes: false, purpose, allow }
  let p = null
  try { p = JSON.parse(m[1]) } catch { /* planSql이 거절 */ }
  const fields = Array.isArray(p?.update_fields) ? p.update_fields : []
  const values = Object.fromEntries(fields.map((f) => [f, p?.[f] ?? null]))
  return { writes: true, purpose, table: 'public.local_jobs', job_id: p?.job_id ?? null, update_fields: fields, values, allow }
}

export function planSql(text, { guard = false } = {}) {
  const errors = []
  let ingest = null
  const queries = [], display = []
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('--'))
  // 문장 = 세미콜론으로 끝나는 줄까지(여러 줄 조회 허용). 입구 호출·psql 표시 명령은 한 줄이 한 문장.
  const stmts = []
  let buf = []
  for (const line of lines) {
    if (!buf.length && (INGEST.test(line) || line.startsWith('\\'))) { stmts.push(line); continue }
    buf.push(line)
    if (line.endsWith(';')) { stmts.push(buf.join('\n')); buf = [] }
  }
  if (buf.length) errors.push(`마지막 문장이 세미콜론으로 끝나지 않음`)
  stmts.forEach((line, i) => {
    const n = `문장 ${i + 1}`
    const m = line.match(INGEST)
    if (m) {
      if (i !== 0) return errors.push(`${n}: 입구 호출은 맨 앞 1번만`)
      if (m[1].includes('$ingest$')) return errors.push(`${n}: 입구 값 안에 $ingest$ 금지`)
      let p
      try { p = JSON.parse(m[1]) } catch { return errors.push(`${n}: 입구 값이 올바른 JSON이 아님`) }
      if (!p || typeof p !== 'object' || Array.isArray(p)) return errors.push(`${n}: 입구 값은 JSON 객체여야 함`)
      if (!Number.isInteger(p.job_id) || p.job_id <= 0) return errors.push(`${n}: job_id(기존 공고 번호) 필수 — 새 공고는 받는 곳(api/intake)으로`)
      if (!Array.isArray(p.update_fields) || !p.update_fields.length || !p.update_fields.every((f) => typeof f === 'string'))
        return errors.push(`${n}: update_fields(고칠 칸 목록) 필수`)
      ingest = line
      return
    }
    if (DISPLAY.test(line)) return void display.push(line)
    if (READ_ONLY.test(line)) return
    if (!QUERY.test(line)) return errors.push(`${n}: 입구 호출과 조회(select/with)만 허용`)
    if (line.indexOf(';') !== line.length - 1) return errors.push(`${n}: 한 문장에 조회 1개, 세미콜론은 끝에만`)
    if (line.includes('\\')) return errors.push(`${n}: psql 명령(\\) 금지`)
    if (line.includes('$')) return errors.push(`${n}: $ 인용 금지`)
    // 따옴표 글자 안은 psql이 변수로 바꾸지 않고 함수로 실행되지도 않는다 → 빼고 본다.
    const code = line.replace(/'(?:[^']|'')*'/g, "''")
    // 큰따옴표 이름("pg_cancel_backend")·주석(/**/, --)은 함수 이름 검사를 피해 갈 수 있어 조회 줄에서 금지(Codex #590 지적).
    if (/["]|\/\*|--/.test(code)) return errors.push(`${n}: 큰따옴표 이름·주석 금지`)
    if (ADMIN_FN.test(code)) return errors.push(`${n}: 관리 함수 호출 금지`)
    const vars = code.match(/(?<!:):(?!:)['"]?[A-Za-z_]\w*/g) ?? []
    if (vars.some((v) => v !== ':job_id')) return errors.push(`${n}: psql 변수는 :job_id만`)
    if (vars.length && !ingest) return errors.push(`${n}: :job_id는 입구 호출 뒤에서만`)
    queries.push(line)
  })
  if (!ingest && !queries.length) errors.push('실행할 문장이 없음')
  const scope = sqlScope(text)
  const bad = scope.allow.filter((f) => !FIELD.test(f))
  if (bad.length) errors.push(`허용 변화 칸 이름 형식 오류: ${bad.join(', ')}`)
  if (scope.allow.length && !ingest) errors.push('허용 변화는 고치기 파일에서만')
  if (errors.length) return { ok: false, errors }
  const sql = ['\\set ON_ERROR_STOP 1', 'begin;']
  if (ingest && guard) {
    const id = scope.job_id
    const allowed = [...new Set([...scope.update_fields, ...scope.update_fields.flatMap((f) => DERIVED[f] ?? []), ...BOOKKEEPING, ...scope.allow])]
    const arr = `array[${allowed.map((f) => `'${f}'`).join(', ')}]::text[]`
    const diff = `from jsonb_each(:'scope_before'::jsonb) b, public.local_jobs j where j.id = ${id} and (to_jsonb(j) -> b.key) is distinct from b.value`
    sql.push(`select to_jsonb(j) as scope_before from public.local_jobs j where j.id = ${id} \\gset`, ingest,
      `select ${id} as approved_job_id, :job_id as ingest_job_id, 1 / (case when :job_id = ${id} then 1 else 0 end) as scope_target_ok;`,
      `select coalesce(string_agg(b.key, ', ' order by b.key), '없음') as changed_fields ${diff};`,
      `select coalesce(string_agg(b.key, ', ' order by b.key), '없음') as out_of_scope_fields, 1 / (case when count(*) = 0 then 1 else 0 end) as scope_fields_ok ${diff} and b.key <> all(${arr});`)
  } else if (ingest) sql.push(ingest)
  sql.push('set transaction read only;', ...display, ...queries, 'commit;')
  return { ok: true, sql: sql.join('\n') + '\n', writes: Boolean(ingest), scope }
}

// CLI: node scripts/ops/run-sql-plan.mjs <원본.sql> → 실행할 SQL(범위 확인 포함)을 표준 출력, 거부면 이유와 종료 코드 1
if (process.argv[1]?.endsWith('run-sql-plan.mjs')) {
  const r = planSql(readFileSync(process.argv[2], 'utf8'), { guard: true })
  if (!r.ok) { for (const e of r.errors) console.error(`::error::${e}`); process.exit(1) }
  process.stdout.write(r.sql)
}
