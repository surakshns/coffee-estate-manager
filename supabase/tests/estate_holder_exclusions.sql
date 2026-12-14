-- Run only on a disposable/local database with all migrations installed.
begin;
grant usage on schema public,auth to authenticated,anon,service_role;
do $$ declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); i jsonb:='{"villageCode":"2301110012","surveyNumber":"41","surnoc":"*","hissaNumber":"1"}'; begin
  insert into auth.users(id,email) values(a,a||'@exclusion-test.invalid'),(b,b||'@exclusion-test.invalid');
  perform set_config('exclusion.test.a',a::text,true); perform set_config('exclusion.test.b',b::text,true);
  perform public.configure_estate_holder(a,'Synthetic holder A',i);
  perform public.configure_estate_holder(b,'Synthetic holder B',i);
  perform public.record_estate_holder_match(a,'Synthetic holder A',i,'{"matches":true,"acres":1.25,"landCode":"synthetic-a1"}');
  perform public.record_estate_holder_match(a,'Synthetic holder A',i||'{"hissaNumber":"2"}','{"matches":true,"acres":2.5,"landCode":"synthetic-a2"}');
  perform public.record_estate_holder_match(b,'Synthetic holder B',i,'{"matches":true,"acres":4,"landCode":"synthetic-b1"}');
end $$;
set local role service_role;
do $$ declare a uuid:=current_setting('exclusion.test.a')::uuid; b uuid:=current_setting('exclusion.test.b')::uuid;
  i jsonb:='{"villageCode":"2301110012","surveyNumber":"41","surnoc":"*","hissaNumber":"1"}'; s jsonb; bad jsonb; rejected boolean; j bigint; token uuid:=gen_random_uuid(); begin
  if not public.set_estate_holder_match_excluded(a,i,true) then raise exception 'Could not remove owned RTC'; end if;
  if not public.set_estate_holder_match_excluded(a,i,true) then raise exception 'Repeated removal was not idempotent'; end if;
  s:=public.estate_holder_status(a);
  if jsonb_array_length(s->'matches')<>1 or s->'matches'->0->'identity'->>'hissaNumber'<>'2'
    or (s->'matches'->0->>'matchedAcres')::numeric<>2.5 or jsonb_array_length(s->'excludedMatches')<>1 then raise exception 'Removal changed other Hissas or retained removed acreage'; end if;
  if jsonb_array_length(public.estate_holder_status(b)->'matches')<>1
    or jsonb_array_length(public.estate_holder_status(b)->'excludedMatches')<>0 then raise exception 'Another account inherited a correction'; end if;
  if not exists(select 1 from public.farm_estate_holder_jobs where user_id=a and matched=true and land_code='synthetic-a1') then raise exception 'Removal changed matching evidence'; end if;
  if public.set_estate_holder_match_excluded(b,i||'{"hissaNumber":"2"}',true)
    or public.set_estate_holder_match_excluded(a,i||'{"surnoc":"A"}',true)
    or public.set_estate_holder_match_excluded(a,i||'{"villageCode":"2301110038"}',true) then raise exception 'Unowned RTC identity was accepted'; end if;
  for bad in select value from jsonb_array_elements('[null,{},[],{"villageCode":"2301110012","surveyNumber":41,"surnoc":"*","hissaNumber":"1"},{"villageCode":"foreign","surveyNumber":"41","surnoc":"*","hissaNumber":"1"},{"villageCode":"2301110012","surveyNumber":"41","surnoc":"","hissaNumber":"1"},{"villageCode":"2301110012","surveyNumber":"41","surnoc":"*","hissaNumber":"1","userId":"foreign"}]') loop
    rejected:=false; begin perform public.set_estate_holder_match_excluded(a,bad,true); exception when raise_exception then rejected:=true; end;
    if not rejected then raise exception 'Invalid exclusion identity accepted'; end if;
  end loop;
  rejected:=false; begin perform public.set_estate_holder_match_excluded(a,i,null); exception when raise_exception then rejected:=true; end;
  if not rejected then raise exception 'Missing exclusion action accepted'; end if;
  -- Same-holder selection and an explicit alias rescan preserve corrections.
  perform public.configure_estate_holder(a,'Synthetic holder A',i);
  perform public.add_estate_holder_alias(a,'Synthetic holder A','Synthetic recorded alias');
  if jsonb_array_length(public.estate_holder_status(a)->'matches')<>1 then raise exception 'Alias scan reactivated excluded RTC'; end if;
  select id into j from public.farm_estate_holder_jobs where user_id=a and kind='record' and hissa_number='1';
  update public.farm_estate_holder_jobs set status='working',lease_token=token,lease_until=clock_timestamp()+interval '1 minute' where id=j;
  if not public.finish_estate_holder_job(j,token,'{"matches":true,"acres":3.25,"landCode":"synthetic-a1"}') then raise exception 'Rescan result failed'; end if;
  s:=public.estate_holder_status(a);
  if jsonb_array_length(s->'matches')<>1 or (s->'excludedMatches'->0->>'matchedAcres')::numeric<>3.25 then raise exception 'Completed rescan undid correction or did not refresh removed reference'; end if;
  perform public.record_estate_holder_match(a,'Synthetic holder A',i,'{"matches":false,"acres":null,"landCode":"synthetic-a1"}',array['Synthetic recorded alias']);
  s:=public.estate_holder_status(a);
  if s->'excludedIdentities'<>jsonb_build_array(i) or jsonb_array_length(s->'excludedMatches')<>0 then raise exception 'Nonmatching rescan discarded saved correction'; end if;
  -- A renamed holder replaces jobs, not the account's explicit corrections.
  perform public.configure_estate_holder(a,'Synthetic replacement',i);
  s:=public.estate_holder_status(a);
  if s->'excludedIdentities'<>jsonb_build_array(i) or jsonb_array_length(s->'excludedMatches')<>0 then raise exception 'Durable removed identity disappeared with matching jobs'; end if;
  perform public.record_estate_holder_match(a,'Synthetic replacement',i,'{"matches":true,"acres":3.875,"landCode":"synthetic-a1"}');
  s:=public.estate_holder_status(a);
  if jsonb_array_length(s->'matches')<>0 or jsonb_array_length(s->'excludedMatches')<>1 then raise exception 'Job/profile replacement undid correction'; end if;
  if not public.set_estate_holder_match_excluded(a,i,false) then raise exception 'Could not restore removed RTC'; end if;
  if not public.set_estate_holder_match_excluded(a,i,false) then raise exception 'Repeated restore was not idempotent'; end if;
  s:=public.estate_holder_status(a);
  if jsonb_array_length(s->'matches')<>1 or (s->'matches'->0->>'matchedAcres')::numeric<>3.875 or jsonb_array_length(s->'excludedMatches')<>0 then raise exception 'Restore did not recover current matching acreage'; end if;
  perform public.set_estate_holder_match_excluded(a,i,true);
  perform public.set_estate_holder_match_excluded(b,i,true);
  -- Restoration must also clear a saved correction without any current job.
  delete from public.farm_estate_holder_jobs where user_id=a;
  if not public.set_estate_holder_match_excluded(a,i,false) then raise exception 'Could not restore a durable correction after job replacement'; end if;
  if public.estate_holder_status(a)->'excludedIdentities'<>'[]'::jsonb then raise exception 'Restored durable correction remained in status'; end if;
  perform public.record_estate_holder_match(a,'Synthetic replacement',i,'{"matches":true,"acres":3.875,"landCode":"synthetic-a1"}');
  perform public.set_estate_holder_match_excluded(a,i,true);
