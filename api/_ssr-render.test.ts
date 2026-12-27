/** 공고 상세·검색 화면을 서버에서 그릴 때 브라우저 전용 저장소(sessionStorage 등)를 읽어 멈추지 않는지(2026-12-25 상세 전체 500). 실행: npm test */
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } })
try {
  const { render } = await server.ssrLoadModule('/src/entry-server.tsx')
  const job = {
    id: 'sb-1', title: 'Nhân viên bán hàng', company: 'Cửa hàng thử', district: 'Bắc Ninh', location: 'Bắc Ninh', salary: '7 triệu', salaryMin: 7000000, salaryMax: 7000000,
    description: 'Bán hàng', shifts: [], tags: [], category: 'ban-hang', categories: [], images: [], benefits: [], requirements: [], workingHours: '', postedAt: '2026-12-25', type: 'full-time',
  }
  const detail = render('/viec-lam/sb-1', [job], false)
  if (!detail.includes('Cửa hàng thử')) throw new Error('상세 화면이 서버에서 그려지지 않음')
  render('/viec-lam/tim-kiem', [job], false)
  render('/viec-lam/khu-vuc', [job], false)
  console.log('server-rendered job pages: passed')
} finally {
  await server.close()
}
