-- 커뮤니티 익명 게시판(대표 2026-12-26 "한국에 있는 그 블라인드 게시판을 참고" → 시안 "좋아! 내가 원하던 거야").
-- ① 익명: 글·댓글의 계정 번호(author_id)와 남이 누른 좋아요를 공개 조회에서 뺀다. 화면에는 회사 이름·별명만 보인다.
-- ② 채널 8개·팔로우·답글·댓글 좋아요·회사 리뷰. ③ 전화번호가 든 글은 저장하지 않고, 서로 다른 5명이 신고한 글은 가린다(관리자가 신고를 기각하면 다시 보임).
-- 기존 글·댓글은 지우거나 고치지 않는다(칸만 더함). 앱(/app)의 예전 분류 3개도 그대로 쓸 수 있다.

-- ── 글 ──
-- 채널은 새 칸이다. 예전 분류(category)는 앱이 계속 쓰므로 그대로 두고, 새 글도 함께 채운다.
alter table public.community_posts
  add column if not exists channel text check (channel in ('talk', 'company', 'pay', 'boss', 'factory', 'cafe', 'quit', 'love')),
  add column if not exists hidden boolean not null default false;

-- ── 댓글: 회사 이름·답글·좋아요 수·작성자 표시 ──
alter table public.community_comments
  add column if not exists company text,
  add column if not exists parent_id uuid references public.community_comments(id) on delete cascade,
  add column if not exists is_author boolean not null default false,
  add column if not exists likes_count integer not null default 0,
  add column if not exists hidden boolean not null default false;

create table if not exists public.community_comment_likes (
  comment_id uuid not null references public.community_comments(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id)
);

-- ── 채널 팔로우: 누가 팔로우했는지는 본인만, 수만 공개 ──
create table if not exists public.community_channels (
  channel text primary key,
  followers_count integer not null default 0
);
insert into public.community_channels(channel) values
  ('talk'), ('company'), ('pay'), ('boss'), ('factory'), ('cafe'), ('quit'), ('love') on conflict do nothing;
create table if not exists public.community_channel_follows (
  channel text not null references public.community_channels(channel),
  user_id uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  primary key (channel, user_id)
);

-- ── 회사 리뷰: 한 사람이 한 회사에 하나 ──
create table if not exists public.community_company_reviews (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users(id),
  company text not null check (length(btrim(company)) between 2 and 80),
  company_key text generated always as (lower(regexp_replace(btrim(company), '\s+', ' ', 'g'))) stored,
  recommend boolean not null,
  pay smallint not null check (pay between 1 and 5),
  hours smallint not null check (hours between 1 and 5),
  boss smallint not null check (boss between 1 and 5),
  food smallint not null check (food between 1 and 5),
  mood smallint not null check (mood between 1 and 5),
  headline text not null check (length(btrim(headline)) between 1 and 100),
  job_role text check (length(job_role) <= 60),
  still_working boolean not null default true,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  unique (author_id, company_key)
);
create index if not exists community_company_reviews_key_idx on public.community_company_reviews (company_key);

-- ── 전화번호 막기(이름·전화번호를 적어 특정인을 드러내는 글 방지) ──
create or replace function public.community_has_phone(p_text text)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select coalesce(p_text, '') ~ '(^|[^0-9])(\+?84|0)[ .-]?[2-9]([ .-]?[0-9]){8,9}($|[^0-9])'
$$;

create or replace function public.community_guard_post()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if public.community_has_phone(new.title) or public.community_has_phone(new.body)
     or public.community_has_phone(new.company) or public.community_has_phone(new.author_name) then
    raise exception 'community_phone_blocked' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists community_posts_guard on public.community_posts;
create trigger community_posts_guard before insert or update of title, body, company, author_name on public.community_posts
  for each row execute function public.community_guard_post();

-- 댓글: '작성자' 표시는 서버가 정한다(요청이 준 값을 쓰지 않음). 답글은 한 단계, 같은 글 안에서만.
create or replace function public.community_guard_comment()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare parent record;
begin
  if public.community_has_phone(new.body) or public.community_has_phone(new.company) or public.community_has_phone(new.author_name) then
    raise exception 'community_phone_blocked' using errcode = '23514';
  end if;
  if new.parent_id is not null then
    select post_id, parent_id into parent from public.community_comments where id = new.parent_id;
    if parent.post_id is distinct from new.post_id then
      raise exception 'community_reply_other_post' using errcode = '23514';
    end if;
    new.parent_id := coalesce(parent.parent_id, new.parent_id);
  end if;
  new.is_author := exists (select 1 from public.community_posts p where p.id = new.post_id and p.author_id = new.author_id);
  return new;
end $$;
drop trigger if exists community_comments_guard on public.community_comments;
create trigger community_comments_guard before insert on public.community_comments
  for each row execute function public.community_guard_comment();

create or replace function public.community_guard_review()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if public.community_has_phone(new.headline) or public.community_has_phone(new.company) or public.community_has_phone(new.job_role) then
    raise exception 'community_phone_blocked' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists community_reviews_guard on public.community_company_reviews;
create trigger community_reviews_guard before insert on public.community_company_reviews
  for each row execute function public.community_guard_review();

-- ── 수 맞추기(기존 좋아요·댓글 수와 같은 방식) ──
create or replace function public.community_sync_comment_likes()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if tg_op = 'INSERT' then
    update public.community_comments set likes_count = likes_count + 1 where id = new.comment_id;
  else
    update public.community_comments set likes_count = greatest(0, likes_count - 1) where id = old.comment_id;
  end if;
  return null;
