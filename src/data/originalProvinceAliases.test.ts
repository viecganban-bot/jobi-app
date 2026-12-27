// 성 별칭의 단일 원천(policy/province-names.json)이 경계 자료(originalProvinceBoundaries)의 key 순서와 같고, 경계 자료에 적힌 성 이름을 하나도 빠뜨리지 않게 지킨다.
// 별칭 판정(administrativeArea·cardText)은 정책 파일만 읽으므로, 성 약칭("tp bn" 등)은 정책 파일에만 더한다 — 395KB 경계 자료는 좌표 자료라 고치지 않는다(대표 2026-12-17 47건 원문 26).
import { ORIGINAL_PROVINCES } from './originalProvinceBoundaries.ts'
import { ORIGINAL_PROVINCE_ALIASES } from './originalProvinceAliases.ts'
import { PROVINCE_ALIAS_ENTRIES } from '../lib/provinceNames.mjs'

const expected = ORIGINAL_PROVINCES.flatMap((a) => a.aliases)
const byKey = new Map(PROVINCE_ALIAS_ENTRIES.map((p) => [p.key, p.aliases]))
const missing = ORIGINAL_PROVINCES.flatMap((a) => a.aliases.filter((x) => !(byKey.get(a.key) ?? []).includes(x)).map((x) => `${a.key}:${x}`))
if (missing.length) {
  throw new Error('FAIL: policy/province-names.json에 경계 자료의 성 이름이 빠짐 — ' + missing.join(', '))
}
if (!expected.every((x) => ORIGINAL_PROVINCE_ALIASES.includes(x))) throw new Error('FAIL: 카드 글자 정리 낱말표에 경계 자료의 성 이름이 빠짐')
if (JSON.stringify(PROVINCE_ALIAS_ENTRIES.map((p) => p.key)) !== JSON.stringify(ORIGINAL_PROVINCES.map((a) => a.key))) {
  throw new Error('FAIL: policy/province-names.json의 key 순서가 originalProvinceBoundaries와 다름')
}
console.log('originalProvinceAliases: policy aliases cover boundaries aliases (' + expected.length + ' / ' + ORIGINAL_PROVINCE_ALIASES.length + ')')
