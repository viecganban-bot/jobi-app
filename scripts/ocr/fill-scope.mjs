// 상세요강 보충(detail-fill.mjs)의 '다시 처리할 공고 고르기' — 기존 공고 수와 무관하게 바뀐 공고만 고른다(Lee 2026-12-09 구조 정상화).
// 예전에는 줄 번호표(detail_line_kinds) 전체가 FILL_VERSION에 들어 있어 줄 하나만 늘어도 대상 공고 전부를 다시 만들었다(2026-12-09 실측: 새 공고 3건 실행에서 54~57건 재처리).
// 이제 공고마다 ① 내용 지문(원문·글·포스터 글자·업종 한 줄) ② 기능별 규칙 지문(build·salary·hours) ③ 자기가 쓴 줄 키와 그때의 칸 번호표를 기록하고,
// 다시 처리할 이유가 실제로 있는 공고만 고른다. 읽는 규칙 코드 자체는 바꾸지 않는다(규칙 함수는 그대로).
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'

const md5 = (s) => createHash('md5').update(s).digest('hex')
const lib = (f) => readFileSync(new URL(`../../src/lib/${f}`, import.meta.url), 'utf8')
const ocr = (f) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8')

/** 기능별 규칙 지문. build = 상세요강 만들기(이 실행기·번호표 규칙 포함), salary = 급여 읽기, hours = 근무시간·교대 읽기.
 *  build가 바뀌면 모든 단계를 다시 하고, salary·hours만 바뀌면 그 단계만 다시 한다(급여 규칙이 바뀌어도 시간 읽기는 다시 안 한다). */
export function fillStamps(kindRules, executorSource) {
  const s = (parts) => md5(parts.join('\n')).slice(0, 8)
  return {
    build: s([JSON.stringify(kindRules.map((r) => [r.id, r.re.source, r.key])), executorRules(ruleSource(executorSource)),
      ...['jobDescriptionBuild.ts', 'jobDetailFill.ts', 'jobDetailSections.ts', 'jobRolePresentation.ts', 'aiClassifyGuard.ts'].map(lib)]),
    // 급여·근무시간은 AI가 읽는다(Lee 2026-12-10, read-pay-time-ai.mjs) — 지시문이 바뀌면 그 단계만 다시
    salary: s([...['sourceSalary.ts', 'salaryReader.ts'].map(lib), ocr('salary-fill.mjs'), ocr('read-pay-time-ai.mjs')]),
    hours: s([lib('jobDescriptionExtract.ts'), ocr('read-pay-time-ai.mjs')]),
  }
}

/** 수집 규칙 판(대표 2026-12-26): 글을 받을지 거절할지 정하는 파일들의 지문. 거절된 똑같은 글은 이 판이 바뀔 때만 다시 판정한다.
 *  설명 줄만 고친 것은 규칙 변경이 아니다. 판정에 쓰는 파일을 새로 만들면 여기에 넣는다(AI 판독기 read-*-ai.mjs는 저절로 들어간다). */
const JUDGE_FILES = ['api/_lib/intake-store.ts', 'scripts/ocr/ai-ask.mjs', 'scripts/ocr/ai-reader.mjs', 'policy/job-criteria.json', 'policy/job-posting-rules.json',
  ...['intakeEngine', 'locationPrecheck', 'autoLocationResolver', 'addressReader', 'companyReader', 'companyPlaceSearch', 'companyNameEvidence', 'industrialPark', 'administrativeArea',
    'workplaceIdentity', 'posterSource', 'goongLocate', 'addressLocate'].map((f) => `src/lib/${f}.ts`)]
export function judgeStamp(read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8')) {
  const readers = readdirSync(new URL('.', import.meta.url)).filter((f) => /^read-.*-ai\.mjs$/.test(f)).sort().map((f) => `scripts/ocr/${f}`)
  const rules = (text) => text.split('\n').filter((line) => !/^\s*(?:\/\/|\/?\*)/.test(line)).join('\n')
  return md5([...JUDGE_FILES, ...readers].map((f) => `${f}\n${rules(read(f))}`).join('\n')).slice(0, 12)
}

/** 관리자 선택 반영 줄(끝에 「// @admin-picks」 표시)은 규칙 지문에서 뺀다(대표 2026-12-17 관리자 분류 재사용).
 *  그 줄은 규칙이 아니라 관리자 결정을 넘기는 연결이고, 결정이 바뀐 공고는 아래 needsFillSql의 관리자 선택 조건이 그 공고 하나만 다시 고른다.
 *  이 줄들이 지문에 들어가면 연결을 넣는 것만으로 기준 시각 이후 공고 전부를 다시 만들고 AI(급여·근무시간)를 다시 부른다 — 일괄 재처리 금지. */
