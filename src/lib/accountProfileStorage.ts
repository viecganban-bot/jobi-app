import type { SeekerProfile } from './storage'
import { supabase } from './supabase'
import { saveOwnRow } from './ownRowSave'
import { mapRegionLabel } from './mapOrigin'

interface ProfileRow {
  full_name: string | null
  phone: string | null
  email: string | null
  city: string | null
  bio: string | null
}

function rowToProfile(row: ProfileRow): SeekerProfile {
  return {
    fullName: row.full_name ?? '',
    phone: row.phone ?? '',
    email: row.email ?? '',
    city: row.city ?? '',
    bio: row.bio ?? '',
  }
}

export async function loadAccountProfile(userId: string): Promise<SeekerProfile | null> {
  const { data, error } = await supabase
    .from('user_profiles')
    .select('full_name,phone,email,city,bio')
    .eq('user_id', userId)
    .maybeSingle<ProfileRow>()

  if (error) throw new Error(error.message)
  // 지도 지역만 저장된 줄(프로필은 아직 안 쓴 계정)은 '프로필 없음'이다 — 빈 값이 이 기기의 프로필을 덮지 않게.
  const profile = data ? rowToProfile(data) : null
  return profile && Object.values(profile).some(Boolean) ? profile : null
}

/** 메인 지도에서 직접 고른 지역 이름(좌표 아님). 없거나 목록에 없는 값이면 null. */
export async function loadMapRegion(userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('user_profiles')
    .select('map_region')
    .eq('user_id', userId)
    .maybeSingle<{ map_region: string | null }>()
  if (error) throw new Error(error.message)
  return mapRegionLabel(data?.map_region)
}

export async function saveMapRegion(userId: string, label: string): Promise<void> {
  const region = mapRegionLabel(label)
  if (region) await saveOwnRow('user_profiles', userId, { map_region: region })
}

export async function saveAccountProfile(
  userId: string,
  profile: SeekerProfile,
): Promise<void> {
  await saveOwnRow('user_profiles', userId, {
    full_name: profile.fullName,
    phone: profile.phone,
    email: profile.email,
    city: profile.city,
    bio: profile.bio,
    updated_at: new Date().toISOString(),
  })
}
