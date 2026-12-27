// 등록 뒤 AI 처리(job-ocr-check.yml)의 비용 상한 한 곳(대표 2026-12-27 "1회 처리 건수 제한 + 실패 재시도 횟수 상한").
//  ① 한 번 실행에서 AI에 묻는 공고는 모든 단계를 합쳐 AI_JOB_LIMIT건까지. 넘는 공고는 아무것도 기록하지 않고 다음 실행이 이어서 한다.
//  ② 같은 입력으로 AI_MAX_TRIES번 실패한 공고는 그 단계에서 다시 묻지 않는다. 입력(원문·사진·규칙)이 바뀌면 처음부터 다시 센다. 같은 실행 안에서는 실패한 단계를 다시 하지 않는다.
//  서버 장애·한도 초과·열쇠 문제(답을 받지 못해 요금이 없음)는 횟수에 넣지 않는다 — 장애가 끝났을 때 멀쩡한 공고가 영영 멈추지 않게.
// 횟수는 판정 기록 칸 ocr_check.ai_tries에 남긴다(쓰기 입구 job_judgment_write, DB 구조 변경 없음).
// 업종 인터넷 검색(business-type)의 실패 횟수는 원래 있던 businessAttempt(3번)가 그대로 맡고, 여기서는 건수만 센다.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const AI_JOB_LIMIT = 20
export const AI_MAX_TRIES = 3

/** 답을 받지 못한 오류(요금 없음)인가 — 열쇠·한도·서버 장애·네트워크. */
export const isOutage = (message) => /HTTP (?:401|403|408|429|5\d\d)\b|ANTHROPIC_API_KEY 없음|fetch failed|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN/.test(String(message ?? ''))

/** 상한 없음 — 시험·저장 없는 미리 보기의 기본값. */
export const NO_LIMITS = { allow: async () => true, fail: async () => {}, report: () => {} }

const RUN_FILE = process.env.RUNNER_TEMP ? join(process.env.RUNNER_TEMP, 'ai-limits.json') : null   // 단계(프로세스)끼리 같은 실행의 건수를 이어 센다

export function openLimits(client, { file = RUN_FILE, limit = AI_JOB_LIMIT, maxTries = AI_MAX_TRIES, log = console.log } = {}) {
  const saved = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { jobs: [], failed: [] }
  const jobs = new Set(saved.jobs), failed = new Set(saved.failed)
  const save = () => { if (file) writeFileSync(file, JSON.stringify({ jobs: [...jobs], failed: [...failed] })) }
  const key = (input) => createHash('md5').update(String(input)).digest('hex')
  const triesOf = async (id) => (await client.query(`select ocr_check->'ai_tries' as tries from public.local_jobs where id = $1`, [id])).rows[0]?.tries ?? {}
  let waiting = 0, stopped = 0
  return {
    /** 이 공고를 이 단계에서 AI에 물어도 되는가. 된다고 하면 이번 실행의 건수에 넣는다. */
    async allow(id, step, input) {
      const job = String(id)
      if (failed.has(`${step}:${job}`)) return false
      if (!jobs.has(job) && jobs.size >= limit) { waiting++; return false }
      const t = (await triesOf(id))[step]
      if (t?.input === key(input) && t.n >= maxTries) { stopped++; return false }
      jobs.add(job); save()
      return true
    },
    /** AI 판독 실패를 센다. 기록을 못 남겨도 처리는 이어 간다. */
    async fail(id, step, input, error) {
      failed.add(`${step}:${id}`); save()
      const message = String(error?.message ?? error ?? '')
      if (isOutage(message)) return
      try {
        const tries = await triesOf(id)
        const n = (tries[step]?.input === key(input) ? tries[step].n : 0) + 1
        await client.query('select public.job_judgment_write($1, $2::jsonb)', [id, JSON.stringify({ merge: { ai_tries: { ...tries, [step]: { input: key(input), n, at: new Date().toISOString() } } } })])
        if (n >= maxTries) log(`::warning::#${id} ${step} AI 판독 ${n}번 실패 — 원문·사진이 바뀔 때까지 다시 묻지 않음`)
      } catch (e) { log(`::warning::#${id} ${step} 실패 횟수 기록 못 함: ${String(e?.message ?? '').slice(0, 80)}`) }
    },
    report(step) { log(`${step} AI 상한: 이번 실행 공고 ${jobs.size}/${limit}건 · 다음 실행으로 미룸 ${waiting}건 · 실패 ${maxTries}번으로 멈춘 공고 ${stopped}건`) },
  }
}
