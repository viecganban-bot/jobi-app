import names from '../../policy/province-names.json' with { type: 'json' }

// 성(省) 이름·별칭의 단일 원천 policy/province-names.json을 읽는 화면 쪽 통로(#1380 C, #1388). Python은 crawler/province_names.py.
/** 원래 63개 성의 경계 검사용 별칭(소문자·무성조). key는 경계 자료(originalProvinceBoundaries)의 key와 같다. */
export const PROVINCE_ALIAS_ENTRIES = names.provinces
/** key → 별칭 목록. */
export const PROVINCE_ALIASES_BY_KEY = new Map(names.provinces.map((p) => [p.key, p.aliases]))
/** 별칭을 목록 순서대로 이은 것(카드 글자 정리의 '지역 낱말' 판정용). */
export const ORIGINAL_PROVINCE_ALIASES = names.provinces.flatMap((p) => p.aliases)
