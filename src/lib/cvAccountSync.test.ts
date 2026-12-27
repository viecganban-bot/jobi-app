import { createEmptyCv, type CvData } from './cvStorage.ts'
import { assertNoBlankOverwrite, isBlankCv, syncAccountCvOnLogin, type CvSyncDeps } from './cvAccountSync.ts'

const eq = (a: unknown, b: unknown, note: string) => { if (a !== b) throw new Error(`${note}: ${a} !== ${b}`) }
const filled = (over: Partial<CvData> = {}): CvData => ({ ...createEmptyCv(), fullName: 'Nguyen A', phone: '0912345678', email: 'a@b.c', ...over })

eq(isBlankCv(createEmptyCv()), true, '새 기기 기본 CV는 비어 있음(기본 headline은 내용 아님)')
eq(isBlankCv(filled()), false, '이름·전화가 있으면 비어 있지 않음')
eq(isBlankCv({ ...createEmptyCv(), skillTags: ['Excel'] }), false, '기술만 있어도 비어 있지 않음')

function deps(remote: Awaited<ReturnType<CvSyncDeps['loadRemote']>> | 'throw', local: Record<string, CvData> = {}, photoFails = false) {
  const saved: Record<string, CvData> = { ...local }
  const d: CvSyncDeps = {
    loadRemote: async () => { if (remote === 'throw') throw new Error('offline'); return remote },
    loadPhoto: async () => { if (photoFails) throw new Error('x'); return 'data:image/png;base64,AAAA' },
    hasLocal: (u) => u in saved,
    saveLocal: (cv, u) => { saved[u] = cv },
  }
  return { d, saved }
}

// 빈 기기 + 서버 CV → 채움(사진 포함)
{
  const { d, saved } = deps({ cv: filled(), photoPath: 'u1/profile.png' })
  eq(await syncAccountCvOnLogin('u1', d), 'hydrated', '새 기기: 서버 CV를 채움')
  eq(saved.u1.fullName, 'Nguyen A', '이름 채움')
  eq(saved.u1.profilePhotoDataUrl, 'data:image/png;base64,AAAA', '사진 채움')
}
// 기기 칸에 값 + 서버 CV → 서버가 이김
{
  const { d, saved } = deps({ cv: filled({ fullName: 'Server' }), photoPath: null }, { u1: filled({ fullName: 'Old local' }) })
  eq(await syncAccountCvOnLogin('u1', d), 'hydrated', '서버 우선')
  eq(saved.u1.fullName, 'Server', '서버 내용으로 갱신')
}
// 서버 없음/비어 있음 → 기기 칸 그대로
{
  const local = filled({ fullName: 'Local' })
  for (const remote of [null, { cv: createEmptyCv(), photoPath: null }]) {
    const { d, saved } = deps(remote, { u1: local })
    eq(await syncAccountCvOnLogin('u1', d), 'no-server-cv', '서버에 내용 없음')
    eq(saved.u1, local, '기기 칸 변경 없음')
  }
}
// 조회 실패 → 변경 없음
{
  const local = filled({ fullName: 'Local' })
  const { d, saved } = deps('throw', { u1: local })
  eq(await syncAccountCvOnLogin('u1', d), 'error', '오프라인')
  eq(saved.u1, local, '실패해도 기기 칸 그대로')
  const empty = deps('throw')
  await syncAccountCvOnLogin('u1', empty.d)
  eq(Object.keys(empty.saved).length, 0, '실패해도 빈 값을 쓰지 않음')
}
// 사진만 실패 → 글자는 채움
{
  const { d, saved } = deps({ cv: filled(), photoPath: 'u1/profile.png' }, {}, true)
  eq(await syncAccountCvOnLogin('u1', d), 'hydrated', '사진 실패여도 글자 채움')
  eq(saved.u1.profilePhotoDataUrl, null, '사진은 비움')
}
// 빈 CV 저장 보호
{
  let threw = false
  try { await assertNoBlankOverwrite('u1', createEmptyCv(), async () => ({ cv: filled(), photoPath: null })) } catch { threw = true }
  eq(threw, true, '서버에 CV가 있으면 빈 CV 저장 거부')
  threw = false
  try { await assertNoBlankOverwrite('u1', createEmptyCv(), async () => { throw new Error('offline') }) } catch { threw = true }
  eq(threw, true, '서버 확인 못 하면 빈 CV 저장 거부')
  await assertNoBlankOverwrite('u1', createEmptyCv(), async () => null)
  let called = false
  await assertNoBlankOverwrite('u1', filled(), async () => { called = true; return null })
  eq(called, false, '내용 있는 CV는 서버를 다시 읽지 않음')
}
console.log('cvAccountSync: new-device hydrate / precedence / no-overwrite passed')
