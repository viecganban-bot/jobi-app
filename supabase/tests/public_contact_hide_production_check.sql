-- 읽기 전용 점검(데이터 변경 없음): 비로그인·로그인 역할이 연락처·원문 설명 칸과 번역 짝을 직접 읽지 못하고 정해진 함수만 쓰는지,
-- 지금 공개 중인 공고 전부의 공개 글에 번호·Zalo·담당자 이름이 남지 않는지.
\set ON_ERROR_STOP 1
do $$
declare c text; r text; n int;
begin
  foreach r in array array['anon', 'authenticated'] loop
    foreach c in array array['employer_phone', 'contact_zalo', 'contact_name', 'description', 'description_html'] loop
      if has_column_privilege(r, 'public.local_jobs', c, 'select') then raise exception 'public contact hide: %가 % 칸을 읽음', r, c; end if;
    end loop;
    if has_column_privilege(r, 'public.job_translations', 'pairs', 'select') then raise exception 'public contact hide: %가 번역 짝을 직접 읽음', r; end if;
    if not has_column_privilege(r, 'public.local_jobs', 'title', 'select') then raise exception 'public contact hide: % 공개 칸(title)까지 막힘', r; end if;
    if not (has_function_privilege(r, 'public.public_job_texts(bigint[])', 'execute') and has_function_privilege(r, 'public.public_job_contact(bigint,text)', 'execute') and has_function_privilege(r, 'public.public_job_pairs(bigint,text)', 'execute')) then raise exception 'public contact hide: %가 공개 함수를 못 씀', r; end if;
    if has_function_privilege(r, 'public.public_contact_free_text(text,text)', 'execute') then raise exception 'public contact hide: %가 내부 함수를 실행', r; end if;
  end loop;
  if has_function_privilege('anon', 'public.job_private_fields(bigint[])', 'execute') then raise exception 'public contact hide: 비로그인이 본인·관리자 함수를 실행'; end if;
  if not has_function_privilege('authenticated', 'public.job_private_fields(bigint[])', 'execute') then raise exception 'public contact hide: 로그인 역할이 본인·관리자 함수를 못 씀'; end if;
  select count(*) into n from public.local_jobs j cross join lateral public.public_job_texts(array[j.id::bigint]) t
   where j.active and not j.admin_hidden
     and (regexp_replace(coalesce(t.description, '') || coalesce(t.description_html, ''), '\D', '', 'g') ~ coalesce(nullif(right(regexp_replace(coalesce(j.employer_phone, ''), '\D', '', 'g'), 9), ''), '^$impossible')
       or coalesce(t.description, '') ~ '(?<![0-9.,])(?:\+?84|0)[\s.\-–]?[1-9](?:[\s.\-–]?[0-9]){7,9}(?![0-9])');
  if n <> 0 then raise exception 'public contact hide: 공개 글에 번호가 남은 공고 %건', n; end if;
end $$;
select 'PASS: public_contact_hide production check' as result;
