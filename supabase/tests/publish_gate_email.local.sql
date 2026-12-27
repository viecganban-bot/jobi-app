-- 20261130100000_publish_gate_email.sql 실제 PostgreSQL 시험(폐기용 DB)
do $test$
begin
  -- ① 이메일만 있는 수집 공고(원문에 이메일, 근무지 있음)는 연락처 기준을 충족하고 공개 요청을 유지한다
  insert into public.local_jobs (id, origin, title, location, description, active)
  values (9211, 'crawler', 'A', 'KCN Yên Phong', '[source:facebook] Gửi hồ sơ về tuyendung@congty-abc.com.vn', true);
  if (select publish_gate_reason <> 'ok' or not active from public.local_jobs where id = 9211) then raise exception '① 이메일 있는 수집 공고가 연락처 없음 처리됨'; end if;
  -- ② source_text에만 있는 이메일도 인정
  insert into public.local_jobs (id, origin, title, location, source_text, active) values (9212, 'crawler', 'B', 'Bắc Ninh', 'HR: Lan.Nguyen+job@Cong-Ty.vn', true);
  if (select publish_gate_reason <> 'ok' from public.local_jobs where id = 9212) then raise exception '② source_text 이메일 미인정'; end if;
  -- ③ 이메일 모양이 아닌 글자는 연락처가 아니다
  insert into public.local_jobs (id, origin, title, location, description, active) values (9213, 'crawler', 'C', 'Bắc Ninh', 'liên hệ abc@ hoặc @xyz.com hoặc a@b', true);
  if (select publish_gate_reason <> 'no_application_path' or active from public.local_jobs where id = 9213) then raise exception '③ 이메일 아닌 글자가 연락처로 인정됨'; end if;
  -- ④ 전화·Zalo 기준은 그대로(8자리 미만 + 이메일 없음 → 연락처 없음, 8자리 이상 → ok)
  insert into public.local_jobs (id, origin, title, location, employer_phone, active) values (9214, 'crawler', 'D', 'Bắc Ninh', '0912', true);
  if (select publish_gate_reason <> 'no_application_path' or active from public.local_jobs where id = 9214) then raise exception '④ 짧은 번호가 연락처로 인정됨'; end if;
  insert into public.local_jobs (id, origin, title, location, employer_phone, active) values (9215, 'crawler', 'E', 'Bắc Ninh', '0877 880 756', true);
  if (select publish_gate_reason <> 'ok' from public.local_jobs where id = 9215) then raise exception '④ 전화 8자리 이상이 인정되지 않음'; end if;
  -- ⑤ 근무지 없음은 이메일이 있어도 그대로 막는다
  insert into public.local_jobs (id, origin, title, description, active) values (9216, 'crawler', 'F', 'tuyendung@congty-abc.com.vn', true);
  if (select publish_gate_reason <> 'no_address_text' or active from public.local_jobs where id = 9216) then raise exception '⑤ 근무지 없는 공고가 이메일로 공개됨'; end if;
  delete from public.local_jobs where id between 9211 and 9216;
  raise notice 'publish_gate_email local test: 6개 경우 통과';
end $test$;
