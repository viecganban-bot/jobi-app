-- 인기 검색어 실제 집계(이슈 #1225). 익명 집계 표 + 쓰기 함수 1개 + 읽기 함수 1개. 사용자·IP·기기 식별 정보는 어디에도 저장하지 않는다.
-- 표는 RLS를 켜고 정책을 두지 않으며 권한을 모두 회수한다 — 클라이언트는 아래 두 함수로만 접근한다.
-- 이 파일은 운영 DB에 migrations-apply 경로로 적용된다(DB 구조 변경 — 대표 Approve 대상).
create table if not exists public.search_term_daily (
  term text not null check (char_length(term) between 2 and 40),
  day  date not null,
  hits integer not null default 0 check (hits between 0 and 200),   -- 검색어 하나·하루 상한 200
  primary key (term, day)
);
create table if not exists public.search_term_day_totals (
  day  date primary key,
  hits integer not null default 0 check (hits between 0 and 20000)  -- 하루 전체 상한 20000
);
alter table public.search_term_daily enable row level security;
alter table public.search_term_day_totals enable row level security;
revoke all on public.search_term_daily, public.search_term_day_totals from public, anon, authenticated;

-- 정규화: 유니코드 NFC·소문자·공백 정리(성조 유지), 2~40자. 허용하지 않는 기호가 있으면 null.
create or replace function public.search_term_normalize(p text) returns text
language sql immutable set search_path = pg_catalog as $$
  select case
    when t is null or char_length(t) not between 2 and 40 then null
    when t ~ '[\x01-\x1f\x7f<>@#$%^*=|\\{}\[\]()"`~;:/?!,]' then null            -- 제어문자·기호·이메일 '@' 제외
    else t end
  from (select nullif(btrim(regexp_replace(lower(normalize(coalesce(p, ''), NFC)), '\s+', ' ', 'g')), '') as t) s
$$;

-- 집계 제외 규칙: 전화번호 형태(숫자 7개 이상)·이메일/주소 형태·금지 낱말.
create or replace function public.search_term_is_excluded(t text) returns boolean
language sql immutable set search_path = pg_catalog as $$
  select length(regexp_replace(t, '[^0-9]', '', 'g')) >= 7
      or t ~ '[a-z0-9]\.[a-z]{2,}' or t ~ '(^| )(https?|www)'
      or exists (select 1 from unnest(array['địt','đụ','đéo','lồn','cặc','buồi','đm','vcl','fuck','shit','porn','sex','mại dâm','gái gọi','cave','lừa đảo','시발','씨발','병신','섹스']) w
                 where t ~ ('(^| )' || w || '( |$)') or (char_length(w) >= 4 and position(w in t) > 0))
$$;
revoke all on function public.search_term_normalize(text), public.search_term_is_excluded(text) from public, anon, authenticated;

-- 쓰기 전용 함수: 호출 한 번 = 증가량 1. 규칙에 걸리거나 상한을 넘으면 저장하지 않고 false.
create or replace function public.record_search_term(p_term text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare t text := public.search_term_normalize(p_term); d date := (now() at time zone 'utc')::date; ok int;
begin
  if t is null or public.search_term_is_excluded(t) then return false; end if;
  insert into public.search_term_day_totals(day, hits) values (d, 1)
    on conflict (day) do update set hits = search_term_day_totals.hits + 1 where search_term_day_totals.hits < 20000;
  get diagnostics ok = row_count;
  if ok = 0 then return false; end if;                      -- 하루 전체 상한
  insert into public.search_term_daily(term, day, hits) values (t, d, 1)
    on conflict (term, day) do update set hits = search_term_daily.hits + 1 where search_term_daily.hits < 200;
  get diagnostics ok = row_count;
  if ok = 0 then
    update public.search_term_day_totals set hits = hits - 1 where day = d;   -- 검색어 상한: 전체 몫을 돌려준다
    return false;
  end if;
  return true;
end $$;

-- 읽기 함수: 최근 7일 합계가 5회 이상인 검색어만, 많은 순(같으면 이름 순).
create or replace function public.top_search_terms(p_limit integer default 8) returns table(term text, hits bigint)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.term, sum(s.hits)::bigint as hits from public.search_term_daily s
  where s.day >= (now() at time zone 'utc')::date - 6
  group by s.term having sum(s.hits) >= 5
  order by 2 desc, 1 asc limit greatest(1, least(coalesce(p_limit, 8), 20))
$$;
revoke all on function public.record_search_term(text), public.top_search_terms(integer) from public;
grant execute on function public.record_search_term(text), public.top_search_terms(integer) to anon, authenticated;
