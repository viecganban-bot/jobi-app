-- 읽기 전용 운영 확인: 회사 이름 조건만 빠졌고 근거 필수·다른 매장 핀·권한은 그대로인지.
do $$declare d text;begin
 d:=pg_get_functiondef('public.map_r1_complete(bigint,uuid,jsonb)'::regprocedure);
 if position('snapshot->>''company''' in d)>0 then raise exception 'map_r1_complete still requires a company name';end if;
 if position('if k=''exact'' and nullif(btrim(p_result->>''evidence''),'''') is null then raise exception ''invalid exact evidence''' in d)=0 then raise exception 'exact point must still require evidence';end if;
 if position('p_result->''others''' in d)=0 or position('stale result target' in d)=0 then raise exception 'map_r1_complete lost another condition';end if;
 if has_function_privilege('anon','public.map_r1_complete(bigint,uuid,jsonb)','EXECUTE')
  or has_function_privilege('authenticated','public.map_r1_complete(bigint,uuid,jsonb)','EXECUTE')
  or not has_function_privilege('service_role','public.map_r1_complete(bigint,uuid,jsonb)','EXECUTE') then raise exception 'map_r1_complete privileges changed';end if;
end$$;
