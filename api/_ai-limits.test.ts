// 등록 뒤 AI 처리의 비용 상한(scripts/ocr/ai-limits.mjs, 대표 2026-12-27): 1회 건수·실패 횟수. 가짜 DB(운영 접속·AI 호출 없음).
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AI_JOB_LIMIT, AI_MAX_TRIES, isOutage, openLimits } from '../scripts/ocr/ai-limits.mjs'
import { fillOccupations } from '../scripts/ocr/occupation-fill.mjs'
import { fillRolePay } from '../scripts/ocr/role-pay.mjs'
import { fillStamps } from '../scripts/ocr/fill-scope.mjs'
import { KIND_RULES } from '../src/lib/jobDetailFill.ts'

const eq = (a: unknown, b: unknown, name: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${name}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`) }
const quiet = () => {}

/** 판정 기록 칸만 흉내 낸 DB. rows = 대상 조회가 돌려줄 공고. */
function fakeDb(rows: Record<string, unknown>[] = []) {
  const checks = new Map<string, Record<string, unknown>>()
  return { checks, async query(sql: string, p: unknown[] = []) {
    if (sql.includes("ocr_check->'ai_tries'")) return { rows: [{ tries: checks.get(String(p[0]))?.ai_tries ?? null }] }
    if (sql.includes('job_judgment_write')) { checks.set(String(p[0]), { ...checks.get(String(p[0])), ...JSON.parse(String(p[1])).merge }); return { rows: [{ n: 1 }] } }
    if (sql.includes('distinct on')) return { rows: [] }
    return { rows: sql.includes('from public.local_jobs') ? rows : [] }
  } }
}
const dir = mkdtempSync(join(tmpdir(), 'ai-limits-'))
const run = (n: string) => ({ file: join(dir, n), log: quiet })
try {
  eq([AI_JOB_LIMIT, AI_MAX_TRIES], [20, 3], '정한 상한')

  // ① 건수: 단계(프로세스)가 달라도 같은 실행이면 합쳐 센다. 이미 센 공고는 다음 단계도 된다.
  const db = fakeDb()
  const a = openLimits(db, { ...run('r1'), limit: 2 })
  eq([await a.allow(1, 'ocr', 'x'), await a.allow(2, 'ocr', 'x'), await a.allow(3, 'ocr', 'x')], [true, true, false], '2건까지')
  const b = openLimits(db, { ...run('r1'), limit: 2 })
  eq([await b.allow('2', 'detail-fill', 'x'), await b.allow(3, 'detail-fill', 'x')], [true, false], '다음 단계도 같은 2건')
  eq(await openLimits(db, { ...run('r2'), limit: 2 }).allow(3, 'ocr', 'x'), true, '다음 실행에서 이어서')
  eq(db.checks.size, 0, '미룬 공고에는 아무것도 기록하지 않는다')

  // ② 실패 횟수: 실행마다 1번, 3번이면 멈춤. 입력이 바뀌거나 다른 단계면 다시 된다.
  for (let i = 1; i <= AI_MAX_TRIES; i++) {
    const l = openLimits(db, run(`f${i}`))
    eq(await l.allow(5, 'ocr', 'img'), true, `${i}번째 시도`)
    await l.fail(5, 'ocr', 'img', new Error('cut_off'))
    eq(await l.allow(5, 'ocr', 'img'), false, '같은 실행에서는 다시 하지 않는다')
  }
  const after = openLimits(db, run('f9'))
  eq([await after.allow(5, 'ocr', 'img'), await after.allow(5, 'ocr', 'img2'), await after.allow(5, 'role-pay', 'img')], [false, true, true], '3번 실패 뒤')

  // 멈춘 공고가 건수를 차지하지 않는다
  const one = openLimits(db, { ...run('f10'), limit: 1 })
  eq([await one.allow(5, 'ocr', 'img'), await one.allow(6, 'ocr', 'img')], [false, true], '멈춘 공고 다음 공고가 들어온다')

  // ③ 장애·한도·열쇠 문제는 횟수에 넣지 않는다
  for (const m of ['AI HTTP 529: overloaded', 'AI 판독 HTTP 429: x', 'AI HTTP 401: x', 'fetch failed', 'ANTHROPIC_API_KEY 없음']) eq(isOutage(m), true, m)
  for (const m of ['AI HTTP 400: image', 'cut_off', 'no_json', 'bad_json', 'no_answer', '이미지 다운로드 HTTP 404']) eq(isOutage(m), false, m)
  await openLimits(db, run('o1')).fail(8, 'ocr', 'img', new Error('AI HTTP 529: overloaded'))
  eq(db.checks.has('8'), false, '장애는 기록 없음')

  // ④ 실제 단계: 직업분류·직무별 급여가 상한만큼만 AI를 부른다
  const jobs = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, origin: 'crawler', title: `t${i}`, text: `글 ${i}`, body: '', source_text: `글 ${i}`, src_hash: `h${i}`, grp: `g${i}`, tried: null, intake_tried: null, active: false, asked: null }))
  const odb = fakeDb(jobs)
  let asked = 0
  const bad = async () => { asked++; throw new Error('cut_off') }
  await fillOccupations(odb, 'true', bad, openLimits(odb, { ...run('s1'), limit: 2 }))
  eq(asked, 2, '직업분류 5건 중 2건만 물음')
  await fillOccupations(odb, 'true', bad, openLimits(odb, { ...run('s2'), limit: 2 }))
  await fillOccupations(odb, 'true', bad, openLimits(odb, { ...run('s3'), limit: 2 }))
  asked = 0
  const seen: string[] = []
  await fillOccupations(odb, 'true', async (x: { text: string }) => { seen.push(x.text); throw new Error('cut_off') }, openLimits(odb, { ...run('s4'), limit: 2 }))
  eq(seen, ['글 2', '글 3'], '3번 실패한 두 건은 건너뛰고 다음 공고로')
  const rdb = fakeDb(jobs)
  await fillRolePay(rdb, { write: true, read: bad, log: quiet, limits: openLimits(rdb, { ...run('s5'), limit: 3 }) })
  eq(asked, 3, '직무별 급여 5건 중 3건만 물음')

  // ⑤ 상한 줄은 규칙 지문 밖 — 넣거나 고쳐도 이미 처리한 공고를 다시 읽지 않는다
  const src = readFileSync(new URL('../scripts/ocr/detail-fill.mjs', import.meta.url), 'utf8')
  const limitLines = src.split('\n').filter((l) => l.includes('// @run-limit'))
  eq(limitLines.length > 0, true, '상한 줄이 있다')
  for (const l of limitLines) if (/job_judgment_write|kindStamp|buildDescription|LINE_KINDS/.test(l)) throw new Error(`상한 줄이 판정·저장을 바꿈: ${l}`)
  const plain = src.split('\n').filter((l) => !l.includes('// @run-limit')).join('\n')
  eq(fillStamps(KIND_RULES, src), fillStamps(KIND_RULES, plain), '지문 그대로')
} finally { rmSync(dir, { recursive: true, force: true }) }
console.log('ai-limits ok')
