// PC 메인 배너의 한국 일자리(대표 2026-12-24) — 모양이 맞는 공고만 쓰고, 못 받으면 빈 목록(버튼만 보임)
import { fetchHeroJobs, readHeroJobs } from './koreaHeroJobs.ts'
function eq(got: unknown, want: unknown, name: string) { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${name}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`) }
const t = { vi: 'a', ko: '가', en: 'b' }
const ok = { id: '7dab4981-c220-472e-813c-c32855b464b1', pay: { unit: 'hour', min: 12000 }, role: t, place: t }
eq(readHeroJobs({ jobs: [ok] }), [ok], '맞는 공고')
eq(readHeroJobs({ jobs: [null, { ...ok, id: '../x' }, { ...ok, pay: { unit: 'year', min: 1 } }, { ...ok, pay: { unit: 'hour' } }, { ...ok, place: { vi: 'a' } }, { ...ok, role: { ...t, ko: ' ' } }] }), [], '모양이 틀린 공고는 뺌')
eq(readHeroJobs({ error: 'x' }), [], '목록 없음')
eq(readHeroJobs(null), [], '빈 답')
const real = globalThis.fetch
globalThis.fetch = (async () => new Response(JSON.stringify({ jobs: [ok] }))) as typeof fetch
eq(await fetchHeroJobs(), [ok], '받아 옴')
globalThis.fetch = (async () => new Response('{}', { status: 502 })) as typeof fetch
eq(await fetchHeroJobs(), [], '서버 오류')
globalThis.fetch = (async () => { throw new Error('offline') }) as typeof fetch
eq(await fetchHeroJobs(), [], '연결 실패')
globalThis.fetch = real
console.log('koreaHeroJobs ok')