export const executorRules = (source) => String(source).split('\n').filter((line) => !line.includes('// @admin-picks')).join('\n')

/** 1회 건수·실패 횟수 상한 줄(끝에 「// @run-limit」 표시, ai-limits.mjs)도 규칙이 아니라서 지문에서 뺀다 — 상한을 넣거나 고친 것만으로 공고 전부를 다시 읽지 않게(대표 2026-12-27 비용 폭주 방지). */
export const ruleSource = (source) => String(source).split('\n').filter((line) => !line.includes('// @run-limit')).join('\n')

/** 이 공고에 붙은 관리자 칸 결정(job_ai_suggestions model 'lee', field 'line_kind')이 지난 상세요강 만들기 뒤에 생기거나 바뀌었나(SQL, 별칭 a).
 *  수정·해제도 created_at을 새로 적는다(api/_lib/admin-users.js). 지난 만들기 때 읽은 시각(admin_at)이 없으면 그때 시각(checked_at)과 비교한다.
 *  공고 번호 없는 관리자 결정(research_artifacts admin-line-pick, 대표 2026-12-18)은 공고에 붙지 않으므로 여기서 보지 않는다 — 다시 만드는 공고 없음.
 *  unlinked 표시 줄(#1633 중간 커밋이 그 줄이 없는 공고에 붙이던 기록 — 지금은 만들지 않음)은 혹시 남아 있어도 다시 만들 이유로 보지 않는다(기존 기록 호환). */
export const adminPickChangedSql = (a) => `exists (select 1 from public.job_ai_suggestions s
               where s.job_id = ${a}.id and s.model = 'lee' and s.field = 'line_kind'
                 and coalesce(s.value->>'unlinked', '') <> 'true'
                 and s.created_at > coalesce((${a}.ocr_check->'detail_fill'->>'admin_at')::timestamptz, (${a}.ocr_check->'detail_fill'->>'checked_at')::timestamptz, '-infinity'::timestamptz))`

/** 내용 지문(SQL). 저장된 결과 글(description)까지 넣어서 글이 바뀌면 다시 본다. 규칙 지문은 넣지 않는다(따로 비교). */
export const contentHashSql = (a = 'j') => `md5(coalesce(${a}.description,'') || '|' || coalesce(${a}.source_text,'') || '|' || coalesce(${a}.ocr_text,'') || '|' || coalesce(${a}.ocr_check->'business_type'->>'duty',''))`
export const contentHashJs = ({ description, source_text, ocr_text, duty }) => md5(`${description ?? ''}|${source_text ?? ''}|${ocr_text ?? ''}|${duty ?? ''}`)

/** 다시 처리할 이유가 있는 공고 조건(SQL, 별칭 a). 이유 = 처음 / 내용 바뀜 / 규칙 지문 바뀜 / 자기가 쓴 줄의 칸 번호표가 바뀜 / 이 공고에 붙은 관리자 칸 결정이 바뀜. */
export function needsFillSql(a, stamps) {
  const df = `${a}.ocr_check->'detail_fill'`
  const q = (v) => `'${String(v).replace(/[^a-f0-9]/g, '')}'`   // 고정 지문 글자(16진수)만
  return `(
    (${df}->>'hash') is distinct from ${contentHashSql(a)}
    or (${df}->'stamps'->>'build') is distinct from ${q(stamps.build)}
    or (${df}->'stamps'->>'salary') is distinct from ${q(stamps.salary)}
    or (${df}->'stamps'->>'hours') is distinct from ${q(stamps.hours)}
    or exists (select 1 from jsonb_array_elements_text(coalesce(${df}->'line_keys', '[]'::jsonb)) lk(key)
               join public.detail_line_kinds k on k.line_key = lk.key
               where (${df}->'kinds'->>lk.key) is distinct from (k.section || ':' || k.decided_by))
    or ${adminPickChangedSql(a)}
  )`
}

/** 한 공고에서 어느 단계를 다시 할지. detail_fill = 저장된 기록, contentNow = 지금 내용 지문. */
export function fillStages(detailFill, contentNow, stamps) {
  const prev = detailFill ?? {}
  const contentChanged = prev.hash !== contentNow
  const buildChanged = prev.stamps?.build !== stamps.build
  return {
    salary: contentChanged || buildChanged || prev.stamps?.salary !== stamps.salary,
    hours: contentChanged || buildChanged || prev.stamps?.hours !== stamps.hours,
    urgent: contentChanged || buildChanged,
  }
}

