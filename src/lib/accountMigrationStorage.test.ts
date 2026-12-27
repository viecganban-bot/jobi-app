/** 로그인하지 않고 쓴 이력서를 로그인 뒤 잃지 않게 묻는 판정. 실행: npm test */
import { hasGuestCvEdited, localImportOffer, markGuestCvEdited, markLocalImportDecision } from './accountMigrationStorage'
import { loadProfile } from './storage'
import { isBlankCv } from './cvAccountSync'
import { loadCv, saveCv } from './cvStorage'

const eq = (a: unknown, b: unknown, label: string) => { if (a !== b) throw new Error(`${label}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`) }
const none = { profile: false, cv: false }, cv = { profile: false, cv: true }

eq(loadProfile().phone, '', '로그인 전 프로필에 가짜 예시 전화를 채우지 않는다')
eq(isBlankCv(loadCv()), true, '처음 여는 이력서는 빈 이력서')
eq(localImportOffer('u1', none, none), null, '기기에 아무것도 없으면 묻지 않는다')
saveCv({ ...loadCv(), fullName: 'Lan' }); markGuestCvEdited()
eq(localImportOffer('u1', none, cv), 'all', '계정이 비었으면 저장할지 묻는다')
eq(localImportOffer('u1', { profile: true, cv: false }, cv), 'cv', '계정 프로필은 두고 이력서만')
eq(localImportOffer('u1', { profile: true, cv: true }, cv), 'choose', '계정에도 이력서가 있으면 고르게 한다')
markLocalImportDecision('u1', 'declined')
eq(hasGuestCvEdited(), false, '답하면 다시 묻지 않는다')
eq(localImportOffer('u1', cv, cv), null, '답한 뒤에는 계정 것 그대로')
eq(loadCv().fullName, 'Lan', '거절해도 기기의 이력서는 지우지 않는다')
markGuestCvEdited()
eq(localImportOffer('u1', cv, cv), 'choose', '나중에 로그아웃하고 새로 쓰면 다시 묻는다')
console.log('guest CV import offer: passed')
