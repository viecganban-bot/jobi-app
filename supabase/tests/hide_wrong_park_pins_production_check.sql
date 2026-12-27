-- 읽기 전용 점검(데이터 변경 없음): 두 공고가 잘못된 자리(Quế Võ 3 공장)에 핀이 찍힌 채 공개되어 있지 않다. 위치를 바로잡아 다시 공개하는 것은 막지 않는다.
\set ON_ERROR_STOP 1
do $$
begin
  if exists (select 1 from public.local_jobs j join public.job_work_locations w on w.job_id = j.id
             where j.id in (8252, 8253) and j.active and not coalesce(j.admin_hidden, false)
               and abs(w.lat - 21.151771) < 0.0005 and abs(w.lng - 106.178016) < 0.0005) then
    raise exception 'hide_wrong_park_pins: 잘못된 핀으로 공개 중'; end if;
end $$;
select 'PASS: hide_wrong_park_pins production check' as result;
