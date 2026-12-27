-- 회사 평가 잠금 + 운영자 글 8개(대표 2026-12-27 "세 가지 다 적용", "AI 확인 넣어서 만들기").
-- ① 평가는 회사마다 맨 위(가장 새) 하나만 누구나 보고, 나머지는 자기 회사 평가를 쓰고 확인을 통과한 사람에게만 내려보낸다(화면이 아니라 DB가 막음).
-- ② 저장은 서버(api/community-review)만 한다 — 확인을 건너뛰고 직접 넣지 못한다. 점수 평균은 요약 함수로 모두에게 보인다.
-- ③ 운영자 이름으로 글 8개. 기존 글·평가는 지우거나 고치지 않는다.

alter table public.community_company_reviews
  add column if not exists pros text check (length(pros) <= 1000),
  add column if not exists cons text check (length(cons) <= 1000),
  add column if not exists leave_reason text check (length(leave_reason) <= 300),
  add column if not exists check_state text not null default 'ok' check (check_state in ('ok', 'pending', 'rejected'));
-- 이미 있던 평가는 'ok' 그대로, 새 평가는 확인 전이 기본값
alter table public.community_company_reviews alter column check_state set default 'pending';

create table if not exists public.community_review_tries (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists community_review_tries_user_idx on public.community_review_tries (user_id, created_at);
alter table public.community_review_tries enable row level security;
revoke all privileges on table public.community_review_tries from anon, authenticated;

create or replace function public.community_guard_review()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if public.community_has_phone(new.headline) or public.community_has_phone(new.company) or public.community_has_phone(new.job_role)
     or public.community_has_phone(new.pros) or public.community_has_phone(new.cons) or public.community_has_phone(new.leave_reason) then
    raise exception 'community_phone_blocked' using errcode = '23514';
  end if;
  return new;
end $$;
create or replace trigger community_reviews_guard_update before update of company, headline, job_role, pros, cons, leave_reason
  on public.community_company_reviews for each row execute function public.community_guard_review();

/* 내가 통과한 평가를 하나라도 썼나(신고로 가려지면 다시 잠김) */
create or replace function public.community_review_state()
returns text language sql stable security definer set search_path = pg_catalog, public as $$
  select coalesce((select case when bool_or(check_state = 'ok' and not hidden) then 'ok'
                               when bool_or(check_state = 'pending') then 'pending' end
                     from public.community_company_reviews where author_id = auth.uid()), 'none')
$$;
/* 그 회사의 맨 위(가장 새) 평가인가 */
create or replace function public.community_review_is_top(p_id uuid, p_key text)
returns boolean language sql stable security definer set search_path = pg_catalog, public as $$
  select p_id = (select id from public.community_company_reviews
                  where company_key = p_key and not hidden and check_state = 'ok' order by created_at desc, id limit 1)
$$;
/* 회사별 점수 평균·개수 — 글은 주지 않는다 */
create or replace function public.community_review_summary()
returns table (company text, review_count bigint, recommend_pct numeric, pay numeric, hours numeric, boss numeric, food numeric, mood numeric)
language sql stable security definer set search_path = pg_catalog, public as $$
  select (array_agg(r.company order by r.created_at desc))[1], count(*), avg(case when r.recommend then 100 else 0 end),
         avg(r.pay), avg(r.hours), avg(r.boss), avg(r.food), avg(r.mood)
    from public.community_company_reviews r where not r.hidden and r.check_state = 'ok' group by r.company_key
$$;
revoke all on function public.community_review_state(), public.community_review_is_top(uuid, text), public.community_review_summary() from public;
grant execute on function public.community_review_state(), public.community_review_is_top(uuid, text), public.community_review_summary() to anon, authenticated;

alter policy community_company_reviews_select on public.community_company_reviews
  using (not hidden and check_state = 'ok' and ((select public.community_review_state()) = 'ok' or public.community_review_is_top(id, company_key)));
revoke insert on table public.community_company_reviews from authenticated;
revoke insert (author_id, company, recommend, pay, hours, boss, food, mood, headline, job_role, still_working)
  on table public.community_company_reviews from authenticated;
grant select (pros, cons, leave_reason) on table public.community_company_reviews to anon, authenticated;
grant select, insert, update on table public.community_company_reviews to service_role;
grant select, insert on table public.community_review_tries to service_role;

-- ── 운영자 글 8개(운영자 이름 그대로 — 직원이 쓴 것처럼 꾸미지 않는다) ──
-- 야근 수당 = 노동법(45/2019/QH14) 98조, 미리 알리는 날 = 35조. 박닌 급여 = 2026-12-27 이 사이트에 공개된 공고에 적힌 금액.
do $$
declare admin uuid; n int;
begin
  select author_id into admin from public.community_posts where author_name = 'Ban quản trị Việc gần tôi' order by created_at limit 1;
  if admin is null then raise exception 'community lock: 운영자 글의 계정을 찾지 못함'; end if;
  insert into public.community_posts (id, author_id, author_name, category, channel, title, body, created_at)
  select v.id::uuid, admin, 'Ban quản trị Việc gần tôi', v.category, v.channel, v.title, v.body, now() - v.ago * interval '1 minute'
    from (values
      ('c0a80000-0000-4000-8000-000000000001', 'review', 'company', 'Người sếp tệ nhất bạn từng gặp là người thế nào?',
       E'Sếp hay quát trước mặt mọi người? Sếp nhắn tin lúc 11 giờ đêm? Hay sếp hứa tăng lương rồi quên luôn?\n\nKể ở bình luận nhé. Chỉ nói chuyện, đừng ghi tên thật hay số điện thoại của ai.', 1),
      ('c0a80000-0000-4000-8000-000000000002', 'review', 'pay', 'Tết này công ty bạn thưởng bao nhiêu?',
       E'Tháng lương 13, tiền mặt, giỏ quà, hay chỉ một lời chúc?\n\nViết theo kiểu: ngành gì, làm được bao lâu, thưởng bao nhiêu. Người sau nhìn vào là biết chỗ nào đáng ở lại.', 2),
      ('c0a80000-0000-4000-8000-000000000003', 'question', 'talk', 'Công ty rủ đi nhậu mà không muốn đi, bạn từ chối kiểu gì?',
       E'Con ốm, đau bụng, nhà có việc… lý do nào dùng được nhiều lần nhất?\n\nAi có cách từ chối mà sếp vẫn vui thì chỉ mọi người với.', 3),
      ('c0a80000-0000-4000-8000-000000000004', 'review', 'pay', 'Tự tính tiền tăng ca: 150%, 200%, 300%',
       E'Theo Điều 98 Bộ luật Lao động 2019, tiền làm thêm giờ ít nhất phải bằng:\n\n• Ngày thường: 150%\n• Ngày nghỉ hằng tuần: 200%\n• Ngày lễ, Tết: 300% (chưa kể tiền lương ngày lễ của người hưởng lương ngày)\n• Làm ban đêm: cộng thêm ít nhất 30%\n\nVí dụ lương giờ bình thường 30.000đ, tăng ca 2 tiếng ngày thường: 30.000 × 150% × 2 = 90.000đ.\n\nBạn lấy phiếu lương tháng này ra tính thử xem. Có khớp không?', 4),
      ('c0a80000-0000-4000-8000-000000000005', 'review', 'pay', 'Nhà máy ở Bắc Ninh trả bao nhiêu một ngày? Xem từ tin đang đăng',
       E'Chúng tôi xem 6 tin nhà máy ở Bắc Ninh có ghi lương theo ca 11–12 tiếng, đang đăng trên Việc gần tôi ngày 27/12/2026:\n\n• Ca ngày: từ 310.000đ đến 448.000đ\n• Ca đêm: từ 360.000đ đến 560.000đ\n\nCùng là một ca mà chênh nhau hơn 100.000đ. Trước khi nhận việc, hãy hỏi: số này đã gồm tăng ca chưa, có cơm ca không, trả theo tuần hay theo tháng?\n\nChỗ bạn đang trả bao nhiêu?', 5),
      ('c0a80000-0000-4000-8000-000000000006', 'question', 'quit', 'Nghỉ việc phải báo trước mấy ngày?',
       E'Theo Điều 35 Bộ luật Lao động 2019, người lao động báo trước ít nhất:\n\n• Hợp đồng không thời hạn: 45 ngày\n• Hợp đồng từ 12 đến 36 tháng: 30 ngày\n• Hợp đồng dưới 12 tháng: 3 ngày làm việc\n\nMột số trường hợp được nghỉ mà không cần báo trước, ví dụ không được trả đủ lương hoặc trả không đúng hạn. Một số ngành nghề đặc thù có quy định riêng.\n\nLúc nghỉ bạn báo trước bao lâu? Công ty có làm khó không?', 6),
      ('c0a80000-0000-4000-8000-000000000007', 'question', 'quit', 'Lý do nghỉ việc: bạn nói thật hay nói cho qua?',
       E'Trên đơn ghi "lý do gia đình", thật ra là vì sếp, vì lương, hay vì quá mệt?\n\nỞ đây không ai biết bạn là ai. Lý do thật của bạn là gì?', 7),
      ('c0a80000-0000-4000-8000-000000000008', 'question', 'talk', 'Bữa trưa của bạn hết bao nhiêu tiền?',
       E'Cơm công ty, cơm hộp, bún, hay mang từ nhà đi?\n\nGhi giá và món nhé. Xem ai ăn ngon mà rẻ nhất.', 8)
    ) as v(id, category, channel, title, body, ago)
  on conflict (id) do nothing;
  select count(*) into n from public.community_posts where author_id = admin and id::text like 'c0a80000-0000-4000-8000-%';
  if n <> 8 then raise exception 'community lock: 운영자 글이 8개가 아님(%)', n; end if;
end $$;
