// 브랜드 공식 사이트 로고 받기(Lee 2026-12-04, brand-logo.yml mode=verify의 두 번째 단계) — `brand-logo.yml prepare`와 같은 맞춤(흰 배경·여백 자르기·216px 안에 256px 정사각형)을 후보 전체에 적용한다.
// 입력: brand-verify.mjs 결과(logos 후보 주소). 후보를 차례로 받아 첫 번째로 쓸 만한(거의 흰 그림이 아닌) 것을 public/brand-logos/<slug>.png로 저장하고 출처 주소·원본 지문·대표 색을 logos.json에 기록한다.
// 받기 실패·흰 그림이면 그 브랜드는 로고 없음(채용관 표시는 사이트 아이콘으로 대신 — brandImageUrl). 어느 한 사이트 실패가 전체를 멈추지 않는다. 작업자가 그림을 눈으로 확인한 뒤 등록에 쓴다.
// 사용: node scripts/ops/brand-logo-fetch.mjs verify.json 출력폴더 logos.json
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const [verifyFile, outDir, logosFile] = process.argv.slice(2)
const rows = JSON.parse(readFileSync(verifyFile, 'utf8'))
mkdirSync(outDir, { recursive: true })
const results = {}

function convert(args) { return spawnSync('convert', args, { encoding: 'utf8', maxBuffer: 1 << 26 }) }

/** 가장 많이 쓰인 '색이 있는' 픽셀을 대표 색으로(없으면 가장 어두운 쪽). */
function dominantColor(png) {
  const r = convert([png, '-resize', '64x64', '-colors', '16', '-format', '%c', 'histogram:info:-'])
  const px = [...(r.stdout ?? '').matchAll(/(\d+):\s*\([^)]*\)\s*#([0-9A-Fa-f]{6})/g)].map((m) => ({ n: +m[1], c: [0, 2, 4].map((i) => parseInt(m[2].slice(i, i + 2), 16)) }))
  const sat = (c) => Math.max(...c) - Math.min(...c)
  const colored = px.filter((p) => sat(p.c) > 40 && Math.max(...p.c) < 250).sort((a, b) => b.n - a.n)
  const pick = colored[0] ?? px.filter((p) => Math.max(...p.c) < 200).sort((a, b) => b.n - a.n)[0]
  if (!pick) return null
  return '#' + pick.c.map((v) => v.toString(16).padStart(2, '0')).join('')
}

for (const row of rows) {
  if (!row.nameMatch) continue
  for (const url of row.logos ?? []) {
    try {
      const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (compatible; JobiBrandCheck/1.0)' }, signal: AbortSignal.timeout(20000) })
      if (!res.ok) continue
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length < 200 || buf.length > 8_000_000) continue
      const src = `${outDir}/_src-${row.slug}.bin`
      writeFileSync(src, buf)
      const out = `${outDir}/${row.slug}.png`
      const c = convert(['-density', '300', `${src}[0]`, '-background', 'white', '-alpha', 'remove', '-alpha', 'off', '-fuzz', '6%', '-trim', '+repage', '-resize', '216x216', '-gravity', 'center', '-background', 'white', '-extent', '256x256', '-strip', out])
      if (c.status !== 0) continue
      const dark = convert([out, '-colorspace', 'gray', '-threshold', '90%', '-format', '%[fx:1-mean]', 'info:'])
      if (!(parseFloat(dark.stdout) >= 0.03)) continue // 거의 흰 그림(흰 글자 로고 등)은 쓰지 않는다
      results[row.slug] = { sourceUrl: url, sha256: createHash('sha256').update(buf).digest('hex'), color: dominantColor(out) }
      break
    } catch { /* 이 후보는 건너뛰고 다음 후보 */ }
  }
  console.log(`- ${row.slug}: ${results[row.slug] ? `로고 저장 ← ${results[row.slug].sourceUrl} 색 ${results[row.slug].color}` : '로고 없음'}`)
}
spawnSync('sh', ['-c', `rm -f ${outDir}/_src-*.bin`])
writeFileSync(logosFile, JSON.stringify(results, null, 1) + '\n')
