// 공고 내용 번역 실행기(대표 2026-12-15 "베트남 사이트는 하이쿠"). GitHub Actions(job-translate.yml)가 돈다.
// 공개 중인 공고의 제목·상세요강 줄·자유 서술 칸(src/lib/jobTranslation.ts translatableTexts)을 한국어·영어로 옮겨 public.job_translations에 저장한다.
// 공고 표(local_jobs)·위치·판정 칸은 읽기만 한다(쓰지 않음). 수집·등록 입구·등록 뒤 보충(job-ocr-check)과 겹치지 않는 별도 표·별도 작업이다.
// 비용(2026-12-15 운영 검증 뒤 근본 수정):
//  - 같은 글은 다시 묻지 않는다 — 같은 번역 규칙 판(version)으로 이미 번역한 글자는 어느 공고에서 나왔든 다시 쓴다(공고 사이 공유, 언어마다 따로).
//  - AI 한 번 부를 때마다 기존 외부 API 월 한도 장치(external_api_reserve('anthropic_translate'))로 먼저 센다 — 한도면 그 자리에서 멈추고
//    다음 달(또는 한도를 올린 뒤) 이어서 한다. 토큰·예상 비용은 실행 요약에 남긴다.
//  - 검사(숫자·요일·달·전화번호)에 떨어진 줄은 그 공고의 비공개 칸(failed)에 사유·횟수를 남기고 다음 실행에 다시 묻는다 — 같은 판에서 3번까지.
//    3번 떨어지면 원문 그대로 두고(묻지 않음) 요약에 '포기'로 센다. 번역 규칙 판이 바뀌면 다시 묻는다.
// 실패(열쇠 없음·HTTP·잘림·JSON 깨짐)면 그 공고는 저장하지 않고 다음 실행에 다시(원문 베트남어 그대로 보임). 원문·열쇠는 로그에 쓰지 않는다.
// 필요 환경변수: SUPABASE_DB_URL, ANTHROPIC_API_KEY. 선택: TRANSLATE_LIMIT(한 번에 처리할 공고 수, 기본 100), TRANSLATE_DRY_RUN=1(쓰기 없음).
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { askJSON } from '../ocr/ai-ask.mjs'
import { translateCommunity } from './community-translate.mjs'
import { translatableTexts, cardTexts, rejectReason, trKey, TRANSLATE_VERSION, TRANSLATE_MAX_TRIES, TR_LANGS } from '../../src/lib/jobTranslation.ts'
import { cardTitle } from '../../src/lib/cardText.ts'
import { compileDict, lookupIn } from '../../src/lib/i18nLookup.ts'
import { KO } from '../../src/data/i18n/ko.ts'
import { EN } from '../../src/data/i18n/en.ts'

export const TRANSLATE_MODEL = process.env.TRANSLATE_AI_MODEL || 'claude-haiku-5-5'
const BATCH = 40   // 한 번 묻는 줄 수 상한(답이 잘리지 않게)
export const BUDGET_API = 'anthropic_translate'   // external_api_limits 한 줄(월 호출 한도)
// 예상 비용(로그용, 달러/백만 토큰): Haiku 입력 0.10 · 출력 0.50. 다른 모델이면 0으로 두고 토큰만 센다.
const PRICE = { 'claude-haiku-5-5': [0.10, 0.50] }

export const TRANSLATE_PROMPT = (texts) => `You translate Vietnamese job-post text for foreign readers of a Vietnamese job site.
Translate each item of the JSON array below into Korean ("ko") and English ("en").
Rules:
- Keep every digit sequence exactly as written, with the same dots and commas (e.g. "8.000.000", "7h30", "25-35"). Never compute, convert or reformat amounts or times (no 12-hour am/pm, no "8 million" -> "8,000,000").
- Translate the unit words around the numbers, always the same way:
  triệu / tr = ko "백만", en "million" · nghìn / ngàn / k = ko "천", en "thousand" · đ / VNĐ / VND / đồng = ko "동", en "VND"
  /tháng = ko "/월", en "/month" · /ngày = ko "/일", en "/day" · /giờ, /h = ko "/시간", en "/hour" · tiếng / giờ (hours) = ko "시간", en "hours".
  Example: "8 - 10 triệu/tháng" -> ko "8 - 10백만/월", en "8 - 10 million/month" (do not add a currency word that is not written).
- Weekdays: write the full name, never a bare digit ("Thứ 2" = ko "월요일", en "Monday"; "CN"/"Chủ nhật" = ko "일요일", en "Sunday").
- Months: "tháng 12" = ko "12월", en "December". "thưởng tháng 13" / "lương tháng 13" = ko "13번째 달 급여(연말 보너스)", en "13th-month salary".
  A duration "2 tháng" = ko "2개월", en "2 months" (not "2월").
- Keep company names, brand names, person names, place names, street names and industrial park names unchanged (do not translate or transliterate them). Translate every other Vietnamese word, including technical terms (e.g. "ép nhựa" = plastic injection molding).
- Translate job terms by meaning (e.g. "tăng ca" = overtime, "bao ăn ở" = meals and accommodation provided, "ca đêm" = night shift, "xoay ca" = rotating shifts, "lương" = salary, "thu nhập" = ko "수입", en "income").
- Translate each item on its own. Never copy a word, name or fact from another item into it (e.g. a brand named only in another item).
- Do not add, remove or explain information. Never add phone numbers, links or contact details.
- Keep each item as one line. If an item is already not Vietnamese, copy it unchanged.
Answer only JSON: {"ko": [..same number of items..], "en": [..same number of items..]}

Items:
${JSON.stringify(texts)}`

