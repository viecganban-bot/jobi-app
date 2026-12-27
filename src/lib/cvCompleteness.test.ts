import { saveCv, createEmptyCv } from './cvStorage.ts'
import { hasSavedCv } from './cvCompleteness.ts'
const eq = (a: unknown, b: unknown, note: string) => { if (a !== b) throw new Error(`${note}: ${a} !== ${b}`) }
eq(hasSavedCv('u1'), false, '아무것도 없으면 false')
saveCv({ ...createEmptyCv(), fullName: 'A', phone: '0912345678', email: 'a@b.c' }, 'u1')
eq(hasSavedCv('u1'), true, '로그인 계정 칸에 저장한 CV(웹·앱 CV 화면이 쓰는 칸)를 인식')
eq(hasSavedCv(), false, '기기 공용 칸은 따로')
eq(hasSavedCv('u2'), false, '다른 계정 칸은 따로')
console.log('cvCompleteness: scoped CV status passed')
