// Lee 2026-11-01: 자동 작업은 config/auto-processing-cutoff.json 시각 이후에 만든 공고만 다룬다(기존 공고 보호).
// OCR·AI 칸·상세 채우기·검사·다시 수집 대기열이 모두 이 한 파일을 읽는다(Python: crawler/auto_cutoff.py).
import { readFileSync, readdirSync } from 'node:fs'

export const AUTO_CUTOFF = JSON.parse(readFileSync(new URL('../../config/auto-processing-cutoff.json', import.meta.url), 'utf8')).created_after
if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(AUTO_CUTOFF)) throw new Error('auto-processing-cutoff.json created_after 형식 오류')

// 시험 공고 분리(대표 2026-12-10): 운영 화면 시험(E2E)이 운영 DB에 잠깐 넣는 비공개 시험 공고는 실제 공고 처리(AI 판독·업종·직업분류·대표 이미지·검사표·다시 읽기)에서 뺀다.
// '명확하게 식별됨' = 원문 주소(source_url)가 이 저장소에 실제로 있는 시험 스크립트(scripts/ops/*-e2e.mjs) 주소 + '#표지'와 정확히 같음 — 시험 스크립트만 이렇게 넣는다(수집기는 github.com을 원문 주소로 쓰지 않음).
// 이름·제목·회사에 'E2E'·'test'가 있다는 것만으로는 시험 공고로 보지 않는다(실제 공고·식별 불명 공고는 그대로 처리).
const TEST_SCRIPTS = readdirSync(new URL('./', import.meta.url)).filter((f) => /^[a-z0-9-]+-e2e\.mjs$/.test(f)).map((f) => f.replace(/\.mjs$/, '')).sort()
if (!TEST_SCRIPTS.length) throw new Error('시험 스크립트(scripts/ops/*-e2e.mjs) 목록을 못 읽음')
export const TEST_JOB_SOURCE = `^https://github\\.com/KHOAILANG0926/jobi-app/blob/master/scripts/ops/(${TEST_SCRIPTS.join('|')})\\.mjs#[A-Za-z0-9-]+$`
const TEST_JOB_RE = new RegExp(TEST_JOB_SOURCE.replace(/\\\\/g, '\\'))
/** 한 공고가 명확히 식별된 시험 공고인지(source_url만 본다). */
export const isTestJob = (job) => TEST_JOB_RE.test(String(job?.source_url ?? ''))
/** SQL: 별칭 a의 공고가 명확히 식별된 시험 공고인지. */
export const testJobSql = (a = '') => `coalesce(${a ? a + '.' : ''}source_url, '') ~ '${TEST_JOB_SOURCE}'`

/** SQL 조건(별칭 a의 created_at). 값은 위에서 형식을 검사한 고정 문자열이다. 명확히 식별된 시험 공고는 뺀다(testJobs: true면 포함 — 상세요강 다시 만들기처럼 시험 자체가 확인하는 단계만). */
const withoutTests = (cond, a, testJobs) => testJobs ? cond : `${cond} and not (${testJobSql(a)})`
export const afterCutoff = (a = '', { testJobs = false } = {}) => withoutTests(`${a ? a + '.' : ''}created_at >= '${AUTO_CUTOFF}'::timestamptz`, a, testJobs)

// 기존 공고 한 번 다시 정리(Lee 2026-11-08 AI 판정, 2026-11-12 "예전 거는 지금 전체 확인해서 다시 수정"): 워크플로 수동 실행 입력 all_jobs가
// AUTO_ALL_JOBS=1을 주면 기준 시각 이전 공고도 다룬다. 단 기준 틀 공고(KDA, jobQuyenLoi.BASELINE_FRAME_JOB_IDS)는 절대 건드리지 않는다.
// 이 한 함수가 OCR 뒤 단계(상세 채우기·AI 칸·업종·검사표)의 대상 조건이다.
// 기준 틀 목록은 화면 코드(jobQuyenLoi.ts) 한 곳에서 읽는다 — all_jobs일 때만 불러온다(평소 실행은 TS 불러오기 도구 없이 돈다).
export const ALL_JOBS = process.env.AUTO_ALL_JOBS === '1'
const BASELINE_IDS = ALL_JOBS
  ? [...(await import('../../src/lib/jobQuyenLoi.ts')).BASELINE_FRAME_JOB_IDS].map((x) => Number(String(x).replace(/^sb-/, '')))
  : []
if (ALL_JOBS && (!BASELINE_IDS.length || !BASELINE_IDS.every(Number.isInteger))) throw new Error('기준 틀 공고 번호를 못 읽음 — 전체 정리를 멈춤')
export const autoScope = (a = '', { testJobs = false } = {}) => ALL_JOBS
  ? withoutTests(`${a ? a + '.' : ''}id <> all(array[${BASELINE_IDS.join(',')}]::bigint[])`, a, testJobs)
  : afterCutoff(a, { testJobs })