/** 이번에 이 공고가 참고한 줄 키와 그 줄에 적용된 칸 번호표(다음 실행이 '내 줄의 번호표가 바뀌었나'를 SQL로 비교). */
export function kindStamp(lineKeys, lineKinds) {
  const keys = [...new Set(lineKeys.filter(Boolean))].slice(0, 400)
  const kinds = {}
  for (const k of keys) if (lineKinds[k]) kinds[k] = `${lineKinds[k].section}:${lineKinds[k].by}`
  return { line_keys: keys, kinds }
}

/** AI 칸·복리후생 판정(ai-classify.mjs)이 일할 공고 조건(SQL, 별칭 없음, 값 $n = 복리후생 판정 지문 앞부분). 새 줄이 있거나 복리후생 판정 지문이 다름. 지문 식은 ai-classify의 hash와 같다. */
export const classifyNeedSql = (param = '$1') => `(jsonb_array_length(coalesce(ocr_check->'detail_fill'->'unclassified', '[]'::jsonb)) > 0
           or (ocr_check->'benefits_ai'->>'hash') is distinct from md5(${param} || concat_ws(E'\\n', nullif(source_text, ''), nullif(ocr_text, ''))))`

/** 복리후생 판정 지문(위 classifyNeedSql과 같은 식). 등록 뒤 판정(ai-classify.mjs)과 받는 곳(api/_lib/intake-finish.mjs)이 같은 값을 남겨야
 *  받는 곳이 이미 판정한 공고를 등록 뒤 판정이 다시 묻지 않는다(#1503 5-4). 규칙 판이 바뀌면 기준 시각 이후 공고를 한 번 다시 판정한다. */
export const BENEFIT_RULE_VERSION = 'benefit-ai-apply-20261207'  // 2026-12-07: 낱말표 거부권 제거(7485 "Bao chỗ ăn, ở")
export const CLASSIFY_MODEL = () => process.env.CLASSIFY_AI_MODEL || 'claude-haiku-5-5'
export const benefitHashPrefix = (model, codes) => model + '|' + JSON.stringify(codes) + '|' + BENEFIT_RULE_VERSION + '|'
/** 판정에 쓰는 원문 묶음(SQL concat_ws(E'\n', nullif(source_text,''), nullif(ocr_text,''))와 같은 글) */
export const benefitSource = (source_text, ocr_text) => [source_text, ocr_text].filter(Boolean).join('\n')
export const benefitHash = (prefix, source) => md5(prefix + source)

/** 받는 곳이 저장 전에 AI에 물었지만 값이 없었던 읽기(직업분류·근무일)의 입력 지문 — 저장 뒤 보충이 같은 입력을 다시 묻지 않게(2단계 AI 판독 중복 제거).
 *  받는 곳은 판정 칸(ocr_check)을 쓸 수 없어(R7) 원본 기록(job_ingest_raw.submitted._ai_reads, intake-store buildPayload)에 남긴다 — 1단계 _intake_points와 같은 자리.
 *  입력: 직업분류 = 제목|원문(occupation-fill src_hash와 같은 식), 근무일 = 원문+포스터 글자 줄바꿈 이음(detail-fill readWorkDaysOnce와 같은 식). 입력이 바뀌면 지문이 달라 다시 묻는다. */
export const askedHash = (input) => md5(String(input))
const intakeRawSql = (a, value) => `(select ${value} from public.job_ingest_raw r
  join public.job_ingest_log l on l.raw_id = r.id and l.step = 'dedup' and l.outcome = 'new'
  where r.job_id = ${a}.id and r.channel like 'crawler_%' order by r.id limit 1)`
export const intakeAskedSql = (a, key) => intakeRawSql(a, `r.submitted->'_ai_reads'->>'${key}'`)
/** 이 공고의 원문(source_text)이 사진 판독에서 온 글자인가(대표 2026-12-23, intake-store buildPayload _poster_source.text = 그 원문의 지문).
 *  원문이 나중에 실제 글로 바뀌었으면 지문이 달라 아니다. 참이면 포스터 대조가 원문을 근거로 치지 않는다. */
export const posterSourceSql = (a) => `coalesce(${intakeRawSql(a, "r.submitted->'_poster_source'->>'text'")} = md5(${a}.source_text), false)`
