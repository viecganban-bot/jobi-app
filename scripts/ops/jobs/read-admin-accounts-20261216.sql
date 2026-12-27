-- 관리자 페이지(/admin) 접속 실패 조사(대표 2026-12-16 "우선 조회만", 범위 축소 지시) 읽기 전용 조회: 세 가지 숫자·참거짓만 출력한다.
-- 관리자 기준 = app_metadata.role = admin(화면 RequireAdmin·DB is_admin과 같음). 대표 계정은 이름·메일의 md5로만 대조한다.
-- 개인정보: 메일·계정 번호·로그인 시각·그 밖의 계정 정보는 출력하지 않는다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
with t as (
  select coalesce(u.raw_app_meta_data->>'role', '') = 'admin' as is_admin,
         md5(lower(trim(coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '')))) = '8d937086ee115533ad3392efc221f3f2'
           or md5(lower(coalesce(u.email, ''))) = 'aa052467379d64448a3cbc1768e2a542' as is_lee
    from auth.users u
)
select '1. 관리자 권한 계정 수 ' || count(*) filter (where is_admin)
       || chr(10) || '2. 대표 계정 존재 ' || (count(*) filter (where is_lee) > 0) || ' (일치 계정 수 ' || count(*) filter (where is_lee) || ')'
       || chr(10) || '3. 대표 계정 관리자 권한 ' || coalesce(bool_or(is_admin) filter (where is_lee), false)
       || ' (일치 계정 중 관리자 ' || count(*) filter (where is_lee and is_admin) || ')'
  from t;
