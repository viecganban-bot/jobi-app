-- 시험 DB 확인(폐기용): 회사 이름 없는 공고의 정확한 좌표(한국 식당 174 Hoàng Hoa Thám 모양)는 기록하고, 근거 없는 정확 좌표는 회사가 있든 없든 거절한다.
insert into public.local_jobs(id,company,location) values (9101,null,'174 Hoàng Hoa Thám, Võ Cường, Bắc Ninh'),(9102,null,'33 Lý Thái Tổ, Bắc Ninh'),(9103,'A','1 Lý Thái Tổ, Bắc Ninh');
insert into public.job_work_locations(id,job_id,raw_address,sort_order) select id,id,location,0 from public.local_jobs where id between 9101 and 9103;
insert into public.map_r1_location_jobs(job_id,state,lease,snapshot,search_key)
 select id,'processing','00000000-0000-0000-0000-000000000091',jsonb_build_object('company',company,'location',location,'targets',jsonb_build_array(jsonb_build_object('address',location,'workLocationId',id))),'k'
 from public.local_jobs where id between 9101 and 9103;
do $$declare res jsonb;i bigint;begin
 res:='{"kind":"exact","lat":21.17,"lng":106.05,"source":"VietMap x","checkedAt":"2026-12-26","evidence":"house number","address":"174 Hoàng Hoa Thám, Võ Cường, Bắc Ninh","workLocationId":9101}';
 if not public.map_r1_complete(9101,'00000000-0000-0000-0000-000000000091',res) then raise exception 'nameless exact returned false';end if;
 if (select payload->>'authority' from location_private.test_writes where job_id=9101) is distinct from 'source_verified' then raise exception 'nameless exact point not written';end if;
 foreach i in array array[9102,9103]::bigint[] loop
  begin
   perform public.map_r1_complete(i,'00000000-0000-0000-0000-000000000091',(res-'evidence')||jsonb_build_object('address',(select location from public.local_jobs where id=i),'workLocationId',i));
   raise exception 'exact without evidence must be refused (%)',i;
  exception when others then if sqlerrm<>'invalid exact evidence' then raise;end if;end;
 end loop;
end$$;
