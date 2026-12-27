// 2025-07-01 통합 성의 '합쳐 들어온 옛 성' 동·군 이름표 만들기(대표 2026-12-21 #1681 3단계).
// 원본 = 공식 대응표 src/data/vnOldWards.ts(gen-vn-admin.py 생성). 결과 = src/data/vnMergedWards.ts(손으로 고치지 않는다).
// 지금 성마다: 이름이 그 성과 같은 옛 성(남은 성)이 아닌, 합쳐 들어온 옛 성의 옛 동·옛 군/구와 그 동이 된 지금 동 이름 → 그 옛 성.
// 원래 성 판정(administrativeArea.originalProvincesFor)이 원문에 이 이름이 있을 때만 합쳐 들어온 옛 성 땅을 성 안으로 넓힌다.
import { writeFileSync } from 'node:fs'
import { VN_OLD_WARDS_BY_PROVINCE } from '../../src/data/vnOldWards.ts'
import { normalizePlaceText } from '../../src/lib/locationCandidateMatch.ts'
const strip = (s) => s.replace(/^(?:Tỉnh|Thành phố) /, '')
const out = {}
for (const [now, rows] of Object.entries(VN_OLD_WARDS_BY_PROVINCE)) {
  const keep = normalizePlaceText(strip(now))
  const names = {}
  const add = (name, old) => { const n = normalizePlaceText(name); if (!n) return; (names[n] ??= new Set()).add('province:' + normalizePlaceText(strip(old))) }
  for (const [ward, district, old, news] of rows) {
    if (normalizePlaceText(strip(old)) === keep) continue
    add(district, old); for (const w of news) add(w, old)
  }
  if (Object.keys(names).length) out['province:' + keep] = Object.fromEntries(Object.entries(names).sort().map(([k, v]) => [k, [...v].sort()]))
}
writeFileSync(new URL('../../src/data/vnMergedWards.ts', import.meta.url),
  `// 자동 생성: scripts/data/gen-merged-wards.mjs (원본 src/data/vnOldWards.ts). 손으로 고치지 않는다.\n` +
  `/** 지금 성(옛 성 경계 열쇠) → 합쳐 들어온 옛 성의 동·군 이름(접두어 포함, 정규화) → 그 옛 성 열쇠. */\n` +
  `export const VN_MERGED_WARDS: Record<string, Record<string, string[]>> = ${JSON.stringify(out)}\n`)