end $$;
reset role;
-- Broad accidental grants/policies must not expose foreign corrections or
-- allow a browser to forge/remove them outside the authenticated edge handler.
grant select,insert,update,delete on public.farm_estate_holder_exclusions to authenticated,anon;
create policy exclusion_test_broad on public.farm_estate_holder_exclusions for all to public using(true) with check(true);
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('exclusion.test.a'),true);
do $$ declare rejected boolean:=false; begin
  if (select count(*) from public.farm_estate_holder_exclusions)<>1
    or exists(select 1 from public.farm_estate_holder_exclusions where user_id<>auth.uid()) then raise exception 'Foreign correction visible'; end if;
  update public.farm_estate_holder_exclusions set hissa_number='999';
  if exists(select 1 from public.farm_estate_holder_exclusions where hissa_number='999') then raise exception 'Browser changed correction'; end if;
  delete from public.farm_estate_holder_exclusions;
  if (select count(*) from public.farm_estate_holder_exclusions)<>1 then raise exception 'Browser deleted correction'; end if;
  begin insert into public.farm_estate_holder_exclusions(user_id,village_code,survey_number,surnoc,hissa_number)
    values(auth.uid(),'2301110012','999','*','*'); exception when insufficient_privilege then rejected:=true; end;
  if not rejected then raise exception 'Browser forged correction'; end if;
  rejected:=false; begin perform public.set_estate_holder_match_excluded(auth.uid(),'{"villageCode":"2301110012","surveyNumber":"41","surnoc":"*","hissaNumber":"1"}',false); exception when insufficient_privilege then rejected:=true; end;
  if not rejected or has_function_privilege('authenticated','public.set_estate_holder_match_excluded(uuid,jsonb,boolean)','execute')
    or has_function_privilege('anon','public.set_estate_holder_match_excluded(uuid,jsonb,boolean)','execute') then raise exception 'Private correction RPC exposed'; end if;
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$ begin if exists(select 1 from public.farm_estate_holder_exclusions) then raise exception 'Anonymous correction disclosure'; end if; end $$;
reset role;
do $$ declare a uuid:=current_setting('exclusion.test.a')::uuid; begin
  delete from auth.users where id=a;
  if exists(select 1 from public.farm_estate_holder_exclusions where user_id=a) then raise exception 'Deleted account retained corrections'; end if;
end $$;
rollback;
