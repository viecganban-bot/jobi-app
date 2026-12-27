-- 공개 응답의 연락처 노출 차단(대표 2026-12-21 「중대한 장애로 처리」, 12-22 「화면에서만 숨기는 방식은 안 돼·버튼을 누른 뒤에만」, #1681).
-- 운영 확인: 비로그인 공개 조회와 SSR 페이지 소스(__INITIAL_STATE__)에 공개 공고 전부의 employer_phone·contact_zalo·contact_name과
--   전화번호가 든 원문 description이 실렸고, 번역 표(job_translations.pairs)에 담당자 이름이 남았다.
-- ① anon·authenticated의 local_jobs 칸 조회 권한에서 employer_phone·contact_zalo·contact_name·description·description_html을 뺀다(가입만 하면 읽던 길도 막음).
-- ② 공개 글: public_job_texts(공고 번호 묶음) — 공개 행만. 번호가 든 문장은 통째로 빼고 연락 문장의 담당자 이름을 지운 설명, 전화·연락 가능 여부만.
-- ③ 연락 버튼: public_job_contact(공고 하나, 종류 하나) — 버튼을 누른 순간 그 값 하나만.
-- ④ 번역: public_job_pairs(공고 하나, 언어) — 공개 글에 없는 줄(번호·담당자가 있던 줄)의 짝을 뺀 번역. pairs 직접 조회는 막는다.
-- ⑤ 기업 본인·관리자: job_private_fields(공고 번호 묶음) — 자기 공고이거나 관리자일 때만 원래 칸.
do $pre$
begin
  if to_regclass('public.local_jobs') is null or to_regclass('public.job_translations') is null or to_regprocedure('public.is_admin()') is null then
    raise exception 'public contact hide: 필요한 표·함수 없음';
  end if;
  if to_regprocedure('public.public_job_texts(bigint[])') is not null then raise exception 'public contact hide: 이미 적용됨'; end if;
end $pre$;

create function public.public_contact_free_text(p text, p_name text default null) returns text
language plpgsql immutable set search_path = pg_catalog as $$
declare
  phone constant text := '(?<![0-9.,])(?:\+?84|0)[\s.\-–]?[1-9](?:[\s.\-–]?[0-9]){7,9}(?![0-9])';
  email constant text := '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+';
  cue constant text := '(?:zalo|inbox|ibox|\mib\M|liên hệ|lien he|LIÊN HỆ|\mlh\M|gặp|hotline|sđt|SĐT|sdt)';
  name constant text := '[A-ZĐÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ][^\s()\[\].,:;/|–—-]*';
  words constant text[] := array['hotline','zalo','sdt','so','dien','thoai','lien','he','lh','goi','call','phone','tel','hoac','va','ung','tuyen','inbox','ibox','ib','ngay','qua','tai','thong','tin','hr','mr','ms','mrs','anh','chi','em','minh','gap'];
  person text := normalize(btrim(coalesce(p_name, '')), NFC);
  person_re text; person_wide boolean;
  src text; n text; seg text; kept text; mail text; folded text;
  out text[] := '{}';
begin
  if p is null then return null; end if;
  -- 담당자 칸에 이름이 아닌 말이 든 경우(예: 'ỨNG TUYỂN')는 이름으로 쓰지 않는다
  if length(person) < 2 or person ~* '(?:tuyển|TUYỂN|liên hệ|LIÊN HỆ|nhân sự|NHÂN SỰ|phòng|PHÒNG|công ty|CÔNG TY)' then person := ''; end if;
  -- 이름 대조는 낱말 단위. 한 낱말 이름(Dương·Hoàng)은 지명·회사 이름과 겹쳐 연락 줄에서만 지운다
  person_re := '(?<![a-zA-ZÀ-ỹđĐ])' || regexp_replace(person, '([^[:alnum:][:space:]])', '\\\1', 'g') || '(?![a-zA-ZÀ-ỹđĐ])';
  person_wide := person ~ '\s';
  foreach src in array string_to_array(p, E'\n') loop
    n := normalize(src, NFC);
    if n !~ phone and n !~* cue and not (person_wide and n ~* person_re) then out := out || src; continue; end if;
    kept := n;
    if n ~ phone then
      -- 번호가 든 문장만 뺀다(짧은 연락 줄은 통째로 빠지고, 한 줄에 다 적은 공고는 다른 문장이 남는다). 그 문장의 이메일은 남긴다(이메일 지원 단추).
      kept := '';
      foreach seg in array regexp_split_to_array(n, '(?<=[a-zà-ỹđ0-9)][.!?])(?<!\m(?:Mr|Ms|Mrs|Hr|Tp|Dr)\.)\s+(?=[A-ZĐÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ•*+-])') loop
        if seg !~ phone then kept := btrim(kept || ' ' || seg);
        else
          mail := substring(seg from email);
          if mail is not null then kept := btrim(kept || ' Email: ' || mail); end if;
        end if;
      end loop;
    end if;
    if kept <> '' then
      seg := kept;
      if kept ~* cue then
        kept := regexp_replace(kept, '[(\[]\s*(?:(?:Zalo|HR|Hr|Mr|Ms|Mrs|Miss|Anh|Chị|anh|chị|em)\.?\s*)*' || name || '(?:\s+' || name || '){0,3}\s*[)\]]', ' ', 'g');
        kept := regexp_replace(kept, '\m(?:Mr|Ms|Mrs|Miss|Anh|Chị|Cô|Chú|anh|chị|cô|chú)\M\.?\s*' || name || '(?:\s+' || name || '){0,3}', ' ', 'g');
      end if;
      if person <> '' and (person_wide or n ~* cue or n ~ phone) then kept := regexp_replace(kept, person_re, ' ', 'gi'); end if;
      if kept <> seg then
        kept := btrim(regexp_replace(regexp_replace(kept, '\s{2,}', ' ', 'g'), '[\s—–\-:|/,]+$', ''));
        folded := lower(regexp_replace(replace(replace(normalize(kept, NFD), 'đ', 'd'), 'Đ', 'd'), '[\u0300-\u036f]', '', 'g'));
        if not exists (select 1 from regexp_split_to_table(folded, '[^a-z]+') w where w <> '' and w <> all (words)) then kept := ''; end if;
      end if;
    end if;
    if kept <> '' then out := out || case when kept = n then src else kept end; end if;
  end loop;
  return array_to_string(out, E'\n');
end $$;
comment on function public.public_contact_free_text(text, text) is '공개 응답용: 번호가 든 문장을 빼고 연락 문장의 담당자 이름을 지운 글. 대표 2026-12-21·12-22.';

create function public.public_job_texts(p_ids bigint[])
returns table (id bigint, description text, description_html text, has_phone boolean, has_contact boolean)
language plpgsql stable security definer set search_path = pg_catalog, public as $$
begin
  if p_ids is null or cardinality(p_ids) > 1000 then raise exception 'public_job_texts: 공고 번호는 1~1000개' using errcode = 'check_violation'; end if;
  return query
    select j.id::bigint, public.public_contact_free_text(j.description, j.contact_name), public.public_contact_free_text(j.description_html, j.contact_name),
           coalesce(btrim(j.employer_phone), '') <> '', coalesce(btrim(j.employer_phone), '') <> '' or coalesce(btrim(j.contact_zalo), '') <> ''
      from public.local_jobs j
     where j.id = any (p_ids) and j.active = true and j.admin_hidden = false;
end $$;
comment on function public.public_job_texts(bigint[]) is '공개 공고의 번호·담당자 지운 설명과 연락 가능 여부(대표 2026-12-21). 비공개 행은 주지 않는다.';

create function public.public_job_contact(p_id bigint, p_kind text) returns text
language sql stable security definer set search_path = pg_catalog, public as $$
  select case p_kind when 'phone' then nullif(btrim(j.employer_phone), '')
                     when 'zalo' then coalesce(nullif(btrim(j.contact_zalo), ''), nullif(btrim(j.employer_phone), '')) end
    from public.local_jobs j
   where j.id = p_id and j.active = true and j.admin_hidden = false
$$;
comment on function public.public_job_contact(bigint, text) is '연락 버튼을 누른 순간 공개 공고 하나의 전화(phone) 또는 Zalo(zalo) 하나(대표 2026-12-22).';

create function public.public_job_pairs(p_id bigint, p_lang text) returns jsonb
language sql stable security definer set search_path = pg_catalog, public as $$
  with j as (
    select t.pairs, regexp_replace(normalize(coalesce(l.description, ''), NFC), '[^a-zA-ZÀ-ỹđĐ]', '', 'g') as raw,
           regexp_replace(normalize(coalesce(public.public_contact_free_text(l.description, l.contact_name), ''), NFC), '[^a-zA-ZÀ-ỹđĐ]', '', 'g') as pub
      from public.local_jobs l join public.job_translations t on t.job_id = l.id and t.lang = p_lang
     where l.id = p_id and l.active = true and l.admin_hidden = false
  )
  select coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(j.pairs) e,
           lateral (select regexp_replace(normalize(e.key, NFC), '[^a-zA-ZÀ-ỹđĐ]', '', 'g') as k) x
          where not (x.k <> '' and position(x.k in j.raw) > 0 and position(x.k in j.pub) = 0)
            and public.public_contact_free_text(e.key) = e.key), '{}'::jsonb)
    from j
