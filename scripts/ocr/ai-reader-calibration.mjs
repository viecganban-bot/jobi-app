// 독립 판독자 교정(결정 0004): 정답을 아는 실제 포스터로 판독자 자체를 검증한다. 교정 워크플로(ai-reader-calibration.yml)와 OCR 처리(ocr-check.mjs)가 같은 함수를 쓴다.
// 판독자가 놓친 포스터가 생기면 CASES에 추가한다. 필요: ANTHROPIC_API_KEY. 네트워크·운영 DB 쓰기 없음.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { compareWithOcr } from './ocr-compare.mjs'
import { readImageAI } from './ai-reader.mjs'

const fx = (n) => fileURLToPath(new URL(`../../test-fixtures/ocr/${n}`, import.meta.url))
export const CASES = [
  // #4824 CTY KDA (기준 공고). 담당자 이름(NGOC ANH DUONG)은 원본 글에만 있고 포스터에는 없다 → 포스터 판독 정답에서 제외
  { name: '#4824 KDA', files: ['4824-kda.png'], job: { employer_phone: '0877880756', contact_zalo: null, salary: '310k/11h ca ngày, 360k/11h ca đêm', contact_name: null, company: 'CTY KDA', age_min: 14, age_max: 50 } },
  // #4828 포스터만: 칸 배치 + 파란 띠 흰 글씨 전화번호 (Tesseract 실패 사례)
  { name: '#4828 poster-only', files: ['4828-mao-yen.png'], job: { employer_phone: '0342017663', contact_zalo: null, salary: '5.500.000đ/tháng', contact_name: null, company: '', age_min: null, age_max: null } },
]

/** 교정 실행. read·compare는 시험에서 바꿔 끼운다. 반환 failed가 0이어야 판독자를 쓸 수 있다. */
export async function runCalibration({ read = (f) => readImageAI(fx(f)), compare = compareWithOcr, cases = CASES, log = console } = {}) {
  let failed = 0
  for (const c of cases) {
    try {
      const text = (await Promise.all(c.files.map((f) => read(f)))).join('\n')
      const res = compare(c.job, text)
      assert.equal(res.status, 'ok', `${c.name}: 정답 값을 못 읽음 ${JSON.stringify(res.mismatches)}`)
      // 없는 값을 만들어내지 않는지: 포스터에 없는 전화·급여는 반드시 불일치
      assert.equal(compare({ ...c.job, employer_phone: '0912345678' }, text).status, 'mismatch', `${c.name}: 없는 전화가 통과`)
      assert.equal(compare({ ...c.job, salary: '9.900.000đ/tháng' }, text).status, 'mismatch', `${c.name}: 없는 급여가 통과`)
      // 포스터에 없는 이름을 지어내지 않는지
      assert.equal(compare({ ...c.job, contact_name: 'NGOC ANH DUONG' }, text).status, 'mismatch', `${c.name}: 포스터에 없는 이름이 통과`)
      log.log(`PASS ${c.name}`)
    } catch (e) {
      failed++
      log.log(`::error::${String(e.message).replace(/\r?\n/g, ' ').slice(0, 900)}`)
    }
  }
  return { failed, total: cases.length }
}

/**
 * OCR 처리 한 번의 AI 호출 관문(Lee 2026-11-29: 불필요한 AI 호출 제거). rows는 이번 실행이 시작할 때 확정한 대상 목록이다.
 *  - 대상 0건 → 'none': AI 호출 0회(교정도 하지 않는다).
 *  - 대상 있음 → 실제 판독 직전에 교정을 1회 하고, 통과하면 'go', 실패하면 'calibration_failed'(판독하지 않음 — 쓰기가 없으니 보류 공고는 그대로 비공개 유지).
 * 목록 확정 뒤에 들어온 신규 공고는 다음 실행의 대상이다.
 */
export async function ocrGate(rows, { calibrate = () => runCalibration(), log = console } = {}) {
  if (!rows.length) { log.log('OCR 대상 0건 — AI 호출 0회'); return 'none' }
  const { failed, total } = await calibrate()
  if (failed) { log.error(`판독자 교정 실패 ${failed}/${total} — 이번 실행은 판독하지 않음(보류 공고는 그대로 비공개 유지)`); return 'calibration_failed' }
  return 'go'
}
