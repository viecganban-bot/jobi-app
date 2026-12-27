-- 이미 찍힌 공단 위치 핀을 확인해 고정한 자리로 맞춘다(대표 2026-12-27 "지금 찾아서 수정을 해"·"공단마다 한 번 확인해 표에 고정").
-- 자리 = src/data/industrialParks.ts의 pin(그 공단 경계 안이거나 300m 안임을 대조한 한 곳). 국도 1호선 위의 VSIP 핀, 공단에서 1.2km 떨어진 Yên Bình 핀 사례.
-- 공고 번호 고정 없음. 대상 = 근무지가 그 공단 이름이고 고정 자리에서 300m 넘게 떨어진 공단 위치(auto_gate) 줄만 — 회사 확정 위치·관리자 확정·채용자 핀은 건드리지 않는다.
-- 쓰기는 기존 위치 쓰기 함수(write_location) 하나, 예전 값은 그 함수의 기록(write_log)에 남는다.
do $fix$
declare item record; changed int := 0;
begin
 for item in
  with pins(name, pattern, lat, lng, source) as (values
   ('vsip', 'vsip', 21.0770504::float8, 105.976229::float8, 'Google'),
   ('que vo 3', '(kcn|khu cong nghiep|khu cn) que vo (3|iii)', 21.1383833, 106.178796, 'Google'),
   ('tien son', '(kcn|khu cong nghiep|khu cn) tien son', 21.1238449, 105.9964291, 'Google'),
   ('quang chau', '(kcn|khu cong nghiep|khu cn) quang chau', 21.220859, 106.1089485, 'Google'),
   ('van trung', '(kcn|khu cong nghiep|khu cn) van trung', 21.2434032, 106.1296618, 'Google'),
   ('yen binh', '(kcn|khu cong nghiep|khu cn) yen binh', 21.430531, 105.889688, 'OpenStreetMap'),
   ('ba thien', '(kcn|khu cong nghiep|khu cn) ba thien( 1| i)?', 21.3248577, 105.6730692, 'Google'),
   ('kim bang 1', '(kcn|khu cong nghiep|khu cn) kim bang (1|i)', 20.627696, 105.852025, 'Google')
  ), gates as (
   select w.job_id, w.id, w.raw_address, w.lat, w.lng, regexp_replace(public.admin_location_key(w.raw_address), '[^a-z0-9]+', ' ', 'g') words
   from public.job_work_locations w join public.local_jobs j on j.id = w.job_id
   where w.point_authority = 'auto_gate' and w.lat is not null and w.lng is not null
  ), off_pins as (
   select g.job_id, g.id, g.raw_address, p.name, p.lat, p.lng, p.source from gates g join pins p
    on g.words ~ ('(^| )' || p.pattern || '( |$)') and g.words !~ ('(^| )' || p.pattern || ' (1|2|3|4|5|6|i|ii|iii|iv|v|vi)( |$)')
    and (p.name <> 'vsip' or g.words ~ '(^| )(bac ninh|tu son|phu chan|tien du)( |$)')
   where sqrt(power((g.lat - p.lat) * 110574, 2) + power((g.lng - p.lng) * 104000, 2)) > 300
  )
  select * from off_pins order by job_id, id
 loop
  perform 1 from public.local_jobs where id = item.job_id for update;
  perform location_private.write_location(item.job_id, 'upsert', jsonb_build_object('address', item.raw_address, 'work_location_id', item.id, 'lat', item.lat, 'lng', item.lng,
   'authority', 'auto_gate', 'evidence', jsonb_build_object('source', item.source, 'checkedAt', '2026-12-27T00:00:00Z')));
  if not exists (select 1 from public.job_work_locations w where w.id = item.id and w.lat = item.lat and w.lng = item.lng and w.point_kind = 'gate') then
   raise exception 'park pin not corrected: job %', item.job_id; end if;
  changed := changed + 1;
  raise notice 'park pin corrected: job % (%)', item.job_id, item.name;
 end loop;
 if changed > 20 then raise exception 'too many park pins to correct: %', changed; end if;
 raise notice 'park pins corrected: %', changed;
end $fix$;
