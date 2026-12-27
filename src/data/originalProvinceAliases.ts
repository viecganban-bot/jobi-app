// 옛 성(省) 이름 낱말 표 — 카드 글자 정리(cardText)가 '지역 낱말'을 가리는 데 쓴다.
// 경계 좌표(originalProvinceBoundaries.ts, 약 395KB)는 이 낱말 때문에 모든 화면 첫 로드에 따라오던 것을 떼어 낸 것이다(Vercel 전송량 정리).
// 값은 policy/province-names.json 한 곳(크롤러 crawler/province_names.py와 공유, #1380 C·#1388)에서 읽는다 — 이 파일은 같은 이름의 통로일 뿐 따로 값을 들고 있지 않다.
// 경계 자료의 성 이름을 모두 담는지(약칭은 정책 파일에만 더함)는 src/data/originalProvinceAliases.test.ts가 지킨다.
export { ORIGINAL_PROVINCE_ALIASES } from '../lib/provinceNames.mjs'
