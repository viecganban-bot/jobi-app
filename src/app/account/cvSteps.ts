// CV 작성 3단계(V3 시안 d11): 1 개인 정보 · 2 학력·경력·기술 · 3 완료. 3단계는 저장이 끝난 완료 화면이라 입력 단계는 2개다.
export const CV_INPUT_STEPS = ['Thông tin cá nhân', 'Học vấn · Kinh nghiệm · Kỹ năng'] as const
export const CV_STEP_COUNT = 3

export type CvNext = { kind: 'step'; step: number } | { kind: 'save' }
/** '다음' 버튼: 마지막 입력 단계(2)에서는 기존 저장 함수를 부르고, 그 밖에는 다음 단계로 간다. */
export function cvNext(step: number): CvNext {
  return step >= CV_INPUT_STEPS.length ? { kind: 'save' } : { kind: 'step', step: step + 1 }
}
/** 상단 ← : 첫 단계에서는 화면을 나가고(null), 아니면 앞 단계로 간다. */
export function cvBack(step: number): number | null {
  return step <= 1 ? null : step - 1
}
