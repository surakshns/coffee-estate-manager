-- Disposable database only; fixtures and deliberately broad grants roll back.
begin;
grant usage on schema public,auth to authenticated,anon,service_role;
do $$ declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
  i jsonb:='{"villageCode":"2301110012","surveyNumber":"12","surnoc":"*","hissaNumber":"1"}'; begin
  insert into auth.users(id,email) values(a,a||'@inclusion-test.invalid'),(b,b||'@inclusion-test.invalid'),(c,c||'@inclusion-test.invalid');
  perform set_config('inclusion.test.a',a::text,true); perform set_config('inclusion.test.b',b::text,true); perform set_config('inclusion.test.c',c::text,true);
  perform public.configure_estate_holder(a,'Synthetic holder A',i);
  perform public.configure_estate_holder(b,'Synthetic holder B',i);
  perform public.record_estate_holder_match(a,'Synthetic holder A',i,'{"matches":true,"acres":1.25,"landCode":"synthetic-auto"}');
  perform public.record_estate_holder_match(a,'Synthetic holder A',i||'{"hissaNumber":"2"}','{"matches":false,"acres":null,"landCode":"synthetic-manual"}');
end $$;
set local role service_role;
do $$ declare a uuid:=current_setting('inclusion.test.a')::uuid; b uuid:=current_setting('inclusion.test.b')::uuid;
  i jsonb:='{"villageCode":"2301110012","surveyNumber":"12","surnoc":"*","hissaNumber":"1"}';
  second jsonb; third jsonb; s jsonb; bad jsonb; land text; rejected boolean; begin
  second:=i||'{"hissaNumber":"2"}'; third:=i||'{"hissaNumber":"3"}';
  if public.include_estate_holder_match(current_setting('inclusion.test.c')::uuid,i,'unconfigured') then raise exception 'Unconfigured account could add private parcels'; end if;
  if not public.include_estate_holder_match(a,second,'synthetic-manual') or not public.include_estate_holder_match(a,third,'synthetic-third') then raise exception 'Could not add verified RTC references'; end if;
  s:=public.estate_holder_status(a);
  if jsonb_array_length(s->'matches')<>3 or s->'matches'->1->>'manuallyIncluded'<>'true' or s->'matches'->1->'matchedAcres'<>'null'::jsonb
    or s->'matches'->2->'matchedAcres'<>'null'::jsonb then raise exception 'Manual inclusion invented holder acreage or omitted its provenance'; end if;
  if exists(select 1 from public.farm_estate_holder_jobs where user_id=a and hissa_number='3') then raise exception 'Manual inclusion forged a worker match'; end if;
  if exists(select 1 from information_schema.columns where table_schema='public' and table_name='farm_estate_holder_inclusions' and column_name in ('matched_acres','owners','extent','holder_name')) then raise exception 'Manual references retain ownership or acreage claims'; end if;
  if jsonb_array_length(public.estate_holder_status(b)->'matches')<>0 then raise exception 'Another account inherited manual ownership'; end if;
  if public.set_estate_holder_match_excluded(b,third,true) then raise exception 'Another account removed a foreign manual reference'; end if;
  -- Including an automatic match merges the identity once, preserving only the
  -- matching worker's recorded holder share and its actual checked timestamp.
  perform public.include_estate_holder_match(a,i,'synthetic-auto');
  perform public.include_estate_holder_match(a,i,'synthetic-auto');
  s:=public.estate_holder_status(a);
  if jsonb_array_length(s->'matches')<>3 or (s->'matches'->0->>'matchedAcres')::numeric<>1.25 or s->'matches'->0->>'manuallyIncluded'<>'true' then raise exception 'Automatic/manual overlap duplicated or lost verified acreage'; end if;
  perform public.set_estate_holder_match_excluded(a,second,true);
  s:=public.estate_holder_status(a);
  if jsonb_array_length(s->'matches')<>2 or jsonb_array_length(s->'excludedMatches')<>1 or s->'excludedMatches'->0->>'manuallyIncluded'<>'true' then raise exception 'Exclusion did not take precedence over manual inclusion'; end if;
  perform public.include_estate_holder_match(a,second,'synthetic-manual');
  s:=public.estate_holder_status(a);
  if jsonb_array_length(s->'matches')<>3 or s->'excludedIdentities'<>'[]'::jsonb then raise exception 'Explicit inclusion did not clear its own exclusion'; end if;
  -- An alias rescan and official nonmatch must not erase a user-added parcel.
  perform public.add_estate_holder_alias(a,'Synthetic holder A','Synthetic recorded alias');
  perform public.record_estate_holder_match(a,'Synthetic holder A',second,'{"matches":true,"acres":2.5,"landCode":"synthetic-manual"}',array['Synthetic recorded alias']);
  s:=public.estate_holder_status(a);
  if (s->'matches'->1->>'matchedAcres')::numeric<>2.5 or jsonb_array_length(s->'matches')<>3 then raise exception 'Manual/verified overlap did not merge current holder share'; end if;
  -- A fresh official land reference cannot borrow a different reference's share.
  perform public.include_estate_holder_match(a,second,'synthetic-renumbered');
  s:=public.estate_holder_status(a);
  if s->'matches'->1->'matchedAcres'<>'null'::jsonb or s->'matches'->1->>'landCode'<>'synthetic-renumbered' then raise exception 'Changed land reference reused stale holder acreage'; end if;
  perform public.record_estate_holder_match(a,'Synthetic holder A',second,'{"matches":false,"acres":null,"landCode":"synthetic-renumbered"}',array['Synthetic recorded alias']);
  if jsonb_array_length(public.estate_holder_status(a)->'matches')<>3 then raise exception 'Nonmatching rescan erased manual ownership'; end if;
  -- Profile/job replacement preserves explicit additions but cannot retain the
  -- old holder's matched acreage under the replacement holder's profile.
  perform public.configure_estate_holder(a,'Synthetic replacement',i);
  s:=public.estate_holder_status(a);
  if jsonb_array_length(s->'matches')<>3 or exists(select 1 from jsonb_array_elements(s->'matches') m where m->'matchedAcres'<>'null'::jsonb) then raise exception 'Holder replacement erased manual additions or retained old shares'; end if;
  if not public.set_estate_holder_match_excluded(a,third,true) then raise exception 'Could not remove a manual parcel without a worker row'; end if;
  if not public.set_estate_holder_match_excluded(a,third,false) then raise exception 'Could not restore a manual parcel without a worker row'; end if;
  if jsonb_array_length(public.estate_holder_status(a)->'matches')<>3 then raise exception 'Manual restoration lost durable reference'; end if;
  perform public.include_estate_holder_match(b,second,'synthetic-other-account');
  if public.estate_holder_status(b)->'matches'->0->>'landCode'<>'synthetic-other-account' then raise exception 'Manual reference was not account-private'; end if;
  for bad in select value from jsonb_array_elements('[null,{},[],{"villageCode":"foreign","surveyNumber":"12","surnoc":"*","hissaNumber":"1"},{"villageCode":"2301110012","surveyNumber":12,"surnoc":"*","hissaNumber":"1"},{"villageCode":"2301110012","surveyNumber":"12","surnoc":"*","hissaNumber":"1","acres":999}]') loop
    rejected:=false; begin perform public.include_estate_holder_match(a,bad,'invalid'); exception when raise_exception then rejected:=true; end;
    if not rejected then raise exception 'Invalid inclusion identity accepted'; end if;
  end loop;
  foreach land in array array[null::text,'',repeat('x',41),'<invalid>',chr(1)] loop
    rejected:=false; begin perform public.include_estate_holder_match(a,i,land); exception when raise_exception then rejected:=true; end;
    if not rejected then raise exception 'Invalid official land reference accepted'; end if;
  end loop;
