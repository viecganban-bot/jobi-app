-- 적용 후(시험 DB 전용): 운영자 글만 바뀌고, 일반 문구 'việc gần bạn'과 사용자 글은 그대로.
do $t$ begin
  if (select count(*) from public.community_posts where author_name = 'Ban quản trị Việc gần tôi') <> 5 then raise exception '운영자 글 5개가 안 바뀜'; end if;
  if not exists (select 1 from public.community_posts where title = 'Tìm nhanh hơn trên Việc gần tôi' and body = 'Tìm việc gần bạn') then raise exception '제목 또는 일반 문구가 잘못 바뀜'; end if;
  if not exists (select 1 from public.community_posts where body = 'Việc gần tôi không thu phí') then raise exception '본문이 안 바뀜'; end if;
  if not exists (select 1 from public.community_posts where author_name = 'Lan' and title = 'Hỏi về Việc gần Bạn' and body = 'Việc gần Bạn tốt không?') then raise exception '사용자 글이 바뀜'; end if;
end $t$;