$$;
comment on function public.public_job_pairs(bigint, text) is '공개 공고 하나의 번역 짝 — 공개 글에서 빠진 줄(번호·담당자)의 짝은 뺀다(대표 2026-12-22).';

create function public.job_private_fields(p_ids bigint[])
returns table (id bigint, employer_phone text, contact_zalo text, contact_name text, description text, description_html text)
language plpgsql stable security definer set search_path = pg_catalog, public as $$
begin
  if p_ids is null or cardinality(p_ids) > 1000 then raise exception 'job_private_fields: 공고 번호는 1~1000개' using errcode = 'check_violation'; end if;
  return query
    select j.id::bigint, j.employer_phone::text, j.contact_zalo::text, j.contact_name::text, j.description::text, j.description_html::text
      from public.local_jobs j
     where j.id = any (p_ids) and auth.uid() is not null and (j.employer_id = auth.uid() or public.is_admin());
end $$;
comment on function public.job_private_fields(bigint[]) is '기업 본인 공고 또는 관리자에게만 연락처·원문 설명(대표 2026-12-22). 그 밖에는 0행.';

revoke all on function public.public_contact_free_text(text, text) from public, anon, authenticated;
revoke all on function public.public_job_texts(bigint[]) from public;
revoke all on function public.public_job_contact(bigint, text) from public;
revoke all on function public.public_job_pairs(bigint, text) from public;
revoke all on function public.job_private_fields(bigint[]) from public, anon;
grant execute on function public.public_job_texts(bigint[]) to anon, authenticated;
grant execute on function public.public_job_contact(bigint, text) to anon, authenticated;
grant execute on function public.public_job_pairs(bigint, text) to anon, authenticated;
grant execute on function public.job_private_fields(bigint[]) to authenticated;

revoke select (employer_phone, contact_zalo, contact_name, description, description_html) on public.local_jobs from anon, authenticated;
revoke select (pairs) on public.job_translations from anon, authenticated;
