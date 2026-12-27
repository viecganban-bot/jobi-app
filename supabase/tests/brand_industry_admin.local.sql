-- 적용 후(시험 DB 전용): 유아용품 업종 허용·기존 값 유지, 관리자 함수가 업종을 받고(생성=기본 category와 같은 값, 수정=비우면 유지), 예전 함수는 없고, 별칭 규칙·기존 브랜드는 그대로.
do $t$
declare r public.job_brands; before_n int; bad boolean := false;
begin
  select count(*) into before_n from public.job_brands where industry is distinct from category;
  if before_n <> 0 then raise exception '기존 브랜드 % 건의 업종이 기존 분류와 다름(재분류 발생)', before_n; end if;

  -- 새 업종 생성: category는 상위 묶음(retail), industry는 유아용품.
  r := public.admin_upsert_brand(null, '시험 유아 브랜드', 'ci-baby-brand', 'retail', '', 'T', '#000', true, false, array['Ci Baby Brand'], null, 'baby_products');
  if r.industry <> 'baby_products' or r.category <> 'retail' then raise exception '새 업종 생성 값이 다름: %/%', r.industry, r.category; end if;

  -- 업종을 비우고 생성하면 category와 같은 값(예전 호출과 같은 동작).
  r := public.admin_upsert_brand(null, '시험 카페 브랜드', 'ci-cafe-brand', 'cafe', '', 'T', '#000', true, false, array['Ci Cafe Brand'], null);
  if r.industry <> 'cafe' then raise exception '업종을 비운 생성은 category와 같아야 함: %', r.industry; end if;

  -- 수정에서 업종을 비우면 기존 업종 유지(관리자 켜기·끄기가 업종을 지우지 않는다).
  r := public.admin_upsert_brand((select id from public.job_brands where slug = 'ci-baby-brand'), '시험 유아 브랜드', 'ci-baby-brand', 'retail', '', 'T', '#000', false, false, array['Ci Baby Brand']);
  if r.industry <> 'baby_products' or r.active then raise exception '수정에서 업종이 바뀌었거나 끄기가 안 됨: %/%', r.industry, r.active; end if;

  -- 수정에서 업종을 주면 바뀐다.
  r := public.admin_upsert_brand(r.id, '시험 유아 브랜드', 'ci-baby-brand', 'retail', '', 'T', '#000', true, false, array['Ci Baby Brand'], null, 'pharmacy');
  if r.industry <> 'pharmacy' then raise exception '업종 변경 안 됨: %', r.industry; end if;

  -- 허용 밖 업종·기존 분류 밖 category는 거부.
  begin
    perform public.admin_upsert_brand(null, '시험 잘못된 업종', 'ci-bad-industry', 'retail', '', 'T', '#000', true, false, array['Ci Bad Industry'], null, 'factory');
    bad := true;
  exception when check_violation then null; end;
  if bad then raise exception '허용 밖 업종이 들어감'; end if;
  begin
    perform public.admin_upsert_brand(null, '시험 잘못된 분류', 'ci-bad-category', 'baby_products', '', 'T', '#000', true, false, array['Ci Bad Category'], null, 'baby_products');
    bad := true;
  exception when check_violation then null; end;
  if bad then raise exception 'category 허용 목록이 넓어짐(7분류 그대로여야 함)'; end if;

  -- 별칭 금지어는 그대로.
  begin
    perform public.admin_upsert_brand(null, '시험 금지 별칭', 'ci-denylist', 'retail', '', 'T', '#000', true, false, array['Coffee'], null, 'pharmacy');
    bad := true;
  exception when others then if sqlerrm not like '%too generic%' then raise; end if; end;
  if bad then raise exception '별칭 금지어 규칙이 사라짐'; end if;

  -- 감사 기록에 업종이 남는다.
  if not exists (select 1 from public.admin_audit_logs where action = 'brand.create' and metadata->>'industry' = 'baby_products') then
    raise exception '감사 기록에 업종 없음';
  end if;

  delete from public.job_brand_aliases where brand_id in (select id from public.job_brands where slug like 'ci-%');
  delete from public.job_brands where slug like 'ci-%';
end $t$;
\i supabase/tests/brand_industry_admin_production_check.sql
