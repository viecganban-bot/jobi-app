// 공개 중인 공고의 회사 이름·제목 목록을 읽기 전용으로 받는다(Lee 2026-12-04 — 별칭 충돌 확인의 입력, `brand-candidates.mjs --companies`).
// 이미 있는 읽기 경로를 그대로 쓴다: 사이트 번들에 공개된 주소·anon 키(src/lib/supabase.ts, supabase-keepalive.yml·map-summary-check.mjs와 같은 방식)로 화면과 같은 공개 조회만 한다. 비공개 키·쓰기 없음.
// 사용: node scripts/ops/brand-public-texts.mjs 출력.json
import { readFileSync, writeFileSync } from 'node:fs'

const file = readFileSync('src/lib/supabase.ts', 'utf8')
const url = process.env.SUPABASE_URL || file.match(/https:\/\/[a-z0-9]+\.supabase\.co/)?.[0]
const key = process.env.SUPABASE_ANON_KEY || file.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)?.[0]
if (!url || !key) { console.error('공개 주소·키를 읽지 못함'); process.exit(1) }

const out = new Set()
for (let from = 0; ; from += 1000) {
  const res = await fetch(`${url}/rest/v1/local_jobs?select=company,title&order=id`, { headers: { apikey: key, authorization: `Bearer ${key}`, range: `${from}-${from + 999}` } })
  if (!res.ok) { console.error(`공개 조회 실패 ${res.status}`); process.exit(1) }
  const rows = await res.json()
  for (const r of rows) { if (r.company) out.add(String(r.company)); if (r.title) out.add(String(r.title)) }
  if (rows.length < 1000) break
}
writeFileSync(process.argv[2] ?? 'brand-public-texts.json', JSON.stringify([...out]) + '\n')
console.log(`공개 공고 회사 이름·제목 ${out.size}건`)
