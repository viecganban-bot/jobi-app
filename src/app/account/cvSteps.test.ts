import { cvBack, cvNext, CV_INPUT_STEPS, CV_STEP_COUNT } from './cvSteps.ts'

const eq = (a: unknown, b: unknown, note: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${note}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`) }
eq(CV_STEP_COUNT, 3, '3단계(입력 2 + 완료 1)')
eq(CV_INPUT_STEPS.length, 2, '입력 단계 2개')
eq(cvNext(1), { kind: 'step', step: 2 }, '1단계 다음은 2단계')
eq(cvNext(2), { kind: 'save' }, '마지막 입력 단계 다음은 저장')
eq(cvBack(1), null, '첫 단계 뒤로는 화면 나가기')
eq(cvBack(2), 1, '2단계 뒤로는 1단계')
console.log('app cvSteps: 3단계 이동 규칙 통과')
