-- 시험 DB 전용 확인(폐기용): 비로그인·로그인 모두 연락처 칸을 직접 못 읽고, 공개 행의 연락처 뺀 글과 누른 연락처 하나만 함수로 받는다.
\set ON_ERROR_STOP 1
do $$
declare d text; n int; r text; c text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    foreach c in array array['employer_phone', 'contact_zalo', 'contact_name', 'description', 'description_html'] loop
      if has_column_privilege(r, 'public.local_jobs', c, 'select') then raise exception '%가 % 칸을 읽음', r, c; end if;
    end loop;
    if not has_column_privilege(r, 'public.local_jobs', 'title', 'select') then raise exception '% 공개 칸(title)까지 막힘', r; end if;
  end loop;
  select count(*) into n from public.public_job_texts(array[990001, 990002, 990003]::bigint[]);
  if n <> 1 then raise exception 'public_job_texts가 비공개 행을 줌: %', n; end if;
  select description into d from public.public_job_texts(array[990001]::bigint[]);
  if d is distinct from 'Làm ca ngày' then raise exception '연락 줄이 남았거나 다른 글이 빠짐: %', d; end if;
  if not (select has_contact and has_phone from public.public_job_texts(array[990001]::bigint[])) then raise exception '연락 가능 여부 틀림'; end if;
  if public.public_job_contact(990002, 'phone') is not null then raise exception '숨긴 공고 연락처를 줌'; end if;
  if public.public_job_contact(990001, 'phone') is distinct from '0912 345 678' then raise exception '공개 공고 연락처 누락'; end if;
  select count(*) into n from public.job_private_fields(array[990001]::bigint[]);
  if n <> 0 then raise exception '본인·관리자가 아닌데 원래 칸을 줌'; end if;
end $$;
delete from public.local_jobs where id in (990001, 990002, 990003);
select 'PASS: public_contact_hide local check' as result;
