-- 로컬 폐기용 PostgreSQL 전용(운영 접근 없음): 익명·전화번호 차단·작성자 표시·답글·좋아요/팔로우 수·신고 가림을 실제 요청 역할로 확인한다.
\set ON_ERROR_STOP 1
create or replace function pg_temp.act(n int) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000' || n, false) $$;
create or replace function pg_temp.refused(q text, why text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm not like '%' || why || '%' then raise exception '거절 이유가 다름: % / 기대 %', sqlerrm, why; end if;
    return;
  end;
  raise exception '거절돼야 하는데 통과: %', q;
end $$;

set role anon;
select pg_temp.refused('select author_id from public.community_posts', 'permission denied');
select pg_temp.refused('select author_id from public.community_comments', 'permission denied');
select pg_temp.refused('select author_id from public.community_company_reviews', 'permission denied');
select pg_temp.refused('select * from public.community_likes', 'permission denied');
select pg_temp.refused('select * from public.community_channel_follows', 'permission denied');
select pg_temp.refused($q$insert into public.community_posts(author_name, category, title, body) values ('a','tip','t','b')$q$, 'permission denied');
do $$ begin
  if (select count(*) from public.community_posts) <> 1 then raise exception '예전 글이 보이지 않음'; end if;
  if (select count(*) from public.community_channels) <> 8 then raise exception '채널 8개가 아님'; end if;
end $$;
reset role;

set role authenticated;
select pg_temp.act(1);
insert into public.community_posts(author_id, author_name, category, channel, title, body, company)
  values ('00000000-0000-0000-0000-000000000001', 'Sóc đói', 'review', 'company', 'Nghỉ trưa 30 phút', 'Lương 8.000.000 - 10.000.000đ, ca 08:00 - 20:00', 'Công ty A');
select pg_temp.refused('select author_id from public.community_posts', 'permission denied');
select pg_temp.refused($q$insert into public.community_posts(author_id, author_name, category, title, body) values ('00000000-0000-0000-0000-000000000002','a','tip','t','b')$q$, 'row-level security');
select pg_temp.refused($q$insert into public.community_posts(author_id, author_name, category, title, body) values ('00000000-0000-0000-0000-000000000001','a','tip','t','gọi 0912.345.678 nhé')$q$, 'community_phone_blocked');
select pg_temp.refused($q$insert into public.community_posts(author_id, author_name, category, title, body) values ('00000000-0000-0000-0000-000000000001','a','tip','+84 912 345 678','b')$q$, 'community_phone_blocked');
select pg_temp.refused($q$insert into public.community_posts(author_id, author_name, category, channel, title, body) values ('00000000-0000-0000-0000-000000000001','a','tip','khac','t','b')$q$, 'channel_check');
select pg_temp.refused($q$insert into public.community_comments(post_id, author_id, author_name, body, is_author) values ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','a','b',true)$q$, 'permission denied');

select pg_temp.act(2);
insert into public.community_comments(post_id, author_id, author_name, company, body) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'Mèo buồn ngủ', 'B', 'một');
select pg_temp.refused($q$insert into public.community_comments(post_id, author_id, author_name, body) values ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','a','024 3825 1234')$q$, 'community_phone_blocked');
select pg_temp.act(1);
insert into public.community_comments(post_id, author_id, author_name, body, parent_id) select post_id, '00000000-0000-0000-0000-000000000001', 'Sóc đói', 'hai', id from public.community_comments where body = 'một';
insert into public.community_comments(post_id, author_id, author_name, body, parent_id) select post_id, '00000000-0000-0000-0000-000000000001', 'Sóc đói', 'ba', id from public.community_comments where body = 'hai';
select pg_temp.refused($q$insert into public.community_comments(post_id, author_id, author_name, body, parent_id) select p.id, '00000000-0000-0000-0000-000000000001', 'a', 'x', c.id from public.community_posts p, public.community_comments c where p.channel = 'company' and c.body = 'một'$q$, 'community_reply_other_post');
insert into public.community_comment_likes(comment_id, user_id) select id, '00000000-0000-0000-0000-000000000001' from public.community_comments where body = 'một';
insert into public.community_channel_follows(channel, user_id) values ('pay', '00000000-0000-0000-0000-000000000001');
insert into public.community_likes(post_id, user_id) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001');
insert into public.community_company_reviews(author_id, company, recommend, pay, hours, boss, food, mood, headline) values ('00000000-0000-0000-0000-000000000001', 'Công ty  A', false, 4, 2, 3, 4, 3, 'Trả lương đúng ngày');
select pg_temp.refused($q$insert into public.community_company_reviews(author_id, company, recommend, pay, hours, boss, food, mood, headline) values ('00000000-0000-0000-0000-000000000001',' công ty a',true,5,5,5,5,5,'x')$q$, 'duplicate key');
do $$ begin
  if (select bool_or(is_author) from public.community_comments where body = 'một') then raise exception '남의 댓글에 작성자 표시'; end if;
  if not (select bool_and(is_author) from public.community_comments where body in ('hai', 'ba')) then raise exception '작성자 표시가 없음'; end if;
  if (select count(distinct parent_id) from public.community_comments where body in ('hai', 'ba')) <> 1 then raise exception '답글이 한 단계가 아님'; end if;
  if (select likes_count from public.community_comments where body = 'một') <> 1 then raise exception '댓글 좋아요 수'; end if;
  if (select followers_count from public.community_channels where channel = 'pay') <> 1 then raise exception '팔로워 수'; end if;
end $$;
select pg_temp.act(2);
do $$ begin
  if (select count(*) from public.community_likes) + (select count(*) from public.community_channel_follows) + (select count(*) from public.community_comment_likes) <> 0 then raise exception '남이 누른 좋아요·팔로우가 보임'; end if;
end $$;
select pg_temp.act(1);
delete from public.community_channel_follows where channel = 'pay' and user_id = auth.uid();
delete from public.community_comment_likes where user_id = auth.uid();
do $$ begin
  if (select sum(followers_count) from public.community_channels) + (select sum(likes_count) from public.community_comments) <> 0 then raise exception '취소한 수가 안 줄어듦'; end if;
end $$;
reset role;

-- 신고: 같은 사람 여러 번은 한 명, 5명째에 가려지고, 관리자가 기각하면 다시 보인다
insert into public.reports(reporter_id, target_type, target_id, category) select '00000000-0000-0000-0000-000000000002', 'community_post', '10000000-0000-0000-0000-000000000001', 'abuse' from generate_series(1, 6);
insert into public.reports(reporter_id, target_type, target_id, category) select ('00000000-0000-0000-0000-00000000000' || n)::uuid, 'community_post', '10000000-0000-0000-0000-000000000001', 'abuse' from generate_series(3, 5) n;
do $$ begin if (select hidden from public.community_posts where id = '10000000-0000-0000-0000-000000000001') then raise exception '4명인데 가려짐'; end if; end $$;
insert into public.reports(reporter_id, target_type, target_id, category) values ('00000000-0000-0000-0000-000000000006', 'community_post', '10000000-0000-0000-0000-000000000001', 'abuse');
insert into public.reports(reporter_id, target_type, target_id, category) values ('00000000-0000-0000-0000-000000000006', 'job', '1', 'spam');
set role anon;
do $$ begin if exists (select 1 from public.community_posts where id = '10000000-0000-0000-0000-000000000001') then raise exception '5명 신고 글이 보임'; end if; end $$;
reset role;
update public.reports set status = 'rejected' where target_type = 'community_post' and reporter_id = '00000000-0000-0000-0000-000000000006';
set role anon;
do $$ begin if not exists (select 1 from public.community_posts where id = '10000000-0000-0000-0000-000000000001' and body like '%0912%') then raise exception '기각했는데 안 돌아옴(또는 예전 글이 바뀜)'; end if; end $$;
reset role;
-- 댓글·회사 평가도 같은 방식(글과 섞이지 않음)
insert into public.reports(reporter_id, target_type, target_id, category) select ('00000000-0000-0000-0000-00000000000' || n)::uuid, 'community_post', 'comment:' || c.id, 'abuse' from generate_series(1, 5) n, public.community_comments c where c.body = 'một';
insert into public.reports(reporter_id, target_type, target_id, category) select ('00000000-0000-0000-0000-00000000000' || n)::uuid, 'community_post', 'review:' || r.id, 'abuse' from generate_series(1, 5) n, public.community_company_reviews r;
set role anon;
do $$ begin
  if exists (select 1 from public.community_comments where body = 'một') or not exists (select 1 from public.community_comments where body = 'hai') then raise exception '댓글 신고 가림'; end if;
  if exists (select 1 from public.community_company_reviews) then raise exception '평가 신고 가림'; end if;
  if (select count(*) from public.community_posts) <> 2 then raise exception '댓글 신고가 글을 가림'; end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
select 'PASS: community_blind_board local' as result;
