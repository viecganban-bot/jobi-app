do $t$ declare p record; begin
 select * into p from public.job_work_locations where job_id=993001;
 if p.lat <> 21.0770504 or p.lng <> 105.976229 or p.point_kind <> 'gate' or p.location_verified or p.raw_address <> 'VSIP – Bắc Ninh' or p.point_evidence->>'source' <> 'Google' then raise exception 'road pin not moved to the park: %', to_jsonb(p); end if;
 select * into p from public.job_work_locations where job_id=993005;
 if p.lat <> 21.430531 or p.lng <> 105.889688 or p.point_evidence->>'source' <> 'OpenStreetMap' then raise exception 'Yen Binh pin not moved: %', to_jsonb(p); end if;
 if (select lat from public.job_work_locations where job_id=993002) <> 21.0770504 then raise exception 'right park pin changed'; end if;
 if (select lat from public.job_work_locations where job_id=993003) <> 21.15 then raise exception 'park without a fixed pin changed'; end if;
 if (select lat from public.job_work_locations where job_id=993004) <> 21.0850 or not (select location_verified from public.job_work_locations where job_id=993004) then raise exception 'confirmed company point changed'; end if;
 if (select lat from public.job_work_locations where job_id=993006) <> 21.3436652 then raise exception 'another numbered park changed'; end if;
 if (select lat from public.job_work_locations where job_id=993007) <> 20.93 then raise exception 'VSIP in another province changed'; end if;
end $t$;
