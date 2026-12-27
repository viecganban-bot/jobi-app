-- 커뮤니티 운영자 글에 저장된 예전 서비스 이름을 새 이름으로(대표 2026-12-24 "커뮤니티 글도 변경").
-- 대상: 글쓴이가 운영자('Ban quản trị Việc gần Bạn')인 글 5개의 글쓴이·제목·본문 속 이름 글자만. 일반 사용자 글·다른 칸은 건드리지 않는다.
-- 대상 수가 확인한 5개와 다르거나 글자가 남으면 전체 취소한다.
do $$
declare n int;
begin
  select count(*) into n from public.community_posts where author_name = 'Ban quản trị Việc gần Bạn';
  if n <> 5 then raise exception 'community admin name: 운영자 글이 5개가 아님(%)', n; end if;

  update public.community_posts
     set author_name = replace(author_name, 'Việc gần Bạn', 'Việc gần tôi'),
         title = replace(title, 'Việc gần Bạn', 'Việc gần tôi'),
         body = replace(body, 'Việc gần Bạn', 'Việc gần tôi')
   where author_name = 'Ban quản trị Việc gần Bạn';
  get diagnostics n = row_count;
  if n <> 5 then raise exception 'community admin name: 바뀐 글이 5개가 아님(%)', n; end if;

  if exists (select 1 from public.community_posts where author_name = 'Ban quản trị Việc gần tôi'
             and (title like '%Việc gần Bạn%' or body like '%Việc gần Bạn%')) then
    raise exception 'community admin name: 예전 이름이 남음';
  end if;
end $$;