end $$;
drop trigger if exists community_comment_likes_sync on public.community_comment_likes;
create trigger community_comment_likes_sync after insert or delete on public.community_comment_likes
  for each row execute function public.community_sync_comment_likes();

create or replace function public.community_sync_followers()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if tg_op = 'INSERT' then
    update public.community_channels set followers_count = followers_count + 1 where channel = new.channel;
  else
    update public.community_channels set followers_count = greatest(0, followers_count - 1) where channel = old.channel;
  end if;
  return null;
end $$;
drop trigger if exists community_channel_follows_sync on public.community_channel_follows;
create trigger community_channel_follows_sync after insert or delete on public.community_channel_follows
  for each row execute function public.community_sync_followers();

-- ── 신고 쌓이면 가림 ──
-- 신고 표는 그대로 쓴다: 종류는 모두 'community_post', 댓글은 target_id 앞에 'comment:', 회사 평가는 'review:'를 붙인다.

create or replace function public.community_hide_reported()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare hide boolean;
begin
  if new.target_type <> 'community_post' then return null; end if;
  select count(distinct reporter_id) >= 5 into hide from public.reports
   where target_type = new.target_type and target_id = new.target_id and status <> 'rejected';
  if new.target_id like 'comment:%' then
    update public.community_comments set hidden = hide where 'comment:' || id = new.target_id and hidden <> hide;
  elsif new.target_id like 'review:%' then
    update public.community_company_reviews set hidden = hide where 'review:' || id = new.target_id and hidden <> hide;
  else
    update public.community_posts set hidden = hide where id::text = new.target_id and hidden <> hide;
  end if;
  return null;
end $$;
drop trigger if exists community_hide_reported on public.reports;
create trigger community_hide_reported after insert or update of status on public.reports
  for each row execute function public.community_hide_reported();

revoke all on function public.community_guard_post(), public.community_guard_comment(), public.community_guard_review(),
  public.community_sync_comment_likes(), public.community_sync_followers(), public.community_hide_reported(),
  public.community_has_phone(text) from public, anon, authenticated;

-- ── 권한: 계정 번호는 아무에게도 내려보내지 않는다 ──
alter table public.community_comment_likes enable row level security;
alter table public.community_channels enable row level security;
alter table public.community_channel_follows enable row level security;
alter table public.community_company_reviews enable row level security;

alter policy community_posts_select on public.community_posts using (not hidden);
alter policy community_comments_select on public.community_comments using (not hidden);
alter policy community_likes_select on public.community_likes to authenticated using (user_id = auth.uid());

revoke select on table public.community_posts, public.community_comments, public.community_likes from anon, authenticated;
grant select (id, author_name, category, channel, title, body, job_category, company, rating, photo_paths, likes_count, comments_count, views_count, created_at)
  on table public.community_posts to anon, authenticated;
grant select (id, post_id, author_name, company, parent_id, is_author, body, likes_count, created_at)
  on table public.community_comments to anon, authenticated;
grant select on table public.community_likes to authenticated;
grant insert (channel) on table public.community_posts to authenticated;
grant insert (company, parent_id) on table public.community_comments to authenticated;

create policy community_comment_likes_select on public.community_comment_likes for select to authenticated using (user_id = auth.uid());
create policy community_comment_likes_insert on public.community_comment_likes for insert to authenticated with check (user_id = auth.uid());
create policy community_comment_likes_delete on public.community_comment_likes for delete to authenticated using (user_id = auth.uid());
create policy community_channels_select on public.community_channels for select to anon, authenticated using (true);
create policy community_channel_follows_select on public.community_channel_follows for select to authenticated using (user_id = auth.uid());
create policy community_channel_follows_insert on public.community_channel_follows for insert to authenticated with check (user_id = auth.uid());
create policy community_channel_follows_delete on public.community_channel_follows for delete to authenticated using (user_id = auth.uid());
create policy community_company_reviews_select on public.community_company_reviews for select to anon, authenticated using (not hidden);
create policy community_company_reviews_insert on public.community_company_reviews for insert to authenticated with check (author_id = auth.uid());

revoke all privileges on table public.community_comment_likes, public.community_channels, public.community_channel_follows,
  public.community_company_reviews from anon, authenticated;
grant select, delete on table public.community_comment_likes, public.community_channel_follows to authenticated;
grant insert (comment_id, user_id) on table public.community_comment_likes to authenticated;
grant insert (channel, user_id) on table public.community_channel_follows to authenticated;
grant select on table public.community_channels to anon, authenticated;
grant select (id, company, company_key, recommend, pay, hours, boss, food, mood, headline, job_role, still_working, created_at)
  on table public.community_company_reviews to anon, authenticated;
grant insert (author_id, company, recommend, pay, hours, boss, food, mood, headline, job_role, still_working)
  on table public.community_company_reviews to authenticated;

-- 새 사진은 계정 번호가 없는 폴더(a/임의번호/…)에 올린다 — 사진 주소로 같은 사람의 글이 이어지지 않게. 예전 폴더 규칙은 그대로 둔다.
create policy community_photos_insert_anonymous on storage.objects for insert to authenticated
  with check (bucket_id = 'community-photos' and (storage.foldername(name))[1] = 'a');
