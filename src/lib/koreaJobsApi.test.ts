// 한국 일자리 데이터 접근 계약 시험(#1171 블록 12): koreaJobsApi는 공개 뷰만 읽고, 고르는 칸이 화면 타입(KoreaJob·KoreaJobWorkLocation)과
// 정확히 같으며, 내부 칸·원본 채용사이트 주소를 내려받지 않고, 쓰기를 하지 않는다(CLAUDE.md 「한국 일자리 모듈 분리」·「원본 채용사이트 연결 금지」).
type Fs = { readFileSync(p: URL, enc: string): string }
const fsModule = 'node:fs'
const fs = (await import(/* @vite-ignore */ fsModule)) as Fs
function assert(c: unknown, m: string): asserts c { if (!c) throw new Error('FAIL: ' + m) }

const api = fs.readFileSync(new URL('./koreaJobsApi.ts', import.meta.url), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n') // 주석 줄 제외
const types = fs.readFileSync(new URL('../types/koreaJob.ts', import.meta.url), 'utf8')

const fieldsOf = (name: string) => {
  const m = new RegExp(`const ${name} =([\\s\\S]*?)\\n\\n`).exec(api)
  assert(m, `${name} 목록을 찾지 못함`)
  return [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]).join('').split(',').map((s) => s.trim()).filter(Boolean)
}
const keysOf = (iface: string) => {
  const m = new RegExp(`export interface ${iface} \\{([\\s\\S]*?)\\n\\}`).exec(types)
  assert(m, `${iface} 타입을 찾지 못함`)
  return [...m[1].matchAll(/^\s+([a-z_]+)\??:/gm)].map((x) => x[1])
}
const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join()

const jobFields = fieldsOf('KOREA_JOB_PUBLIC_FIELDS'), locFields = fieldsOf('KOREA_WORK_LOCATION_PUBLIC_FIELDS')
assert(same(jobFields, keysOf('KoreaJob')), `공고 칸 = KoreaJob 타입: 목록 ${jobFields.join(',')}`)
assert(same(locFields, keysOf('KoreaJobWorkLocation')), `근무지 칸 = KoreaJobWorkLocation 타입: 목록 ${locFields.join(',')}`)
assert(new Set(jobFields).size === jobFields.length && new Set(locFields).size === locFields.length, '중복 칸 없음')

// 내부 칸은 내려받지 않는다(원본 채용사이트 주소 칸은 기존 저장소 정책 검사 scripts/check-repository-policy.mjs가 src 전체에서 막는다)
const INTERNAL = ['collected_at', 'verified_at', 'source_type', 'status', 'show_source_link']
for (const f of INTERNAL) assert(![...jobFields, ...locFields].includes(f), `내부 칸 ${f}을 고르지 않음`)
assert(!/select\(\s*['"]\*['"]/.test(api), "select('*') 금지")

// 공개 뷰만 읽고 쓰기는 없다
const tables = [...api.matchAll(/\.from\(\s*'([^']+)'\s*\)/g)].map((m) => m[1])
assert(tables.length >= 3 && tables.every((t) => /^korea_[a-z_]+_public$/.test(t)), '공개 뷰(korea_*_public)만 읽음: ' + tables.join(','))
assert(!/\.(?:insert|update|upsert|delete|rpc)\(/.test(api), '한국 데이터 접근 모듈은 읽기 전용')
// 실패하면 빈 목록·null(화면이 멈추지 않게)
assert((api.match(/return \[\]/g) ?? []).length === 2 && /return null/.test(api), '오류 때 빈 목록·null로 돌려줌')
console.log('koreaJobsApi: 공개 뷰만·타입과 같은 칸·내부 칸 없음·읽기 전용 통과')
