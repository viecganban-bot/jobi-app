-- 로컬 폐기용 PostgreSQL 전용(운영 접근 없음): 실제 PostgreSQL에서 최신 공고 우선 판정이 공개 순서대로 동작하는지(JoyThai 사례).
-- 사례 전부는 supabase/tests/job_duplicate_check.pglite.test.mjs(occupation-publication-check).
\set ON_ERROR_STOP 1
do $t$
declare r text; a boolean; s text; o bigint;
begin
  insert into public.local_jobs(id, title, company, occupation_code, occupation_roles, created_at, active)
  values (9100001, 'Tuyển nhân viên', 'JOY THÁI', '5131',
          '[{"code":"5131","role":"NHÂN VIÊN PHỤC VỤ"},{"code":"5120","role":"Bếp phụ"}]', timestamptz '2026-12-01 10:00+07', true);
  insert into public.job_work_locations(id, job_id, lat, lng, point_kind) values (9100001, 9100001, 21.1752386, 106.0643009, 'exact');
  perform public.job_identity_attach(9100001, 'joythai', 'nha_hang', 'am_thuc_do_uong', '100 huyen quang', 'n', '{}'::text[]);
  insert into public.local_jobs(id, title, company, occupation_code, occupation_roles, created_at, active)
  values (9100002, 'Tuyển bếp', 'JOYTHAI', '5120', '[{"code":"5120","role":"bếp  phụ"}]', timestamptz '2026-12-18 10:00+07', false);
  insert into public.job_work_locations(id, job_id, lat, lng, point_kind) values (9100002, 9100002, 21.17526, 106.06430, 'exact');
  perform public.job_identity_attach(9100002, 'joythai', 'nha_hang', 'am_thuc_do_uong', '100 huyen quang', 'n', '{}'::text[]);
  r := public.job_duplicate_check(9100002);
  if r not like 'replaces:9100001:%' then raise exception 'latest posting local: 판정 %', r; end if;
  select active into a from public.local_jobs where id = 9100001;
  if not a then raise exception 'latest posting local: 새 공고 공개 전에 기존 공고가 내려감'; end if;
  update public.local_jobs set active = true where id = 9100002;
  select active, duplicate_status, duplicate_of into a, s, o from public.local_jobs where id = 9100001;
  if a or s <> 'duplicate' or o <> 9100002 then raise exception 'latest posting local: 기존 공고 교체 안 됨 % % %', a, s, o; end if;
  -- 관리자 '신규 유지'는 게시판(suspect) 공고에만
  begin
    perform public.job_duplicate_decide(9100002, 'keep_new');
    raise exception 'latest posting local: 게시판 밖 공고에 결정이 들어감';
  exception when others then
    if sqlerrm not like '%중복 의심 공고가 아님%' then raise; end if;
  end;
  -- JoyThai 실제 예전 공고 구조(#5342: 2026-11-03 등록, 회사 코드 붙이기 기록 = 지점 값 빈 칸, 대표 코드 5131 하나·직무 목록 없음)
  --  → 새 글(주방만, 5자리 51200)은 new로 통과하지 않고 관리자 확인(suspect), 신규 유지면 공개되는 순간 예전 공고 비공개
  insert into public.local_jobs(id, title, company, occupation_code, created_at, active)
  values (9100003, 'Tuyển nhân viên', 'JOY THÁI', '5131', timestamptz '2026-11-03 09:00+07', true);
  insert into public.job_work_locations(id, job_id, lat, lng, point_kind) values (9100003, 9100003, 21.3, 106.3, 'exact');
  perform public.job_identity_attach(9100003, 'joythaiold', 'nha_hang', 'am_thuc_do_uong', '', 'n', '{}'::text[]);
  insert into public.local_jobs(id, title, company, occupation_code, occupation_roles, created_at, active)
  values (9100004, 'Tuyển bếp', 'JOYTHAI', '51200', '[{"code":"51200","role":"Bếp phụ"}]', timestamptz '2026-12-18 10:00+07', false);
  insert into public.job_work_locations(id, job_id, lat, lng, point_kind) values (9100004, 9100004, 21.30002, 106.3, 'exact');
  perform public.job_identity_attach(9100004, 'joythaiold', 'nha_hang', 'am_thuc_do_uong', '100 huyen quang', 'n', '{}'::text[]);
  r := public.job_duplicate_check(9100004);
  if r <> 'suspect:9100003:job_and_location_unclear' then raise exception 'latest posting local: 예전 공고 구조 판정 %', r; end if;
  select active into a from public.local_jobs where id = 9100003;
  if not a then raise exception 'latest posting local: 관리자 결정 전에 예전 공고가 내려감'; end if;
  r := public.job_duplicate_decide(9100004, 'keep_new');
  select active, duplicate_status, duplicate_of into a, s, o from public.local_jobs where id = 9100003;
  if r = 'replaces' and (a or s <> 'duplicate' or o <> 9100004) then raise exception 'latest posting local: 신규 유지 뒤 예전 공고 % % %', a, s, o; end if;
  if r = 'replaces_pending' and not a then raise exception 'latest posting local: 신규가 공개되지 않았는데 예전 공고가 내려감'; end if;
  if r not in ('replaces', 'replaces_pending') then raise exception 'latest posting local: 신규 유지 결과 %', r; end if;
  delete from public.job_work_locations where job_id in (9100001, 9100002, 9100003, 9100004);
  update public.local_jobs set company_id = null, company_branch_id = null where id in (9100001, 9100002, 9100003, 9100004);
  delete from public.local_jobs where id in (9100001, 9100002, 9100003, 9100004);
end $t$;
select 'PASS: latest_posting_dedupe local' as result;