// 화면 고정 사전(1단계)이 이미 바꾸는 글자(화면이 만든 문구 'N vị trí; số người chưa nêu' 등)는 AI에 묻지 않는다 — 화면이 사전으로 바꾼다.
const DICTS = { ko: compileDict(KO, 'ko'), en: compileDict(EN, 'en') }
export const dictionaryCovers = (t) => Object.values(DICTS).every((d) => lookupIn(d, t) !== null)
/** 이 공고에서 AI에 맡길 글자(사전이 바꾸는 글자 뺌). */
export const jobTexts = (job) => translatableTexts(job).filter((t) => !dictionaryCovers(t))

/** 원문 지문: 번역 규칙 판 + 번역할 글자 목록. 같고 다시 물을 줄이 없으면 그 공고를 건너뛴다. */
export const sourceHash = (texts) => createHash('sha256').update(`${TRANSLATE_VERSION}\n${texts.join('\n')}`).digest('hex').slice(0, 32)

/** 이 판에서 이 글자를 다시 물어도 되는가(떨어진 횟수가 상한 미만). */
const retryable = (failed, t) => !failed?.[t] || (failed[t].n ?? 0) < TRANSLATE_MAX_TRIES

/**
 * 묻지 않은 글자만 AI에 묻는다(BATCH씩). 이미 있는 번역(prev: 이 공고의 같은 판 짝 · cache: 다른 공고의 같은 판 짝)은 다시 쓴다.
 * failed: 언어별 { 글자: { n: 떨어진 횟수, r: 사유 } } — 상한에 닿은 글자는 묻지 않는다.
 * reserve(): AI를 부르기 전에 월 한도를 센다(false면 멈춤 — budget_exhausted). ask는 시험에서 바꿔 넣는다. 그 밖의 오류는 던진다.
 */
export async function translateTexts(texts, { prev = {}, cache = {}, failed = {}, reserve = async () => true, ask = (p, o) => askJSON(p, { model: TRANSLATE_MODEL, maxTokens: 16000, strict: true, ...o }) } = {}) {
  const pairs = Object.fromEntries(TR_LANGS.map((l) => [l, {}]))
  const fails = Object.fromEntries(TR_LANGS.map((l) => [l, {}]))
  const todo = []
  let reused = 0, exhausted = 0
  for (const t of texts) {
    let missing = false, shared = false
    for (const l of TR_LANGS) {
      const v = prev[l]?.[t] ?? cache[l]?.get?.(t)
      if (typeof v === 'string') { pairs[l][t] = v; if (prev[l]?.[t] === undefined) shared = true }
      else missing = true
    }
    if (shared) reused++
    if (!missing) continue
    if (TR_LANGS.some((l) => pairs[l][t] === undefined && retryable(failed[l], t))) todo.push(t)
    else { exhausted++; for (const l of TR_LANGS) if (failed[l]?.[t]) fails[l][t] = failed[l][t] }
  }
  let asked = 0, rejected = 0, calls = 0, inTok = 0, outTok = 0
  for (let i = 0; i < todo.length; i += BATCH) {
    const part = todo.slice(i, i + BATCH)
    if (!(await reserve())) { const e = new Error('budget_exhausted'); e.partial = { pairs, fails, asked, rejected, calls, inTok, outTok, reused, exhausted }; throw e }
    const a = await ask(TRANSLATE_PROMPT(part), { onUsage: (u) => { inTok += u.input_tokens ?? 0; outTok += u.output_tokens ?? 0 } })
    calls++
    asked += part.length
    for (const l of TR_LANGS) {
      const arr = a?.[l]
      if (!Array.isArray(arr) || arr.length !== part.length) throw new Error(`bad_answer_${l}`)
      part.forEach((src, j) => {
        if (pairs[l][src] !== undefined) return
        const why = rejectReason(src, arr[j])
        if (why === null) { pairs[l][src] = arr[j].trim(); return }
        rejected++
        // 비공개 칸에 사유·횟수만(원문·답 글자는 남기지 않음 — 운영 로그·표에 공고 글을 복사하지 않는다)
        fails[l][src] = { n: (failed[l]?.[src]?.n ?? 0) + 1, r: why }
      })
    }
  }
  // 이전에 떨어졌는데 이번에도 묻지 않은(상한 아님) 줄은 없다 — todo에 들어감. 성공한 줄은 fails에서 빠진다.
  return { pairs, fails, asked, rejected, calls, inTok, outTok, reused, exhausted }
}

