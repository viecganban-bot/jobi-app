-- 시험 DB 준비(폐기용): 익명 게시판까지 실제 migration으로 올리고, 이미 있던 평가 1개와 운영자 글 1개를 둔다.
\i supabase/tests/community_blind_board.setup.sql
\i supabase/migrations/20261226210000_community_blind_board.sql
insert into public.community_posts(author_id, author_name, category, title, body) values ('00000000-0000-0000-0000-000000000007', 'Ban quản trị Việc gần tôi', 'tip', 'Bài quản trị cũ', 'b');
insert into public.community_company_reviews(author_id, company, recommend, pay, hours, boss, food, mood, headline, created_at) values ('00000000-0000-0000-0000-000000000006', 'Công ty Z', true, 5, 5, 5, 5, 5, 'cũ', now() - interval '1 day');
