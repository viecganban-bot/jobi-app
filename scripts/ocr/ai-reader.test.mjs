// 독립 판독자 교정 시험(결정 0004): 정답을 아는 실제 포스터로 판독자 자체를 검증한다(실제 AI 호출, ANTHROPIC_API_KEY 필요).
// 교정 로직·정답은 ai-reader-calibration.mjs 한 곳. 처리 파이프라인(job-ocr-check.yml, SUPABASE_DB_URL 있음)에서는 교정을 OCR 실제 판독 직전에
// ocr-check.mjs가 대상이 있을 때만 하므로 여기서는 AI를 부르지 않고 넘어간다(Lee 2026-11-29). 교정 워크플로(DB 없음)는 항상 실행한다.
import { runCalibration, CASES } from './ai-reader-calibration.mjs'

if (process.env.SUPABASE_DB_URL) { console.log('처리 파이프라인 — 교정은 OCR 대상이 있을 때 판독 직전에 실행(AI 호출 0회)'); process.exit(0) }
const { failed, total } = await runCalibration()
if (failed) { console.error(`AI 판독자 교정 시험 실패 ${failed}/${total}`); process.exit(1) }
console.log(`ai-reader: ${CASES.length} real poster case(s) passed`)