/** 같은 판 번역 짝(공고 사이 공유): 언어별 Map(글자 → 번역). */
export function buildCache(rows) {
  const cache = Object.fromEntries(TR_LANGS.map((l) => [l, new Map()]))
  for (const r of rows) {
    if (r.version !== TRANSLATE_VERSION || !cache[r.lang]) continue
    for (const [k, v] of Object.entries(r.pairs ?? {})) if (typeof v === 'string' && !cache[r.lang].has(k)) cache[r.lang].set(k, v)
  }
  return cache
}

export const estimateUsd = (model, inTok, outTok) => { const p = PRICE[model]; return p ? (inTok * p[0] + outTok * p[1]) / 1e6 : 0 }

async function main() {
  const { SUPABASE_DB_URL, ANTHROPIC_API_KEY } = process.env
  if (!SUPABASE_DB_URL) { console.error('SUPABASE_DB_URL 필요'); process.exit(1) }
  if (!ANTHROPIC_API_KEY) { console.error('ANTHROPIC_API_KEY 필요'); process.exit(1) }
  const limit = Math.max(1, Math.min(1000, Number(process.env.TRANSLATE_LIMIT) || 100))
  const dry = process.env.TRANSLATE_DRY_RUN === '1'
  const { testJobSql } = await import('../ops/auto-cutoff.mjs')
  const pg = (await import('pg')).default
  const client = new pg.Client({ connectionString: SUPABASE_DB_URL })
  await client.connect()
  const n = { target: 0, done: 0, skipped: 0, failed: 0, waiting: 0, asked: 0, rejected: 0, retry: 0, exhausted: 0, reused: 0, calls: 0, inTok: 0, outTok: 0 }
  let stop = '', community = null
  try {
    community = await translateCommunity(client, translateTexts, { dry }).catch((e) => ({ error: String(e?.message ?? '').slice(0, 80) })) // 커뮤니티가 막혀도 공고 번역은 한다
    // 공개 중인 공고(목록·상세가 읽는 조건과 같음: active·관리자 숨김 아님), 새 공고부터. 시험 공고는 AI를 부르지 않는다.
    const { rows } = await client.query(`
      select j.id, j.title, j.company, j.description, j.salary, j.hours, j.work_days, j.job_duration, j.age_requirement, j.education, j.preference,
             j.required_documents, j.language_requirement, j.gender_requirement, j.salary_note,
             coalesce((select jsonb_object_agg(t.lang, jsonb_build_object('hash', t.source_hash, 'version', t.version, 'pairs', t.pairs, 'failed', t.failed)) from public.job_translations t where t.job_id = j.id), '{}'::jsonb) as prev
      from public.local_jobs j
      where j.active is true and j.admin_hidden is false and not (${testJobSql('j')})
      order by j.posted_at desc nulls last, j.id desc`)
    n.target = rows.length
    const cache = buildCache((await client.query(`select lang, version, pairs from public.job_translations where version = $1`, [TRANSLATE_VERSION])).rows)
    const reserve = dry ? async () => true : async () => (await client.query(`select public.external_api_reserve($1) as ok`, [BUDGET_API])).rows[0]?.ok === true
    for (const job of rows) {
      const texts = jobTexts(job)
      const hash = sourceHash(texts)
      const cur = (l) => job.prev?.[l]?.version === TRANSLATE_VERSION ? job.prev[l] : null
      const failedBefore = Object.fromEntries(TR_LANGS.map((l) => [l, cur(l)?.failed ?? {}]))
      const retryKeys = new Set(TR_LANGS.flatMap((l) => Object.keys(failedBefore[l]).filter((k) => texts.includes(k) && retryable(failedBefore[l], k))))
      if (TR_LANGS.every((l) => cur(l)?.hash === hash) && retryKeys.size === 0) {
        n.skipped++
        n.exhausted += new Set(TR_LANGS.flatMap((l) => Object.keys(failedBefore[l]).filter((k) => texts.includes(k)))).size
        continue
      }
      if (stop || n.done >= limit) { n.waiting++; continue }
      const prev = Object.fromEntries(TR_LANGS.map((l) => [l, cur(l)?.pairs ?? {}]))
      let r
      try {
        r = await translateTexts(texts, { prev, cache, failed: failedBefore, reserve })
      } catch (e) {
        if (e?.message === 'budget_exhausted') { stop = 'budget'; n.waiting++; if (e.partial) { n.calls += e.partial.calls; n.inTok += e.partial.inTok; n.outTok += e.partial.outTok } continue }
        n.failed++
        console.log(`#${job.id} 번역 못 함(다음 실행에 다시): ${String(e?.message ?? '').slice(0, 60)}`)
        continue
      }
      n.asked += r.asked; n.rejected += r.rejected; n.exhausted += r.exhausted; n.reused += r.reused
      n.calls += r.calls; n.inTok += r.inTok; n.outTok += r.outTok
      n.retry += retryKeys.size
      const titleKey = trKey(cardTitle(job.title, job.company))
      const cardKeys = cardTexts(job)
      const cardOf = (l) => Object.fromEntries(cardKeys.filter((k) => typeof r.pairs[l][k] === 'string').map((k) => [k, r.pairs[l][k]]))
      // 새로 받은 번역은 다음 공고부터 바로 다시 쓴다(같은 실행 안에서도 같은 글을 두 번 묻지 않음)
      for (const l of TR_LANGS) for (const [k, v] of Object.entries(r.pairs[l])) if (!cache[l].has(k)) cache[l].set(k, v)
      if (!dry) {
        for (const l of TR_LANGS) {
          await client.query(`insert into public.job_translations (job_id, lang, title, pairs, card, source_hash, model, version, failed)
            values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            on conflict (job_id, lang) do update set title = excluded.title, pairs = excluded.pairs, card = excluded.card, source_hash = excluded.source_hash, model = excluded.model,
              version = excluded.version, failed = excluded.failed, updated_at = now()`,
            [job.id, l, r.pairs[l][titleKey] ?? null, r.pairs[l], cardOf(l), hash, TRANSLATE_MODEL, TRANSLATE_VERSION, r.fails[l]])
        }
      }
      n.done++
      const reasons = TR_LANGS.flatMap((l) => Object.values(r.fails[l]).map((f) => `${l}:${f.r}#${f.n}`))
      console.log(`#${job.id} 번역 ${texts.length}줄(다른 공고 번역 재사용 ${r.reused}, 새로 물음 ${r.asked}, 버림 ${r.rejected}${reasons.length ? ` [${reasons.join(' ')}]` : ''})${dry ? ' [dry-run]' : ''}`)
    }
  } finally {
    await client.end()
  }
  const usd = estimateUsd(TRANSLATE_MODEL, n.inTok, n.outTok)
  const line = `대상 ${n.target} · 이번 처리 ${n.done} · 변화 없음 ${n.skipped} · 다음 실행으로 ${n.waiting} · 실패 ${n.failed} · AI 호출 ${n.calls}회 · 물은 줄 ${n.asked} · 재사용 ${n.reused} · 버린 번역 ${n.rejected} · 다시 물음 ${n.retry} · 포기(원문 유지) ${n.exhausted} · 토큰 입력 ${n.inTok}/출력 ${n.outTok} · 예상 $${usd.toFixed(4)}${stop === 'budget' ? ` · 월 한도(${BUDGET_API})에 닿아 멈춤` : ''}`
  console.log(`번역 끝: ${line}`)
  const c = community
  const cline = !c || c.error ? `커뮤니티 번역 오류: ${c?.error ?? '실행 못 함'}` : `커뮤니티: 대상 ${c.target} · 처리 ${c.done} · 실패 ${c.failed} · AI ${c.calls}회 · 버린 번역 ${c.rejected} · 예상 $${estimateUsd(TRANSLATE_MODEL, c.inTok, c.outTok).toFixed(4)}${c.stop ? ` · 멈춤(${c.stop})` : ''}`
  console.log(!c || c.error ? `::warning::${cline}` : cline)
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFileSync } = await import('node:fs')
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### 공고 번역(${TRANSLATE_MODEL}, ${TRANSLATE_VERSION})\n${line}\n\n${cline}\n`)
  }
  if (stop === 'budget') console.log(`::warning::공고 번역 월 한도(${BUDGET_API})에 닿았습니다 — 남은 공고는 다음 달 또는 한도 조정 뒤 이어서 번역합니다.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
