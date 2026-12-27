-- 고정 자리가 있는 공단의 위치 핀(auto_gate)이 그 자리에서 300m 넘게 떨어진 줄이 없어야 한다.
do $t$ declare n int; begin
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
 select count(*) into n from off_pins;
 if n<>0 then raise exception 'park pins still off: %', n; end if;
end $t$;
