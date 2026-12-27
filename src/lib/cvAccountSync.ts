import { deleteCvPhoto, loadAccountCv, loadCvPhoto, saveAccountCv, uploadCvPhoto } from './accountCvStorage'
import { hasStoredCv, saveCv, type CvData } from './cvStorage'

// 계정 CV의 읽기·저장 순서 — 웹 CvBuilder에 있던 것을 그대로 옮긴 공용 함수(동작 변경 없음). 웹 CV 화면과 앱 CV 화면이 같은 코드로 읽고 쓴다.

/** 계정에서 CV를 읽고(사진 포함) 이 기기에도 저장한다. 계정에 CV가 없으면 null. */
export async function loadHydratedAccountCv(userId: string): Promise<{ cv: CvData; photoPath: string | null } | null> {
  const remote = await loadAccountCv(userId)
  if (!remote) return null
  const photoDataUrl = remote.photoPath ? await loadCvPhoto(userId, remote.photoPath) : null
  const hydrated = { ...remote.cv, profilePhotoDataUrl: photoDataUrl }
  saveCv(hydrated, userId)
  return { cv: hydrated, photoPath: remote.photoPath }
}

/** 내용이 비어 있는 CV인가(새 기기의 기본값 그대로). 이름·전화·이메일·도시·소개·기술·사진·적힌 경력·학력·추천인이 하나도 없으면 true. */
export function isBlankCv(cv: Partial<CvData>): boolean {
  const t = (v: unknown) => typeof v === 'string' && v.trim() !== ''
  if ([cv.fullName, cv.phone, cv.email, cv.city, cv.dateOfBirth, cv.objective].some(t)) return false
  if (cv.profilePhotoDataUrl) return false
  if (Array.isArray(cv.skillTags) && cv.skillTags.length) return false
  if (Array.isArray(cv.experiences) && cv.experiences.some((e) => t(e?.role) || t(e?.company) || t(e?.period) || t(e?.description))) return false
  if (Array.isArray(cv.education) && cv.education.some((e) => t(e?.school) || t(e?.degree) || t(e?.graduationYear))) return false
  if (Array.isArray(cv.references) && cv.references.some((r) => t(r?.name) || t(r?.phone))) return false
  return true
}

export interface CvSyncDeps {
  loadRemote: (userId: string) => Promise<{ cv: CvData; photoPath: string | null } | null>
  loadPhoto: (userId: string, path: string) => Promise<string>
  hasLocal: (userId: string) => boolean
  saveLocal: (cv: CvData, userId: string) => void
}
const realDeps: CvSyncDeps = { loadRemote: loadAccountCv, loadPhoto: loadCvPhoto, hasLocal: (u) => hasStoredCv(u), saveLocal: saveCv }

export type CvLoginSync = 'hydrated' | 'no-server-cv' | 'error'

/** 로그인(새 기기 포함) 때 계정 CV를 이 기기 칸(`vgb_cv_draft:<id>`)에 채운다 — 기준은 서버(user_cvs).
 *  규칙: ① 서버에 내용 있는 CV가 있으면 서버가 이긴다(이 칸은 서버 저장·불러오기 때만 쓰므로 서버 사본일 뿐, 로컬 편집 원본이 아님).
 *  ② 서버에 CV가 없거나 비어 있으면 기기 칸은 건드리지 않는다. ③ 조회 실패(오프라인 등)면 아무것도 바꾸지 않는다.
 *  사진 내려받기만 실패하면 글자 내용은 채우고 사진은 비운다(계정의 사진 파일은 그대로). */
export async function syncAccountCvOnLogin(userId: string, deps: CvSyncDeps = realDeps): Promise<CvLoginSync> {
  let remote: Awaited<ReturnType<CvSyncDeps['loadRemote']>>
  try { remote = await deps.loadRemote(userId) } catch { return 'error' }
  if (!remote || isBlankCv(remote.cv)) return 'no-server-cv'
  let photo: string | null = null
  if (remote.photoPath) { try { photo = await deps.loadPhoto(userId, remote.photoPath) } catch { photo = null } }
  deps.saveLocal({ ...remote.cv, profilePhotoDataUrl: photo }, userId)
  return 'hydrated'
}

/** 저장 직전 보호: 비어 있는 CV로 계정에 이미 있는 CV를 덮어쓰지 않는다(새 기기에서 불러오기 실패 뒤 빈 폼을 저장하는 경우).
 *  비어 있는 CV일 때만 서버를 확인하고, 확인 못 하면(조회 실패) 저장하지 않는다. */
export async function assertNoBlankOverwrite(userId: string, data: CvData, loadRemote: CvSyncDeps['loadRemote'] = loadAccountCv): Promise<void> {
  if (!isBlankCv(data)) return
  const remote = await loadRemote(userId)
  if (remote && !isBlankCv(remote.cv)) throw new Error('Blank CV would overwrite the account CV')
}

/** 계정에 CV(사진 업로드 포함)를 저장하고 이 기기 사본도 갱신한다. 사진을 지웠으면 이전 사진 파일도 지운다. 새 사진 경로를 돌려준다. */
export async function saveAccountCvWithPhoto(userId: string, data: CvData, previousPhotoPath: string | null): Promise<string | null> {
  await assertNoBlankOverwrite(userId, data)
  const nextPhotoPath = data.profilePhotoDataUrl ? await uploadCvPhoto(userId, data.profilePhotoDataUrl) : null
  await saveAccountCv(userId, data, nextPhotoPath)
  if (!nextPhotoPath && previousPhotoPath) deleteCvPhoto(userId, previousPhotoPath).catch(() => undefined)
  saveCv(data, userId)
  return nextPhotoPath
}
