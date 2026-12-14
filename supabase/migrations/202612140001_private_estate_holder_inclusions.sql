-- User-added parcels remain private corrections, separate from RTC holder
-- evidence and replaceable scan jobs. Official records are never changed.
begin;

create table public.farm_estate_holder_inclusions (
  user_id uuid not null references auth.users(id) on delete cascade,
  village_code text not null check (village_code in ('2301110012','2301110038')),
  survey_number text not null check (survey_number ~ '^[1-9][0-9]{0,5}$'),
  surnoc text not null check (surnoc ~ '^[A-Za-z0-9*./_-]{1,20}$'),
  hissa_number text not null check (hissa_number ~ '^[A-Za-z0-9*./_-]{1,20}$'),
  land_code text not null check (length(land_code) between 1 and 40 and land_code !~ '[[:cntrl:]<>]'),
  checked_at timestamptz not null default now(),
  primary key (user_id,village_code,survey_number,surnoc,hissa_number)
);
alter table public.farm_estate_holder_inclusions enable row level security;
revoke all on public.farm_estate_holder_inclusions from public,anon,authenticated;
grant select on public.farm_estate_holder_inclusions to authenticated;
grant all on public.farm_estate_holder_inclusions to service_role;
create policy holder_inclusions_private_read on public.farm_estate_holder_inclusions for select to authenticated using (user_id=(select auth.uid()));
create policy holder_inclusions_account_guard on public.farm_estate_holder_inclusions as restrictive for all to public using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
create policy holder_inclusions_no_client_insert on public.farm_estate_holder_inclusions as restrictive for insert to authenticated,anon with check (false);
create policy holder_inclusions_no_client_update on public.farm_estate_holder_inclusions as restrictive for update to authenticated,anon using (false) with check (false);
create policy holder_inclusions_no_client_delete on public.farm_estate_holder_inclusions as restrictive for delete to authenticated,anon using (false);

-- Service-only, after an authenticated, rate-limited live RTC lookup verified
-- this exact identity and land reference. No owner rows or acreage are stored.
create function public.include_estate_holder_match(p_user_id uuid,p_identity jsonb,p_land_code text)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
declare v text; s text; sn text; h text;
begin
  if p_user_id is null or p_identity is null or jsonb_typeof(p_identity)<>'object'
    or p_identity-array['villageCode','surveyNumber','surnoc','hissaNumber']<>'{}'::jsonb
    or not coalesce(jsonb_typeof(p_identity->'villageCode')='string' and jsonb_typeof(p_identity->'surveyNumber')='string'
      and jsonb_typeof(p_identity->'surnoc')='string' and jsonb_typeof(p_identity->'hissaNumber')='string',false)
    or p_land_code is null or length(p_land_code) not between 1 and 40 or p_land_code ~ '[[:cntrl:]<>]'
    then raise exception 'Invalid estate inclusion reference'; end if;
  v:=p_identity->>'villageCode'; s:=p_identity->>'surveyNumber'; sn:=p_identity->>'surnoc'; h:=p_identity->>'hissaNumber';
  if v not in ('2301110012','2301110038') or s!~'^[1-9][0-9]{0,5}$' or sn!~'^[A-Za-z0-9*./_-]{1,20}$' or h!~'^[A-Za-z0-9*./_-]{1,20}$'
    then raise exception 'Invalid estate inclusion reference'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,817360822));
  if not exists(select 1 from public.farm_estate_holder_profiles where user_id=p_user_id) then return false; end if;
  insert into public.farm_estate_holder_inclusions(user_id,village_code,survey_number,surnoc,hissa_number,land_code,checked_at)
    values(p_user_id,v,s,sn,h,p_land_code,clock_timestamp())
    on conflict(user_id,village_code,survey_number,surnoc,hissa_number) do update set land_code=excluded.land_code,checked_at=excluded.checked_at;
  delete from public.farm_estate_holder_exclusions where user_id=p_user_id
    and village_code=v and survey_number=s and surnoc=sn and hissa_number=h;
  return true;
end $$;

-- Keep the original exact-identity exclusion contract, now including parcels
-- explicitly added by this account even if no matching worker row exists.
create or replace function public.set_estate_holder_match_excluded(p_user_id uuid,p_identity jsonb,p_excluded boolean)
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
    and not exists(select 1 from public.farm_estate_holder_inclusions where user_id=p_user_id
      and village_code=v and survey_number=s and surnoc=sn and hissa_number=h)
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
    'lastCheckedAt',(select max(checked_at) from (
      select checked_at from public.farm_estate_holder_jobs where user_id=p.user_id
      union all select checked_at from public.farm_estate_holder_inclusions where user_id=p.user_id
    ) checks)
  ) end from (select 1) seed left join public.farm_estate_holder_profiles p on p.user_id=p_user_id
  left join lateral (
    select jsonb_agg(reference order by village_code,survey_number::integer,hissa_number,surnoc) filter (where not is_excluded) active,
      jsonb_agg(reference order by village_code,survey_number::integer,hissa_number,surnoc) filter (where is_excluded) excluded
    from (
      select r.village_code,r.survey_number,r.surnoc,r.hissa_number,x.user_id is not null is_excluded,
        jsonb_build_object('identity',jsonb_build_object('villageCode',r.village_code,'surveyNumber',r.survey_number,'surnoc',r.surnoc,'hissaNumber',r.hissa_number),
          'matchedAcres',r.matched_acres,'landCode',r.land_code,'lastCheckedAt',r.checked_at)
          || case when r.manually_included then '{"manuallyIncluded":true}'::jsonb else '{}'::jsonb end reference
      from (
        -- A manual and automatic match for the exact same RTC appears once.
        -- A changed official land code cannot reuse the old holder acreage.
        select j.user_id,j.village_code,j.survey_number,j.surnoc,j.hissa_number,
          case when i.user_id is null or i.land_code=j.land_code then j.matched_acres else null end matched_acres,
          coalesce(i.land_code,j.land_code) land_code,
          case when i.user_id is null or i.land_code=j.land_code then j.checked_at else i.checked_at end checked_at,
          i.user_id is not null manually_included
        from public.farm_estate_holder_jobs j left join public.farm_estate_holder_inclusions i
          on i.user_id=j.user_id and i.village_code=j.village_code and i.survey_number=j.survey_number and i.surnoc=j.surnoc and i.hissa_number=j.hissa_number
        where j.user_id=p.user_id and j.matched=true
        union all
        select i.user_id,i.village_code,i.survey_number,i.surnoc,i.hissa_number,null::numeric,i.land_code,i.checked_at,true
        from public.farm_estate_holder_inclusions i where i.user_id=p.user_id and not exists(
          select 1 from public.farm_estate_holder_jobs j where j.user_id=i.user_id and j.kind='record' and j.matched=true
            and j.village_code=i.village_code and j.survey_number=i.survey_number and j.surnoc=i.surnoc and j.hissa_number=i.hissa_number)
      ) r left join public.farm_estate_holder_exclusions x
        on x.user_id=r.user_id and x.village_code=r.village_code and x.survey_number=r.survey_number and x.surnoc=r.surnoc and x.hissa_number=r.hissa_number
    ) refs
  ) m on true;
$$;
revoke all on function public.include_estate_holder_match(uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.include_estate_holder_match(uuid,jsonb,text) to service_role;
comment on table public.farm_estate_holder_inclusions is 'Account-private user-added exact RTC references verified by a live lookup. Contains no owner rows or inferred acreage, and survives holder rescans/replacement.';
notify pgrst,'reload schema';
commit;
