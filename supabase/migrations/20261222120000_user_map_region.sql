-- 메인 지도에서 로그인 사용자가 직접 고른 지역 이름을 계정 설정에 저장한다(대표 2026-12-22, #1691).
-- 지역 '이름'만: 숫자가 든 값(좌표)은 DB가 거부한다. 현재 위치(GPS)는 어디에도 저장하지 않는다.
-- 읽기·넣기는 기존 user_profiles 권한·정책(본인 줄만, 활성 계정)을 그대로 쓰고, 본인이 고칠 수 있는 칸에 이 칸 하나만 더한다. 기존 줄은 바꾸지 않는다(null).
alter table public.user_profiles add column map_region text
  constraint user_profiles_map_region_name check (map_region is null or (char_length(map_region) between 1 and 40 and map_region !~ '[0-9]'));
grant update (map_region) on table public.user_profiles to authenticated;
