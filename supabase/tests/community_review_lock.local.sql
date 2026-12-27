-- 로컬 폐기용 PostgreSQL 전용(운영 접근 없음): 평가 잠금·열림·다시 잠김·직접 넣기 거절·요약·운영자 글.
\set ON_ERROR_STOP 1
create or replace function pg_temp.act(n int) returns void language sql as $$ select set_config('request.jwt.claim.sub', case when n = 0 then '' else '00000000-0000-0000-0000-00000000000' || n end, false) $$;
create or replace function pg_temp.sees(want int, why text) returns void language plpgsql as $$
declare n int; begin select count(*) into n from public.community_company_reviews; if n <> want then raise exception '%: % 개가 보임(기대 %)', why, n, want; end if; end $$;
create or replace function pg_temp.refused(q text, why text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm not like '%' || why || '%' then raise exception '거절 이유가 다름: % / 기대 %', sqlerrm, why; end if;
    return;
  end;
  raise exception '거절돼야 하는데 통과: %', q;
end $$;
set role service_role;
do $$ begin if current_user <> 'service_role' then raise exception 'role'; end if; end $$;
reset role;
insert into public.community_company_reviews(author_id, company, recommend, pay, hours, boss, food, mood, headline, pros, cons, check_state, created_at)
  select ('00000000-0000-0000-0000-00000000000' || n)::uuid, 'Công ty A', n = 1, n, n, n, n, n, 'h' || n, 'p', 'c', 'ok', now() + n * interval '1 minute' from generate_series(1, 3) n;
insert into public.community_company_reviews(author_id, company, recommend, pay, hours, boss, food, mood, headline, pros, cons) values ('00000000-0000-0000-0000-000000000004', 'Công ty A', true, 5, 5, 5, 5, 5, 'chờ', 'p', 'c');

set role anon;
select pg_temp.act(0);
select pg_temp.sees(2, '비로그인: 회사마다 맨 위 하나');
select pg_temp.refused('select check_state from public.community_company_reviews', 'permission denied');
select pg_temp.refused('select * from public.community_review_tries', 'permission denied');
do $$ declare s record; begin
  if (select headline from public.community_company_reviews where company = 'Công ty A') <> 'h3' then raise exception '맨 위가 가장 새 평가가 아님'; end if;
  select * into s from public.community_review_summary() where company = 'Công ty A';
  if s.review_count <> 3 or s.pay <> 2 or round(s.recommend_pct) <> 33 then raise exception '요약(확인 중 평가 제외)이 다름: %', s; end if;
  if public.community_review_state() <> 'none' then raise exception '비로그인 상태'; end if;
end $$;
reset role;
set role authenticated;
select pg_temp.act(5); select pg_temp.sees(2, '평가를 안 쓴 사람');
select pg_temp.act(4); select pg_temp.sees(2, '확인 중인 사람');
do $$ begin if public.community_review_state() <> 'pending' then raise exception '확인 중 상태'; end if; end $$;
select pg_temp.act(1); select pg_temp.sees(4, '통과한 사람은 모두');
select pg_temp.act(5);
select pg_temp.refused($q$insert into public.community_company_reviews(author_id, company, recommend, pay, hours, boss, food, mood, headline) values ('00000000-0000-0000-0000-000000000005','B1',true,5,5,5,5,5,'x')$q$, 'permission denied');
select pg_temp.refused($q$update public.community_company_reviews set check_state = 'ok'$q$, 'permission denied');
reset role;
select pg_temp.refused($q$update public.community_company_reviews set pros = 'gọi 0912 345 678' where headline = 'h1'$q$, 'community_phone_blocked');
-- 신고 5명 → 그 평가가 가려지고 쓴 사람도 다시 잠김
insert into public.reports(reporter_id, target_type, target_id, category) select ('00000000-0000-0000-0000-00000000000' || n)::uuid, 'community_post', 'review:' || r.id, 'spam' from generate_series(2, 6) n, public.community_company_reviews r where r.headline = 'h1';
set role authenticated;
select pg_temp.act(1); select pg_temp.sees(2, '신고로 가려진 사람은 다시 잠김');
reset role;
do $$ begin
  if (select count(*) from public.community_posts where author_name = 'Ban quản trị Việc gần tôi') <> 9 then raise exception '운영자 글 수'; end if;
  if (select count(distinct channel) from public.community_posts where id::text like 'c0a80000-%') <> 4 then raise exception '네 채널에 글이 있어야 함'; end if;
end $$;
select pg_temp.act(0);
select 'PASS: community_review_lock local' as result;
