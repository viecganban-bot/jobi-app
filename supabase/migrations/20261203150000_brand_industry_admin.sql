-- 2026-12-04 Lee 지시: ① 유아용품을 28번째 독립 업종으로 추가 ② 관리자 화면에서 전체 업종을 직접 선택·관리(읽기 전용 표시에 그치지 않음).
-- 변경 세 가지(표·행·기존 분류 허용 목록은 그대로, 기존 브랜드 재분류 0건):
--  1) job_brands_industry_check 허용 값에 'baby_products'(유아용품)를 더한다(27 → 28). 기존 값은 모두 유지.
--  2) admin_upsert_brand에 p_industry(업종)를 더한다. 비우면 생성 때는 category와 같은 값, 수정 때는 기존 업종 유지.
--     category(기존 7분류, NOT NULL·CHECK 그대로)는 화면이 업종별 '상위 묶음'(src/data/brandIndustries.ts family)을 넘긴다. 별칭 금지어·감사 기록·권한(관리자만)은 그대로.
--  3) 예전 본문의 별칭 저장 문장이 변수 a와 열 이름 a가 겹쳐 'column reference "a" is ambiguous' 오류가 나던 것을 고친다(시험 DB에서 예전 함수로 재현, 별칭 열 이름만 alias_text로).
begin;
do $pre$
begin
  if to_regprocedure('public.admin_upsert_brand(bigint,text,text,text,text,text,text,boolean,boolean,text[],text[])') is null then
    raise exception 'brand industry admin: 기존 admin_upsert_brand(11개 인자)가 없음';
  end if;
  if to_regprocedure('public.admin_upsert_brand(bigint,text,text,text,text,text,text,boolean,boolean,text[],text[],text)') is not null then
    raise exception 'brand industry admin: 이미 적용됨';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_brands' and column_name = 'industry') then
    raise exception 'brand industry admin: industry 칸이 없음(20261203140000 먼저)';
  end if;
end $pre$;

alter table public.job_brands drop constraint job_brands_industry_check;
alter table public.job_brands add constraint job_brands_industry_check check (industry is null or industry in (
  'restaurant','fastfood','cafe','bakery','convenience','retail','delivery','mart','department_mall','fashion','cosmetics','electronics','furniture',
  'books_stationery','pharmacy','logistics','cinema','hotel_resort','theme_park','fitness_sports','education','auto_service','beauty_salon','medical',
  'finance','security','dessert','baby_products'));

-- 인자가 하나 늘어 새 함수가 따로 생기면 이름이 같은 두 함수가 남아 호출이 모호해진다 → 예전 11개 인자 함수를 지우고 새로 만든다(본문은 같은 규칙 + 업종).
drop function public.admin_upsert_brand(bigint, text, text, text, text, text, text, boolean, boolean, text[], text[]);

create function public.admin_upsert_brand(
  p_id bigint,
  p_name text,
  p_slug text,
  p_category text,
  p_domain text,
  p_initial text,
  p_color text,
  p_active boolean,
  p_featured boolean,
  p_aliases text[],
  p_clear_candidate_keys text[] default null,
  p_industry text default null
) returns public.job_brands
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  caller uuid := public.require_admin();
  result public.job_brands;
  -- 2026-09-10 사용자 지시: 짧고 범용적인 단독 alias는 브랜드 오탐 위험이 커 등록 자체를 막는다(이전 본문과 같은 목록).
  denylist text[] := array[
    'gsm','sm','coffee','cafe','food','mart','group','express','care',
    'plus','tech','shop','store','vietnam','viet nam','jsc','tnhh',
    'company','co','ltd','co ltd'
  ];
  a text;
  na text;
  ind text := nullif(btrim(p_industry), '');
begin
  if p_aliases is null or array_length(p_aliases, 1) is null then
    raise exception 'at least one alias is required';
  end if;

  foreach a in array p_aliases loop
    na := lower(trim(regexp_replace(a, '\s+', ' ', 'g')));
    if na = '' then
      raise exception 'alias must not be empty';
    end if;
    if char_length(na) < 3 then
      raise exception 'alias "%" is too short to register safely', a;
    end if;
    if na = any(denylist) then
      raise exception 'alias "%" is too generic to register alone', a;
    end if;
  end loop;

  if p_id is null then
    insert into public.job_brands (name, slug, category, industry, domain, initial, color, active, featured)
    values (p_name, p_slug, p_category, coalesce(ind, p_category), nullif(p_domain, ''), p_initial, p_color,
      coalesce(p_active, true), coalesce(p_featured, false))
    returning * into result;
  else
    update public.job_brands set
      name = p_name,
      slug = p_slug,
      category = p_category,
      industry = coalesce(ind, industry),
      domain = nullif(p_domain, ''),
      initial = p_initial,
      color = p_color,
      active = coalesce(p_active, active),
      featured = coalesce(p_featured, featured),
      updated_at = now()
    where id = p_id
    returning * into result;
    if result.id is null then raise exception 'brand not found'; end if;
  end if;

  delete from public.job_brand_aliases where brand_id = result.id;
  insert into public.job_brand_aliases (brand_id, alias, is_primary)
  select result.id, t.alias_text, (t.ord = 1)
  from unnest(p_aliases) with ordinality as t(alias_text, ord);

  if p_clear_candidate_keys is not null then
    delete from public.job_brand_candidate_dismissals
    where company_key = any (p_clear_candidate_keys);
  end if;

  insert into public.admin_audit_logs (admin_user_id, action, target_type, target_id, metadata)
  values (
    caller,
    case when p_id is null then 'brand.create' else 'brand.update' end,
    'brand',
    result.id::text,
    jsonb_build_object('name', p_name, 'slug', p_slug, 'aliases', p_aliases, 'active', result.active, 'featured', result.featured, 'industry', result.industry)
  );

  return result;
end;
$function$;

revoke execute on function public.admin_upsert_brand(bigint, text, text, text, text, text, text, boolean, boolean, text[], text[], text) from public, anon;
grant execute on function public.admin_upsert_brand(bigint, text, text, text, text, text, text, boolean, boolean, text[], text[], text) to authenticated;

do $post$
begin
  if to_regprocedure('public.admin_upsert_brand(bigint,text,text,text,text,text,text,boolean,boolean,text[],text[])') is not null then
    raise exception 'brand industry admin: 예전 11개 인자 함수가 남아 있음';
  end if;
  if has_function_privilege('anon', 'public.admin_upsert_brand(bigint,text,text,text,text,text,text,boolean,boolean,text[],text[],text)', 'execute') then
    raise exception 'brand industry admin: anon 실행 권한이 남아 있음';
  end if;
end $post$;
commit;
