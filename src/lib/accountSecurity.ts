import { supabase } from './supabase'

/** 로그인한 계정에 비밀번호가 있는지. Zalo·Google로 만든 계정은 비밀번호가 없다. */
export type LoginMethod = 'password' | 'google' | 'zalo'

interface AuthUserLike {
  app_metadata?: { provider?: string; providers?: string[]; zalo_id?: string } | null
  identities?: { provider: string }[] | null
}

/** Zalo 계정은 서버(api/zalo-token.js)가 이메일 방식으로 만들어 provider가 'email'이다 — zalo_id로 먼저 가른다. */
export function loginMethodOf(user: AuthUserLike): LoginMethod {
  if (user.app_metadata?.zalo_id) return 'zalo'
  const providers = user.identities?.length ? user.identities.map((i) => i.provider) : user.app_metadata?.providers ?? [user.app_metadata?.provider ?? 'email']
  return providers.includes('email') ? 'password' : 'google'
}

export function passwordProblem(current: string, next: string, confirm: string): string | null {
  if (!current || !next || !confirm) return 'Vui lòng điền đầy đủ thông tin.'
  if (next.length < 6) return 'Mật khẩu tối thiểu 6 ký tự.'
  if (next !== confirm) return 'Mật khẩu xác nhận không khớp.'
  if (next === current) return 'Mật khẩu mới phải khác mật khẩu hiện tại.'
  return null
}

/** 지금 비밀번호가 맞을 때만 새 비밀번호로 바꾼다. 문제가 있으면 안내 문구를 돌려준다. */
export async function changePassword(email: string, current: string, next: string): Promise<string | null> {
  const { error: wrong } = await supabase.auth.signInWithPassword({ email, password: current })
  if (wrong) return wrong.code === 'invalid_credentials' ? 'Mật khẩu hiện tại không đúng.' : 'Không đổi được mật khẩu. Vui lòng thử lại sau.'
  const { error } = await supabase.auth.updateUser({ password: next })
  return error ? 'Không đổi được mật khẩu. Vui lòng thử lại sau.' : null
}

/** 로그인 화면의 Google 단추로 방금(10분 안) 처음 만들어진 계정인가 — 종류·약관 동의를 아직 안 받은 계정. 기한은 api/google-role.js와 같다. */
export function needsGoogleSignup(user: (AuthUserLike & { created_at?: string; user_metadata?: Record<string, unknown> }) | null | undefined, now = Date.now()): boolean {
  if (!user || user.app_metadata?.provider !== 'google' || user.user_metadata?.terms_agreed_at) return false
  return now - Date.parse(user.created_at ?? '') < 10 * 60 * 1000
}