end $$;
reset role;
grant select,insert,update,delete on public.farm_estate_holder_inclusions to authenticated,anon;
create policy inclusion_test_broad on public.farm_estate_holder_inclusions for all to public using(true) with check(true);
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('inclusion.test.a'),true);
do $$ declare rejected boolean:=false; begin
  if (select count(*) from public.farm_estate_holder_inclusions)<>3 or exists(select 1 from public.farm_estate_holder_inclusions where user_id<>auth.uid()) then raise exception 'Foreign manual reference visible'; end if;
  update public.farm_estate_holder_inclusions set land_code='forged';
  if exists(select 1 from public.farm_estate_holder_inclusions where land_code='forged') then raise exception 'Browser changed manual reference'; end if;
  delete from public.farm_estate_holder_inclusions;
  if (select count(*) from public.farm_estate_holder_inclusions)<>3 then raise exception 'Browser deleted manual references'; end if;
  begin insert into public.farm_estate_holder_inclusions(user_id,village_code,survey_number,surnoc,hissa_number,land_code)
    values(auth.uid(),'2301110012','999','*','*','forged'); exception when insufficient_privilege then rejected:=true; end;
  if not rejected then raise exception 'Browser bypassed live RTC verification'; end if;
  rejected:=false; begin perform public.include_estate_holder_match(auth.uid(),'{"villageCode":"2301110012","surveyNumber":"12","surnoc":"*","hissaNumber":"1"}','forged'); exception when insufficient_privilege then rejected:=true; end;
  if not rejected or has_function_privilege('authenticated','public.include_estate_holder_match(uuid,jsonb,text)','EXECUTE') or has_function_privilege('anon','public.include_estate_holder_match(uuid,jsonb,text)','EXECUTE') then raise exception 'Inclusion service RPC exposed'; end if;
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$ begin if exists(select 1 from public.farm_estate_holder_inclusions) then raise exception 'Anonymous manual ownership disclosure'; end if; end $$;
reset role;
do $$ declare a uuid:=current_setting('inclusion.test.a')::uuid; begin
  delete from auth.users where id=a;
  if exists(select 1 from public.farm_estate_holder_inclusions where user_id=a) then raise exception 'Deleted account retained manual ownership'; end if;
end $$;
rollback;
