import { recPages } from './recPages.ts'
const eq = (a: unknown, b: unknown, note: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${note}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`) }
const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i + 1) }))
eq(recPages(mk(0)), [], '공고가 없으면 페이지 없음')
eq(recPages(mk(4)).map((p) => p.length), [4], '6장 미만이면 한 페이지, 빈 칸을 채우지 않음')
eq(recPages(mk(13)).map((p) => p.length), [6, 6, 1], '6장씩 나눔')
eq(recPages(mk(40)).map((p) => p.length), [6, 6, 6], '최대 3페이지(18장)')
eq(recPages([{ id: 'a' }, { id: 'a' }, { id: 'b' }]).flat().map((j) => j.id), ['a', 'b'], '같은 공고는 한 번만')
console.log('recPages: pages of six, max three, no duplicates passed')
