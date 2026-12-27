// 원문 대조 기준 시험 — 합친 뒤에도 기준이 넓어지지 않았는지(대소문자·공백만 무시).
import { foldSource, inSource, plainLetters } from './sourceVerbatim.ts'
const ok = (c: boolean, name: string) => { if (!c) throw new Error(name) }
const src = 'Địa điểm: Số 5 đường Ngô Gia Tự,\nPhường Kinh Bắc\nLương: 8 - 12 triệu'
ok(inSource('ngô  gia tự', src), '대소문자·공백 무시')
ok(inSource('Ngô Gia Tự, Phường Kinh Bắc', src), '줄바꿈은 공백')
ok(!inSource('Ngo Gia Tu', src), '성조가 다르면 다른 글자')
ok(!inSource('Gia Tự Ngô', src), '낱말 순서가 다르면 다른 글자')
ok(!inSource('8-12 triệu', src), '기호·띄어쓰기 유무는 무시하지 않음')
ok(!inSource('', src) && !inSource('   ', src) && !inSource(null, src), '빈 답은 없음')
ok(foldSource(' Ã \n b ') === foldSource('Ã B'), 'NFC 정규화(같은 글자의 다른 표기)')
// 꾸밈 글자 → 보통 글자(대표 2026-12-17 ⑤, Facebook 원문 26 — 실제 글과 같은 모양의 글자)
const styled = 'Đ𝐢̣𝐚 đ𝐢𝐞̂̉𝐦 : 𝟏𝟐𝟗 𝐓𝐫𝐚̂̀𝐧 𝐇𝐮̛𝐧𝐠 Đ𝐚̣𝐨 - 𝐓𝐢𝐞̂̀𝐧 𝐀𝐧 - 𝐓𝐏 𝐁𝐍'
ok(plainLetters(styled) === 'Địa điểm : 129 Trần Hưng Đạo - Tiền An - TP BN', '수학 굵은 글꼴 + 성조 부호 → 보통 글자(붙여 씀)')
ok(inSource('129 Trần Hưng Đạo', plainLetters(styled)) && !inSource('129 Trần Hưng Đạo', styled), '바꾼 뒤에만 원문 대조 통과(대조 기준은 그대로)')
ok(plainLetters('ＨＩＥＵ　ＪＩＧＭＥＮ') === 'HIEU　JIGMEN', '전각 영문 → 보통 글자(그 밖의 글자는 그대로)')
const plain = 'Ngô Gia Tự 12 – 15 triệu ①'
ok(plainLetters(plain) === plain, '꾸밈 글자가 없으면 글자 하나도 바꾸지 않음')
const nfd = 'Tra\u0302\u0300n'
ok(plainLetters(nfd) === nfd, '꾸밈 글자가 없으면 분해된 성조도 그대로')
console.log('sourceVerbatim: 원문 대조 기준 시험 통과')
