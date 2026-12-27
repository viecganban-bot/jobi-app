-- 운영 점검(읽기 전용): 공고 번역 표(대표 2026-12-15). 표·모양 검사·행 보안·공개 조회 정책이 있고, 공개 역할은 4칸 읽기만 하며 쓰지 못한다. 데이터는 읽지 않는다.
do $check$
begin
  if to_regclass('public.job_translations') is null then raise exception '번역 표 없음'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.job_translations'::regclass) then raise exception '번역 표 행 보안 꺼짐'; end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'job_translations' and policyname = 'job_translations_public_select' and cmd = 'SELECT'
                 and qual like '%local_job_is_visible%') then raise exception '번역 공개 조회 정책 없음'; end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'job_translations') <> 1 then raise exception '번역 표 정책이 하나가 아님'; end if;
  -- 번역 짝(pairs)은 공개 함수 public_job_pairs로만 준다(대표 2026-12-22, 20261221160000_public_contact_hide — 직접 조회 회수는 public_contact_hide_production_check가 확인).
  if not has_column_privilege('anon', 'public.job_translations', 'title', 'select') then raise exception '번역 공개 조회 안 됨'; end if;
  if has_column_privilege('anon', 'public.job_translations', 'source_hash', 'select') then raise exception '지문 칸이 공개됨'; end if;
  if has_table_privilege('anon', 'public.job_translations', 'insert') or has_table_privilege('anon', 'public.job_translations', 'update') or has_table_privilege('anon', 'public.job_translations', 'delete')
     or has_table_privilege('authenticated', 'public.job_translations', 'insert') or has_table_privilege('authenticated', 'public.job_translations', 'update') or has_table_privilege('authenticated', 'public.job_translations', 'delete')
    then raise exception '공개 역할이 번역을 고칠 수 있음'; end if;
  raise notice 'job_translations production check passed';
end $check$;
