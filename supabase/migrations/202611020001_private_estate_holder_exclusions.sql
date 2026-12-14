-- A user's corrections affect their private estate, never the official RTC or
-- public survey geometry. Store them independently of replaceable worker jobs.
begin;

create table public.farm_estate_holder_exclusions (
  user_id uuid not null references auth.users(id) on delete cascade,
  village_code text not null check (village_code in ('2301110012','2301110038')),
  survey_number text not null check (survey_number ~ '^[1-9][0-9]{0,5}$'),
  surnoc text not null check (surnoc ~ '^[A-Za-z0-9*./_-]{1,20}$'),
  hissa_number text not null check (hissa_number ~ '^[A-Za-z0-9*./_-]{1,20}$'),
  excluded_at timestamptz not null default now(),
  primary key (user_id,village_code,survey_number,surnoc,hissa_number)
);
alter table public.farm_estate_holder_exclusions enable row level security;
revoke all on public.farm_estate_holder_exclusions from public,anon,authenticated;
grant select on public.farm_estate_holder_exclusions to authenticated;
grant all on public.farm_estate_holder_exclusions to service_role;
create policy holder_exclusions_private_read on public.farm_estate_holder_exclusions for select to authenticated using (user_id=(select auth.uid()));
create policy holder_exclusions_account_guard on public.farm_estate_holder_exclusions as restrictive for all to public using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
create policy holder_exclusions_no_client_insert on public.farm_estate_holder_exclusions as restrictive for insert to authenticated,anon with check (false);
create policy holder_exclusions_no_client_update on public.farm_estate_holder_exclusions as restrictive for update to authenticated,anon using (false) with check (false);
create policy holder_exclusions_no_client_delete on public.farm_estate_holder_exclusions as restrictive for delete to authenticated,anon using (false);

-- The authenticated edge handler supplies the verified account ID. An exact
-- matched reference must already belong to that account; browsers cannot forge
-- matches, modify worker evidence, or exclude another account's parcel.
create function public.set_estate_holder_match_excluded(p_user_id uuid,p_identity jsonb,p_excluded boolean)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
declare v text; s text; sn text; h text;
begin
  if p_user_id is null or p_excluded is null or p_identity is null or jsonb_typeof(p_identity)<>'object'
    or p_identity-array['villageCode','surveyNumber','surnoc','hissaNumber']<>'{}'::jsonb
    or not coalesce(jsonb_typeof(p_identity->'villageCode')='string' and jsonb_typeof(p_identity->'surveyNumber')='string'
      and jsonb_typeof(p_identity->'surnoc')='string' and jsonb_typeof(p_identity->'hissaNumber')='string',false)
    then raise exception 'Invalid estate match reference'; end if;
  v:=p_identity->>'villageCode'; s:=p_identity->>'surveyNumber'; sn:=p_identity->>'surnoc'; h:=p_identity->>'hissaNumber';
  if v not in ('2301110012','2301110038') or s!~'^[1-9][0-9]{0,5}$' or sn!~'^[A-Za-z0-9*./_-]{1,20}$' or h!~'^[A-Za-z0-9*./_-]{1,20}$'
    then raise exception 'Invalid estate match reference'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,817360822));
  if not exists(select 1 from public.farm_estate_holder_jobs where user_id=p_user_id and kind='record' and matched=true
    and village_code=v and survey_number=s and surnoc=sn and hissa_number=h)
    -- Restoration also works after a worker/profile replacement removed its
    -- old snapshot; it only clears this account's existing correction.
    and not (not p_excluded and exists(select 1 from public.farm_estate_holder_exclusions where user_id=p_user_id
      and village_code=v and survey_number=s and surnoc=sn and hissa_number=h)) then return false; end if;
  if p_excluded then
    insert into public.farm_estate_holder_exclusions(user_id,village_code,survey_number,surnoc,hissa_number)
      values(p_user_id,v,s,sn,h) on conflict do nothing;
  else
    delete from public.farm_estate_holder_exclusions where user_id=p_user_id
      and village_code=v and survey_number=s and surnoc=sn and hissa_number=h;
  end if;
  return true;
end $$;

create or replace function public.estate_holder_status(p_user_id uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $$
  select case when p.user_id is null then null else jsonb_build_object(
    'holderName',p.holder_name,'holderAliases',p.holder_aliases,'configuredAt',p.configured_at,
    'matches',coalesce(m.active,'[]'::jsonb),'excludedMatches',coalesce(m.excluded,'[]'::jsonb),
    'excludedIdentities',coalesce((select jsonb_agg(jsonb_build_object('villageCode',x.village_code,'surveyNumber',x.survey_number,'surnoc',x.surnoc,'hissaNumber',x.hissa_number)
      order by x.village_code,x.survey_number::integer,x.hissa_number,x.surnoc) from public.farm_estate_holder_exclusions x where x.user_id=p.user_id),'[]'::jsonb),
    'surveysTotal',(select count(*) from public.farm_estate_holder_jobs where user_id=p.user_id and kind='options'),
    'surveysChecked',(select count(*) from public.farm_estate_holder_jobs where user_id=p.user_id and kind='options' and status='complete'),
    'recordsChecked',(select count(*) from public.farm_estate_holder_jobs where user_id=p.user_id and kind='record' and status='complete'),
    'pending',(select count(*) from public.farm_estate_holder_jobs where user_id=p.user_id and status in ('pending','working')),
    'unavailable',(select count(*) from public.farm_estate_holder_jobs where user_id=p.user_id and status='unavailable'),
    'lastCheckedAt',(select max(checked_at) from public.farm_estate_holder_jobs where user_id=p.user_id)
  ) end from (select 1) seed left join public.farm_estate_holder_profiles p on p.user_id=p_user_id
  left join lateral (
    select jsonb_agg(reference order by village_code,survey_number::integer,hissa_number,surnoc) filter (where not is_excluded) active,
      jsonb_agg(reference order by village_code,survey_number::integer,hissa_number,surnoc) filter (where is_excluded) excluded
    from (
      select j.village_code,j.survey_number,j.surnoc,j.hissa_number,x.user_id is not null is_excluded,
        jsonb_build_object('identity',jsonb_build_object('villageCode',j.village_code,'surveyNumber',j.survey_number,'surnoc',j.surnoc,'hissaNumber',j.hissa_number),
          'matchedAcres',j.matched_acres,'landCode',j.land_code,'lastCheckedAt',j.checked_at) reference
      from public.farm_estate_holder_jobs j left join public.farm_estate_holder_exclusions x
        on x.user_id=j.user_id and x.village_code=j.village_code and x.survey_number=j.survey_number and x.surnoc=j.surnoc and x.hissa_number=j.hissa_number
      where j.user_id=p.user_id and j.matched=true
    ) refs
  ) m on true;
$$;
revoke all on function public.set_estate_holder_match_excluded(uuid,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.set_estate_holder_match_excluded(uuid,jsonb,boolean) to service_role;
comment on table public.farm_estate_holder_exclusions is 'Account-private exact RTC references explicitly removed from Our Estate. Independent of matching jobs so scans cannot undo a correction; official RTC data remains unchanged.';
notify pgrst,'reload schema';
commit;
