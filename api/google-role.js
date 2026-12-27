// 가입 화면에서 '기업'을 고르고 Google로 처음 들어온 계정을 기업 계정으로 정한다.
// Google 가입은 계정이 먼저 만들어지고(회원 종류 기본값 = 구직자) 돌아오기 때문에 이 한 번이 필요하다.
// 방금(10분 안) Google로 만든 본인 계정만 된다. 전부터 있던 구직자 계정은 바꾸지 않는다.
import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL = 'https://edhuesdnuxlbcfephutq.supabase.co'
const NEW_ACCOUNT_MS = 10 * 60 * 1000

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceKey) return res.status(500).json({ error: 'Server misconfigured' })
  const token = /^Bearer (.+)$/.exec(req.headers?.authorization ?? '')?.[1]
  if (!token) return res.status(401).json({ error: 'Login required' })

  const admin = createClient(SUPABASE_URL, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data, error } = await admin.auth.getUser(token)
  const user = data?.user
  if (error || !user) return res.status(401).json({ error: 'Login required' })
  if (user.app_metadata?.provider !== 'google' || !(Date.now() - Date.parse(user.created_at) < NEW_ACCOUNT_MS)) {
    return res.status(409).json({ error: 'Existing account' })
  }

  const { error: roleError } = await admin.from('account_roles')
    .update({ role: 'employer', updated_at: new Date().toISOString() }).eq('user_id', user.id)
  if (roleError) return res.status(500).json({ error: 'Role update failed' })
  const { error: metaError } = await admin.auth.admin.updateUserById(user.id, { user_metadata: { ...user.user_metadata, role: 'employer' } })
  if (metaError) return res.status(500).json({ error: 'Role update failed' })
  return res.status(200).json({ role: 'employer' })
}
