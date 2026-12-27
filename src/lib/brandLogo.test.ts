// 브랜드 로고 수평 전개(Lee 2026-11-01) — 공고 회사 이름이 브랜드와 맞을 때만, 공식 사이트 domain이 있을 때만
import { brandLogoFor } from './brandLogo.ts'
function eq(got: unknown, want: unknown, name: string) { if (got !== want) throw new Error(`${name}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`) }
const brands = [
  { id: 1, name: 'Highlands Coffee', matchKeys: ['Highlands Coffee'], category: 'cafe', linkTo: 'Highlands Coffee', domain: 'highlandscoffee.com.vn', initial: 'H', color: '#b22830', featured: true },
  { id: 2, name: 'Tamba Coffee', matchKeys: ['Tamba Coffee'], category: 'cafe', linkTo: 'Tamba Coffee', initial: 'T', color: '#8b4513', featured: true },
] as never
eq(brandLogoFor({ company: 'Highlands Coffee Mường Thanh Bắc Ninh', title: 'x' }, brands), 'https://www.google.com/s2/favicons?sz=128&domain=highlandscoffee.com.vn', '#5157 brand logo')
eq(brandLogoFor({ company: 'Tamba Coffee Bắc Ninh', title: 'x' }, brands), undefined, 'brand without official domain → no logo')
eq(brandLogoFor({ company: 'ADTEK', title: 'Việc làm' }, brands), undefined, 'not a brand')

// 대표 2026-12-09: 공식 로고(domain)가 등록된 브랜드는 정확히 맞는 공고(기존·신규 모두)에 자동 적용, 로고가 없으면 기존 순서로 넘어간다.
import { brandFor } from './brandLogo.ts'
import { jobRepresentativeImageUrl } from './companyLogo.ts'
import { assembleBrands } from './brandRows.ts'
const reg = { id: 3, name: 'New Brand', matchKeys: ['New Brand'], category: 'cafe', linkTo: 'New Brand', domain: 'newbrand.vn', logoUrl: '/brand-logos/new-brand.png', initial: 'N', color: '#000', featured: false } as never
const noLogo = { ...(reg as object), domain: undefined, logoUrl: undefined } as never
const job = { company: 'New Brand Bắc Ninh', title: 'x', category: 'am_thuc_do_uong' as const }
eq(brandLogoFor(job, [reg]), '/brand-logos/new-brand.png', 'registered logo → auto-applied to the job')
eq(brandFor(job, [reg])?.name, 'New Brand', 'registered logo → brandFor matches')
eq(brandLogoFor(job, [noLogo]), undefined, 'no official logo → no brand logo (fallback image order)')
eq(jobRepresentativeImageUrl(job, [noLogo]), jobRepresentativeImageUrl(job, []), 'no logo → same image as before the brand existed')
eq(brandLogoFor({ company: 'Other Co', title: 'x' }, [reg]), undefined, 'unmatched company → no logo')
// 예전 응답(apply_logo_to_jobs 칸 값이 와도)은 더 읽지 않는다 — 켜짐·꺼짐 값과 상관없이 같은 결과.
const [row] = assembleBrands([{ id: 10, name: 'Fl', category: 'cafe', domain: 'fl.vn', apply_logo_to_jobs: false, initial: 'F', color: '#111', featured: false }], [{ brand_id: 10, alias: 'Fl Cafe', is_primary: true }])
eq(brandLogoFor({ company: 'Fl Cafe Hà Nội', title: 'x' }, [row]), 'https://www.google.com/s2/favicons?sz=128&domain=fl.vn', 'column value ignored → logo applied')
// Lee 2026-12-06: 맞는 브랜드가 여럿이면 다른 브랜드 로고를 붙이지 않는다 — 회사 이름의 가장 긴 별칭이 하나로 갈릴 때만 그 브랜드, 아니면 로고 없음.
const mk = (id: number, name: string, keys: string[]) => ({ id, name, matchKeys: keys, category: 'retail', linkTo: name, domain: `b${id}.vn`, logoUrl: `/brand-logos/b${id}.png`, initial: 'X', color: '#111', featured: false }) as never
const lotte = [mk(1, 'Lotte Mart', ['Lotte Mart']), mk(2, 'Lotteria', ['Lotteria']), mk(3, 'Lotte Cinema', ['Lotte Cinema'])]
eq(brandLogoFor({ company: 'Lotteria Bắc Ninh', title: 'Nhân viên Lotte Mart' }, lotte), '/brand-logos/b2.png', 'company key wins over title key')
eq(brandLogoFor({ company: 'Công ty ABC', title: 'Lotteria hoặc Lotte Mart' }, lotte), undefined, 'two brands only in title → no logo')
eq(brandLogoFor({ company: 'Lotte Mart Lotte Mart', title: 'x' }, [...lotte, mk(4, 'Lotte Mart 2', ['Lotte Mart'])]), undefined, 'two brands with the same company key → no logo')
eq(brandLogoFor({ company: 'Lotte Mart Bắc Ninh', title: 'x' }, [mk(5, 'Lotte', ['Lotte']), ...lotte]), '/brand-logos/b1.png', 'longest company key wins over a shorter shared prefix')
eq(brandFor({ company: 'Lotte Cinema Hà Nội', title: 'x' }, lotte)?.name, 'Lotte Cinema', 'single match → brand')
// 2026-12-25: 같은 글자를 다시 계산하지 않아도 결과는 같다 — 많은 글자를 지나(저장 비움) 같은 공고를 다시 물어도 같은 브랜드
for (let i = 0; i < 6000; i++) brandLogoFor({ company: `Công ty ${i}`, title: 'x' }, lotte)
eq(brandFor({ company: 'Lotte Cinema Hà Nội', title: 'x' }, lotte)?.name, 'Lotte Cinema', 'same result after the text cache is emptied')
console.log('brandLogo: passed')
