import { withoutPhonesText } from './publicText.ts'
function assert(ok: boolean, name: string) { if (!ok) throw new Error(name) }

// 대표 2026-12-08 비노출: SSR 검색 요약·JSON-LD 설명 글(sb-7809 사례 모양)에도 번호가 남지 않음
const out = withoutPhonesText('Tuyển nhân viên phục vụ\n- Lương 8.000.000-10.000.000đ/tháng\nLiên hệ: 0907 197 320\nZalo +84 912 345 678 (chị Mai)')
assert(!/0907|197 320|912 345/.test(out), `번호 지움: ${out}`)
assert(out.includes('- Lương 8.000.000-10.000.000đ/tháng') && out.includes('Tuyển nhân viên phục vụ') && out.includes('(chị Mai)'), `나머지 글자는 그대로: ${out}`)
assert(!out.split('\n').includes('Liên hệ:'), `번호뿐인 줄은 뺌: ${out}`)
console.log('publicText: 화면 밖 공개 글 번호 지움 통과')
