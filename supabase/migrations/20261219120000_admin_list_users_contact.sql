-- 관리자 사용자 목록에 실제 사용자를 알아볼 정보를 더한다(대표 2026-12-19 "유저는 실제 유저를 넣어야 돼").
-- 예전 목록은 이름(user_profiles.full_name)만 보여 이름을 안 적은 가입자는 모두 'Chưa đặt tên'이었고, 시험 스크립트가 만든 계정과 섞여 있었다.
-- ① 이메일·전화·최근 로그인(auth.users) ② 시험 계정 표시(is_test) — 예약된 시험용 주소(RFC 2606·6761: example.com/net/org,
--    .example·.invalid·.test·.localhost)는 실제 사람이 쓸 수 없는 주소라 그 주소의 계정만 시험 계정으로 본다(이름·회사 글자로 짐작하지 않음).
-- ③ 계정 상태 줄이 없는 가입자도 빠지지 않게 상태는 left join + 'active' 기본값(가입 트리거가 만들지만 방어).
-- 권한은 그대로: 본문 첫 줄 require_admin(), 비로그인(anon)·PUBLIC 실행 불가, authenticated·service_role 실행 가능(20261127000000과 같음).
-- 돌려주는 칸이 바뀌어 create or replace로 못 바꾸므로 지우고 다시 만든다(같은 트랜잭션, 데이터 변경 없음).
drop function if exists public.admin_list_users();
create function public.admin_list_users()
returns table (
  user_id uuid,
  role text,
  status text,
  joined_at timestamptz,
  display_name text,
  job_count bigint,
  application_count bigint,
  email text,
  phone text,
  last_sign_in_at timestamptz,
  is_test boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  perform public.require_admin();
  return query
  select u.id, ar.role, coalesce(s.status, 'active'), u.created_at, coalesce(p.full_name, ''),
    (select count(*) from public.local_jobs j where j.employer_id = u.id),
    (select count(*) from public.applications a where a.seeker_id = u.id),
    u.email::text, u.phone::text, u.last_sign_in_at,
    coalesce(lower(u.email) ~ '@(.+\.)?(example\.(com|net|org)|example|invalid|test|localhost)$', false)
  from auth.users u
  left join public.account_roles ar on ar.user_id = u.id
  left join public.account_statuses s on s.user_id = u.id
  left join public.user_profiles p on p.user_id = u.id
  where coalesce(u.raw_app_meta_data ->> 'role', '') <> 'admin'
  order by u.created_at desc;
end;
$$;
revoke execute on function public.admin_list_users() from anon, public;
grant execute on function public.admin_list_users() to authenticated, service_role;
