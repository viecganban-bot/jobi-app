// OCR 처리의 AI 호출 관문(Lee 2026-11-29): 모킹만 사용 — 실제 AI·DB 호출 없음.
import assert from 'node:assert/strict'
import { ocrGate, runCalibration } from '../scripts/ocr/ai-reader-calibration.mjs'

const quiet = { log() {}, error() {} }
const counter = (result: { failed: number; total: number }) => { const f: any = async () => { f.n++; return result }; f.n = 0; return f }

// 1) 대상 0건: 교정(AI) 0회
{ const cal = counter({ failed: 0, total: 2 }); assert.equal(await ocrGate([], { calibrate: cal, log: quiet }), 'none'); assert.equal(cal.n, 0) }
// 2) 대상 있음: 교정 1회 통과 후 go(실제 판독 진행)
{ const cal = counter({ failed: 0, total: 2 }); assert.equal(await ocrGate([{ id: 1 }, { id: 2 }], { calibrate: cal, log: quiet }), 'go'); assert.equal(cal.n, 1, '대상 수와 무관하게 교정은 1회') }
// 3) 신규 공고 유입: 목록은 실행 시작 때 확정 — 0건으로 확정된 실행은 뒤에 들어온 공고가 있어도 호출 0회, 다음 실행의 목록에는 포함돼 교정 1회
{ const cal = counter({ failed: 0, total: 2 }); const snapshot = []; const later = [{ id: 9 }]
  assert.equal(await ocrGate(snapshot, { calibrate: cal, log: quiet }), 'none'); assert.equal(cal.n, 0)
  assert.equal(await ocrGate([...snapshot, ...later], { calibrate: cal, log: quiet }), 'go'); assert.equal(cal.n, 1) }
// 4) 교정 실패: 판독하지 않는다(go 아님) — ocr-check는 아무것도 쓰지 않고 종료해 보류 공고는 그대로 비공개
{ const cal = counter({ failed: 1, total: 2 }); assert.equal(await ocrGate([{ id: 1 }], { calibrate: cal, log: quiet }), 'calibration_failed'); assert.equal(cal.n, 1) }
// 교정 함수 자체: 정답을 읽으면 통과, 못 읽으면 실패로 센다(기준 완화 없음)
{ const cases = [{ name: 't', files: ['a'], job: { employer_phone: '0900000000', salary: '1', contact_name: null } }]
  const ok = (job: any, text: string) => ({ status: text === 'good' && job.employer_phone === '0900000000' && job.salary === '1' && job.contact_name === null ? 'ok' : 'mismatch', mismatches: [] })
  assert.deepEqual(await runCalibration({ read: async () => 'good', compare: ok, cases, log: quiet }), { failed: 0, total: 1 })
  assert.deepEqual(await runCalibration({ read: async () => 'bad', compare: ok, cases, log: quiet }), { failed: 1, total: 1 }) }
// ocr-check는 관문 통과 전에는 AI 판독(readImageAI)을 부르지 않는다
import { readFileSync } from 'node:fs'
const src = readFileSync(new URL('../scripts/ocr/ocr-check.mjs', import.meta.url), 'utf8')
assert.ok(src.indexOf('await ocrGate(rows)') > 0 && src.indexOf('await ocrGate(rows)') < src.indexOf('await readImageAI('), '관문이 판독보다 앞')
console.log('ocr-gate: ok')
