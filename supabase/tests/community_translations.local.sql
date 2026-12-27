-- 로컬 폐기용 PostgreSQL 전용: 번역은 원문을 볼 수 있는 사람에게만, 쓰기는 아무 공개 역할도 못 함.
\set ON_ERROR_STOP 1
create or replace function pg_temp.act(n int) returns void language sql as $$ select set_config('request.jwt.claim.sub', case when n = 0 then '' else '00000000-0000-0000-0000-00000000000' || n end, false) $$;
create or replace function pg_temp.n(k text, want int, why text) returns void language plpgsql as $$
declare c int; begin select count(*) into c from public.community_translations where kind = k; if c <> want then raise exception '%: %개(기대 %)', why, c, want; end if; end $$;
insert into public.community_company_reviews(author_id, company, recommend, pay, hours, boss, food, mood, headline, check_state, created_at)
  select ('00000000-0000-0000-0000-00000000000' || n)::uuid, 'Công ty A', true, n, n, n, n, n, 'h' || n, case when n = 3 then 'pending' else 'ok' end, now() + n * interval '1 minute' from generate_series(1, 3) n;
insert into public.community_comments(post_id, author_id, author_name, body) select id, author_id, 'a', 'c' from public.community_posts where title = 'Bài quản trị cũ';
insert into public.community_translations(kind, ref_id, lang, source_hash, version) select 'review', id, 'ko', 'x', 'tr-v3' from public.community_company_reviews where company = 'Công ty A';
insert into public.community_translations(kind, ref_id, lang, source_hash, version) select 'post', id, 'ko', 'x', 'tr-v3' from public.community_posts;
insert into public.community_translations(kind, ref_id, lang, source_hash, version) select 'comment', id, 'ko', 'x', 'tr-v3' from public.community_comments;
update public.community_posts set hidden = true where title = 'Bài cũ';
set role anon;
select pg_temp.act(0);
select pg_temp.n('review', 1, '비로그인: 맨 위 평가의 번역만');
select pg_temp.n('post', 9, '가려진 글의 번역은 안 보임');
select pg_temp.n('comment', 1, '댓글');
reset role; set role authenticated;
select pg_temp.act(5); select pg_temp.n('review', 1, '평가를 안 쓴 사람');
select pg_temp.act(1); select pg_temp.n('review', 2, '평가를 쓴 사람(확인 중 평가는 제외)');
do $$ begin
  begin insert into public.community_translations(kind, ref_id, lang, source_hash, version) values ('post', gen_random_uuid(), 'ko', 'x', 'tr-v3'); exception when insufficient_privilege then return; end;
  raise exception '공개 역할이 번역을 쓸 수 있음';
end $$;
reset role;
select pg_temp.act(0);
select 'PASS: community_translations local' as result;
