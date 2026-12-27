import { checkNote, NOTE_MAX } from './applicantNotes.ts'
const eq = (a: unknown, b: unknown, note: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${note}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`) }
eq(checkNote('  Hẹn phỏng vấn lại  '), { ok: true, note: 'Hẹn phỏng vấn lại' }, '앞뒤 공백 정리')
eq(checkNote('   '), { ok: false, reason: 'empty' }, '공백만이면 빈 메모')
eq(checkNote(''), { ok: false, reason: 'empty' }, '빈 글')
eq(checkNote('가'.repeat(NOTE_MAX)).ok, true, '1000자는 허용')
eq(checkNote('가'.repeat(NOTE_MAX + 1)), { ok: false, reason: 'too_long' }, '1001자는 거절')
eq(checkNote(' ' + '가'.repeat(NOTE_MAX) + ' ').ok, true, '공백을 뺀 길이로 센다')
console.log('app applicantNotes: 메모 입력 확인 통과')
