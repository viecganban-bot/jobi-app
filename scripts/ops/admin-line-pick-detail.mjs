// 관리자 고르기 E2E의 '상세 반영' 단계(대표 2026-12-21): 상세를 다시 만드는 작업(job-ocr-check.yml)이 꺼져 있으면 이 단계만 건너뛰고, 켜져 있으면 예전 그대로 확인한다.
// '꺼짐'은 GitHub이 disabled_*로 답했을 때만이다 — 조회 실패·모르는 답이면 건너뛰지 않고 확인한다(검사가 조용히 빠지지 않게).
const WORKFLOW_API = 'https://api.github.com/repos/KHOAILANG0926/jobi-app/actions/workflows/'
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

/** 공개 저장소의 작업 상태를 읽는다(열쇠 없음, 읽기만). 읽지 못하면 'unknown'. */
export async function workflowState(file, { get = fetch, sleep = pause } = {}) {
  for (let i = 0; i < 3; i++) {
    if (i) await sleep(5000)
    try {
      const r = await get(WORKFLOW_API + file, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15000) })
      const state = r.ok ? (await r.json())?.state : null
      if (typeof state === 'string' && state) return state
    } catch { /* 다시 시도 */ }
  }
  return 'unknown'
}

export const detailHasLine = (desc, line) => desc.includes(line) && desc.indexOf('Yêu cầu') !== -1 && desc.indexOf('Yêu cầu') < desc.indexOf(line)

/** 상세 반영 확인. 돌려주는 값 = 'skipped' | 'pass', 반영되지 않으면 예외. */
export async function checkDetailRegenerated({ state, readDescription, line, sleep = pause, tries = 45 }) {
  if (/^disabled_/.test(state)) return 'skipped'
  for (let i = 0; i < tries; i++) {
    if (detailHasLine(String(await readDescription() || ''), line)) return 'pass'
    await sleep(4000)
  }
  throw Error(`공고 상세 원문 재생성 미반영 — job-ocr-check 상태 ${state}, dispatch 확인 필요`)
}
