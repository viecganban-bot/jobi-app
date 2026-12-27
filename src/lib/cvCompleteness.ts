import type { CvData } from './cvStorage'
import { kvLocal } from './kvStore'

const CV_KEY = 'vgb_cv_draft'

/** True if the user has saved a CV in localStorage with minimum fields filled.
 * scope = 로그인한 계정 id — 로그인 뒤 저장·계정에서 불러온 CV는 cvStorage와 같은 `vgb_cv_draft:<id>` 칸에 있다(없으면 기기 공용 칸). */
export function hasSavedCv(scope?: string): boolean {
  try {
    const raw = kvLocal.get(scope ? `${CV_KEY}:${scope}` : CV_KEY)
    if (!raw) return false
    const cv = JSON.parse(raw) as Partial<CvData>
    return Boolean(
      typeof cv.fullName === 'string' &&
        cv.fullName.trim() &&
        typeof cv.phone === 'string' &&
        cv.phone.trim() &&
        typeof cv.email === 'string' &&
        cv.email.trim(),
    )
  } catch {
    return false
  }
}
