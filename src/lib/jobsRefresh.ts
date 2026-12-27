// 공고 목록 자동 다시 받기(#1503 6단계, 대표 2026-12-11 "앱 60초 재조회, 실시간 안 씀").
// 받는 곳이 저장하면서 공개한 공고가 3분 안에 앱에 보이도록, 앱이 열려 있는 동안 60초마다 조용히 다시 받는다.
import type { Job } from '../types/job'
import type { FetchJobsResult } from './fetchJobsData'

export const JOBS_REFRESH_MS = 60_000

export interface JobsRefreshState { jobs: Job[]; jobsError: boolean }

/** 조용한 다시 받기 결과를 적용한다: 성공이면 새 목록으로 바꾸고, 실패(네트워크·조회 오류)면 보이던 목록과 오류 표시를 그대로 둔다
 *  (실패한 재조회가 화면을 빈 목록·오류 화면으로 바꾸지 않는다). 처음 받기는 이 함수를 쓰지 않는다(기존 오류 표시 그대로). */
export function applySilentRefresh(prev: JobsRefreshState, result: FetchJobsResult): JobsRefreshState {
  if (result.jobsError) return prev
  return { jobs: result.jobs, jobsError: false }
}

export interface PollingOptions {
  intervalMs?: number
  isVisible: () => boolean
  onVisibleChange: (cb: () => void) => () => void
  now?: () => number
}

/** 화면이 보일 때만 intervalMs마다 refresh를 부르고, 숨겨졌다 다시 보이면 마지막 호출이 intervalMs보다 오래됐을 때 바로 한 번 부른다. 해제 함수를 돌려준다. */
export function startJobsPolling(refresh: () => void, opts: PollingOptions): () => void {
  const intervalMs = opts.intervalMs ?? JOBS_REFRESH_MS
  const now = opts.now ?? Date.now
  let last = now()
  const run = () => { last = now(); refresh() }
  const timer = setInterval(() => { if (opts.isVisible()) run() }, intervalMs)
  const off = opts.onVisibleChange(() => { if (opts.isVisible() && now() - last >= intervalMs) run() })
  return () => { clearInterval(timer); off() }
}
