-- 읽기 전용 점검(데이터 변경 없음): 결정한 11건이 중복 의심에 남아 있지 않고, 신규 유지 공고와 그 기존 공고가 같이 공개되어 있지 않다.
\set ON_ERROR_STOP 1
do $$
begin
  if exists (select 1 from public.local_jobs where id in (8475, 8476, 8407, 8387, 8450, 8496, 8473, 8474, 7802, 8279, 8408) and duplicate_status = 'suspect') then
    raise exception 'duplicate_decisions: 결정되지 않은 공고가 남음'; end if;
  if exists (select 1 from public.local_jobs n join public.local_jobs o on o.id = n.duplicate_of
             where n.id in (8475, 8476, 8407, 8387, 8450, 8496) and n.duplicate_reason like '%:admin_keep_new' and n.active and o.active) then
    raise exception 'duplicate_decisions: 신규와 기존이 함께 공개됨'; end if;
end $$;
select 'PASS: duplicate_decisions production check' as result;
