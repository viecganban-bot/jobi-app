import { normalizeSearchTerm } from './searchTermNormalize.ts'

function assert(c: unknown, m: string): asserts c {
  if (!c) throw new Error('FAIL: ' + m)
}

// 정규화: 소문자·공백 정리·성조 유지·길이 제한
assert(normalizeSearchTerm('  Nhân   VIÊN  Kho ') === 'nhân viên kho', '소문자·공백 정리·성조 유지')
assert(normalizeSearchTerm('Nhân viên kho'.normalize('NFD')) === 'nhân viên kho'.normalize('NFC'), 'NFC로 맞춤')
assert(normalizeSearchTerm('a') === null, '1자는 제외')
assert(normalizeSearchTerm('a'.repeat(41)) === null, '41자는 제외')
assert(normalizeSearchTerm('a'.repeat(40)) === 'a'.repeat(40), '40자는 허용')
// 제외 규칙
assert(normalizeSearchTerm('0912 345 678') === null, '전화번호 형태 제외')
assert(normalizeSearchTerm('abc@gmail.com') === null, '이메일 형태 제외')
assert(normalizeSearchTerm('example.com') === null, '주소 형태 제외')
assert(normalizeSearchTerm('<script>') === null, '기호 제외')
assert(normalizeSearchTerm('ca 3') === 'ca 3', '짧은 숫자는 허용')
console.log('popularSearch.test.ts passed')
