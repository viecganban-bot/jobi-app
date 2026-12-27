// 화면 코드 조각(React.lazy)을 못 받은 오류인지 가린다 — AppErrorBoundary가 '다시 시도 = 새로 열기'를 고를 때 쓴다.
const CHUNK_ERROR = /Loading chunk|Loading CSS chunk|Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unexpected token '<'/i

export function isChunkLoadError(error: unknown): boolean {
  const msg = error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? '')
  return CHUNK_ERROR.test(msg)
}

