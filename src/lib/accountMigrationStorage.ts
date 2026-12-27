import { kvLocal } from './kvStore'
export type LocalImportDecision = 'accepted' | 'declined'

const IMPORT_KEY_PREFIX = 'vgb_account_import:'
const CLAIMED_BY_KEY = 'vgb_local_profile_cv_claimed_by'

function importKey(userId: string): string {
  return `${IMPORT_KEY_PREFIX}${userId}`
}

export function loadLocalImportDecision(userId: string): LocalImportDecision | null {
  const value = kvLocal.get(importKey(userId))
  return value === 'accepted' || value === 'declined' ? value : null
}

export function shouldOfferLocalImport(
  userId: string,
  serverHasData: boolean,
  localHasData: boolean,
): boolean {
  const claimedBy = kvLocal.get(CLAIMED_BY_KEY)
  return !serverHasData
    && localHasData
    && (!claimedBy || claimedBy === userId)
    && loadLocalImportDecision(userId) === null
}

const GUEST_CV_KEY = 'vgb_guest_cv_edited'

/** 로그인하지 않고 이력서를 고쳤다는 표시 — 로그인하면 이 이력서를 계정으로 가져올지 묻는다. 답하면 지운다(이력서 자체는 기기에 남음). */
export function markGuestCvEdited(): void { kvLocal.set(GUEST_CV_KEY, '1') }
export function hasGuestCvEdited(): boolean { return kvLocal.get(GUEST_CV_KEY) === '1' }

export type LocalImportOffer = 'all' | 'cv' | 'choose'

/** 로그인한 구직자에게 무엇을 물을까. all = 계정이 비어 있어 프로필·이력서를 함께 / cv = 계정에 이력서만 없음 / choose = 계정에도 이력서가 있어 어느 것을 쓸지 고르기. 계정 것을 묻지 않고 덮어쓰는 경우는 없다. */
export function localImportOffer(userId: string, server: { profile: boolean; cv: boolean }, local: { profile: boolean; cv: boolean }): LocalImportOffer | null {
  if (local.cv && hasGuestCvEdited()) return server.cv ? 'choose' : server.profile ? 'cv' : 'all'
  return shouldOfferLocalImport(userId, server.profile || server.cv, local.profile || local.cv) ? 'all' : null
}

export function markLocalImportDecision(
  userId: string,
  decision: LocalImportDecision,
): void {
  kvLocal.set(importKey(userId), decision)
  kvLocal.remove(GUEST_CV_KEY)
  if (decision === 'accepted') kvLocal.set(CLAIMED_BY_KEY, userId)
}
