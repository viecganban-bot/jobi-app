-- 대표 2026-12-23 지시 5: 같은 글의 세 근무지가 모두 Quế Võ 3 공장 한 곳에 핀이 찍힌 공고 중 #8252(KCN Tiên Sơn)·#8253(공단 이름 없음)을 비공개로.
-- 근거: 고친 판정(#1772)으로 보관 원문을 저장 없이 다시 판정 → Quế Võ 3만 핀 유지, 나머지 둘은 위치 확정 못 함(사람 확인 보류).
-- 관리자 화면의 숨김과 같은 칸(admin_hidden)만 바꾼다: 삭제·좌표 변경 없음, 관리자 화면에서 다시 공개할 수 있다. #8251은 그대로.
do $$
declare found int; done int;
begin
  select count(*) into found from public.local_jobs where id in (8252, 8253);
  if found = 0 then raise notice 'hide_wrong_park_pins: 대상 공고 없음(시험 DB)'; return; end if;
  update public.local_jobs set admin_hidden = true
   where ((id = 8252 and location like 'KCN Tiên Sơn%') or (id = 8253 and location like 'KCN KCN%')) and company ilike '%ADTEK%';
  get diagnostics done = row_count;
  if done <> 2 then raise exception 'hide_wrong_park_pins: 대상 공고가 승인한 내용과 다름(% / 2)', done; end if;
end $$;
