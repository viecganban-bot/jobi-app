import { cardThumbnailUrl, companyLogoUrl } from './companyLogo.ts'

function assert(value: boolean, label: string) { if (!value) throw new Error(label) }

const own = 'https://edhuesdnuxlbcfephutq.supabase.co/storage/v1/object/public/job-images/logo-123.png'
assert(companyLogoUrl(own) === own, 'logo uploaded to our own storage (direct posting / admin) is shown')

// Source job-site CDNs are never used as a company logo (incl. the site's own default logo).
assert(companyLogoUrl('https://cdn1.vieclam24h.vn/images/employer_avatar/vieclam24h_logo_customer_default.jpg') === undefined, 'vieclam24h default logo is blocked')
assert(companyLogoUrl('https://cdn1.vieclam24h.vn/company-logo-medium/032020/5e94.w-128.h-128.png?v=22051') === undefined, 'real company logo hosted on the source CDN is blocked too')
assert(companyLogoUrl('https://scontent.xx.fbcdn.net/v/t39/photo.jpg') === undefined, 'Facebook post images are not logos')
assert(companyLogoUrl('https://other-project.supabase.co/storage/v1/object/public/x.png') === undefined, 'another Supabase project is not ours')
assert(companyLogoUrl('https://edhuesdnuxlbcfephutq.supabase.co/rest/v1/local_jobs') === undefined, 'non-storage path on our host is not an image')
assert(companyLogoUrl('http://edhuesdnuxlbcfephutq.supabase.co/storage/v1/object/public/job-images/a.png') === undefined, 'plain http is rejected')
assert(companyLogoUrl(undefined) === undefined && companyLogoUrl('') === undefined && companyLogoUrl('not a url') === undefined, 'empty or invalid values fall back')

console.log('companyLogo.test.ts: source-site logo blocking assertions passed')

import { jobImagePublicUrl } from './companyLogo'
assert(jobImagePublicUrl('kda/kda-20261013.png') === 'https://edhuesdnuxlbcfephutq.supabase.co/storage/v1/object/public/job-images/kda/kda-20261013.png', 'storage path → public url')
assert(jobImagePublicUrl('https://raw.githubusercontent.com/x/y.png') === undefined, 'outside allowlist blocked')
assert(jobImagePublicUrl('../secret.png') === undefined, 'path traversal blocked')

// Lee 2026-11-07: 브랜드 → 공고 사진(우리 저장소) → 회사 웹사이트 아이콘 → 업종 공용 사진
import { jobRepresentativeImageUrl } from './companyLogo'
{
  const base = { company: 'Hojeong', title: 'Công nhân', imageUrl: undefined, images: undefined as string[] | undefined }
  const site = jobRepresentativeImageUrl({ ...base, companyDomain: 'hojeong.co.kr' }, [])
  assert(site === 'https://www.google.com/s2/favicons?sz=128&domain=hojeong.co.kr', 'website icon when no photo: ' + site)
  const photo = jobRepresentativeImageUrl({ ...base, companyDomain: 'hojeong.co.kr', images: ['facebook/a.jpg'] }, [])
  assert(photo.endsWith('/job-images/facebook/a.jpg'), 'stored photo before website icon')
  assert(!jobRepresentativeImageUrl({ ...base, companyDomain: 'bad domain' }, []).includes('favicons'), 'invalid domain ignored')
  console.log('companyLogo.test.ts: 사진 → 웹사이트 아이콘 → 공용 사진 순서 통과')
}

// 카드 썸네일 주소(전송량 정리): 우리 저장소 job-images의 그림만 변환 주소로 줄이고, 그 밖은 undefined(원본 그대로 쓰는 경로).
{
  const poster = 'https://edhuesdnuxlbcfephutq.supabase.co/storage/v1/object/public/job-images/kda/kda-20261013.png'
  assert(cardThumbnailUrl(poster) === 'https://edhuesdnuxlbcfephutq.supabase.co/storage/v1/render/image/public/job-images/kda/kda-20261013.png?width=192&quality=75', 'own job-images poster gets a small card copy')
  assert(cardThumbnailUrl(poster.replace('.png', '.jpg')) !== undefined, 'jpg too')
  assert(cardThumbnailUrl('https://edhuesdnuxlbcfephutq.supabase.co/storage/v1/object/public/job-images/x/logo.svg') === undefined, 'svg is not resized')
  assert(cardThumbnailUrl('https://edhuesdnuxlbcfephutq.supabase.co/storage/v1/object/public/cv-photos/a.png') === undefined, 'other buckets are not touched')
  assert(cardThumbnailUrl('https://scontent.xx.fbcdn.net/v/t39/photo.jpg') === undefined, 'outside images are not touched')
  assert(cardThumbnailUrl(undefined) === undefined, 'no image, no thumbnail')
  console.log('companyLogo.test.ts: 카드 썸네일 주소 통과')
}

// 주목할 기업(대표 2026-12-25): AI 그림보다 맞는 실제 사진 먼저, 한 칸 안에서 겹치지 않음, 없으면 원래 사진 그대로
import { realPhotosFirst } from './companyLogo'
{
  const img = (id: string, o: Record<string, unknown>) => ({ id, file: `/images/${id}.webp`, group: 'san_xuat_xay_dung', roles: [], env: 'nha_may', fits: 'any', scene: 'test', review: { by: 'test', at: '2026-12-25' }, kind: 'stock', ...o }) as never
  const all = [img('ai1', { kind: 'ai' }), img('r1', {}), img('r2', {}), img('dt', { env: 'nha_may_dien_tu' }), img('b7', { brand_id: 7 })]
  const job = (id: string, env = 'nha_may', o = {}) => ({ id, company: `Xưởng ${id}`, title: 'Công nhân', category: 'san_xuat_xay_dung', occupationCode: '82022', photoClass: { env, product: null, v: 1 }, representativeImageId: 'ai1', ...o }) as never
  const got = realPhotosFirst([job('1'), job('2'), job('3'), job('4', 'nha_may_dien_tu'), job('5', 'cafe')], [], all)
  assert(new Set(got.slice(0, 2)).size === 2 && got.slice(0, 2).every((f) => /r[12]/.test(f ?? '')), 'real photos first, no repeat: ' + got)
  assert(got[2] === '/images/ai1.webp', 'no real photo left → the original one: ' + got[2])
  assert(got[3] === '/images/dt.webp', 'environment still has to match: ' + got[3])
  assert(got[4] === undefined, 'other environment never borrows a factory photo: ' + got[4])
  assert(realPhotosFirst([job('6', 'nha_may', { representativeImageId: 'r2' })], [], all)[0] === '/images/r2.webp', 'a fitting real assignment is kept')
  console.log('companyLogo.test.ts: 주목할 기업 실제 사진 먼저 통과')
}
