-- Run only on a fresh disposable database after all migrations. Synthetic
-- fixtures and these temporary grants are rolled back, including on failure.
begin;
grant usage on schema public, auth to authenticated;
grant select, insert, update, delete on public.labour_daily_rates to authenticated;
grant select on public.workers, public.weekly_payments, public.weekly_pay_runs to authenticated;

do $$
declare
  v_user uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_worker uuid := gen_random_uuid();
  v_foreign_rate uuid := gen_random_uuid();
begin
  insert into auth.users(id, email) values
    (v_user, v_user || '@daily-rate-test.invalid'),
    (v_other, v_other || '@daily-rate-test.invalid');
  insert into public.workers(id, user_id, name) values (v_worker, v_user, 'Daily rate fixture');
  insert into public.labour_daily_rates(id, user_id, rate_year, effective_from, daily_rate)
    values (v_foreign_rate, v_other, 2026, '2026-01-01', 999);
  perform set_config('request.jwt.claim.sub', v_user::text, true);
  perform set_config('estate.test.daily_rate.user', v_user::text, true);
  perform set_config('estate.test.daily_rate.other', v_other::text, true);
  perform set_config('estate.test.daily_rate.worker', v_worker::text, true);
  perform set_config('estate.test.daily_rate.foreign', v_foreign_rate::text, true);
end;
$$;

set local role authenticated;
do $$
declare
  v_user uuid := current_setting('estate.test.daily_rate.user')::uuid;
  v_other uuid := current_setting('estate.test.daily_rate.other')::uuid;
  v_worker uuid := current_setting('estate.test.daily_rate.worker')::uuid;
  v_foreign_rate uuid := current_setting('estate.test.daily_rate.foreign')::uuid;
  v_rejected boolean;
  v_command text;
  v_payment jsonb;
  v_run jsonb;
begin
  -- Legacy inserts keep their Jan 1 meaning, and dates may derive their year.
  insert into public.labour_daily_rates(rate_year, daily_rate) values (2025, 400);
  if not exists (select 1 from public.labour_daily_rates where user_id = v_user
      and rate_year = 2025 and effective_from = '2025-01-01' and daily_rate = 400) then
    raise exception 'Legacy annual insert lost its start-of-year date.';
  end if;
  insert into public.labour_daily_rates(effective_from, daily_rate) values ('2026-01-01', 450);
  if not exists (select 1 from public.labour_daily_rates where user_id = v_user
      and rate_year = 2026 and effective_from = '2026-01-01') then
    raise exception 'Date-only insert did not derive its compatibility year.';
  end if;

  -- Distinct dates in one year coexist. Future settings must not become active
  -- early, and the last prior-year rate carries forward until the next change.
  insert into public.labour_daily_rates(rate_year, effective_from, daily_rate) values
    (2026, '2026-07-01', 500), (2027, '2027-03-01', 550);
  if (select count(*) from public.labour_daily_rates where rate_year = 2026) <> 2 then
    raise exception 'Multiple changes in one year were not retained.';
  end if;
  if (select daily_rate from public.labour_daily_rates where effective_from <= '2025-12-31'
      order by effective_from desc limit 1) is distinct from 400::numeric then
    raise exception 'Prior-year date selected a future setting.';
  end if;
  if (select daily_rate from public.labour_daily_rates where effective_from <= '2026-06-30'
      order by effective_from desc limit 1) is distinct from 450::numeric then
    raise exception 'Midyear setting applied before its effective date.';
  end if;
  if (select daily_rate from public.labour_daily_rates where effective_from <= '2026-07-01'
      order by effective_from desc limit 1) is distinct from 500::numeric then
    raise exception 'Effective date did not include its new rate.';
  end if;
  if (select daily_rate from public.labour_daily_rates where effective_from <= '2027-02-28'
      order by effective_from desc limit 1) is distinct from 500::numeric then
    raise exception 'Latest prior-year rate did not carry forward.';
  end if;
  if exists (select 1 from public.labour_daily_rates where effective_from <= '2024-12-31') then
    raise exception 'A missing historical setting fell forward to a later rate.';
  end if;

  v_rejected := false;
  begin
    insert into public.labour_daily_rates(rate_year, effective_from, daily_rate)
      values (2026, '2026-07-01', 600);
  exception when unique_violation then v_rejected := true;
  end;
  if not v_rejected then raise exception 'Duplicate effective date was accepted.'; end if;
  insert into public.labour_daily_rates(rate_year, effective_from, daily_rate)
    values (2026, '2026-07-01', 510)
    on conflict (user_id, effective_from) do update set daily_rate = excluded.daily_rate;
  if (select daily_rate from public.labour_daily_rates where effective_from = '2026-07-01') <> 510 then
    raise exception 'Effective-date upsert did not update the intended setting.';
  end if;

  -- Boundary dates are valid; incompatible years, out-of-range/infinite dates,
  -- missing dates/years, negative values and NaN remain rejected by the database.
  insert into public.labour_daily_rates(rate_year, effective_from, daily_rate) values
    (2000, '2000-01-01', 0), (2200, '2200-12-31', 1);
  for v_command in select unnest(array[
    'insert into public.labour_daily_rates(rate_year, effective_from, daily_rate) values (2026, ''2027-01-01'', 1)',
    'insert into public.labour_daily_rates(rate_year, effective_from, daily_rate) values (1999, ''1999-12-31'', 1)',
    'insert into public.labour_daily_rates(rate_year, effective_from, daily_rate) values (2201, ''2201-01-01'', 1)',
    'insert into public.labour_daily_rates(rate_year, effective_from, daily_rate) values (2026, ''infinity'', 1)',
    'insert into public.labour_daily_rates(rate_year, effective_from, daily_rate) values (2026, ''-infinity'', 1)',
    'insert into public.labour_daily_rates(effective_from, daily_rate) values (''2026-08-01'', -1)',
    'insert into public.labour_daily_rates(effective_from, daily_rate) values (''2026-08-01'', ''NaN'')',
    'update public.labour_daily_rates set rate_year = 2027 where effective_from = ''2026-01-01''',
    'update public.labour_daily_rates set effective_from = ''2027-07-01'' where effective_from = ''2026-07-01'''
  ]) loop
    v_rejected := false;
    begin execute v_command; exception when check_violation then v_rejected := true; end;
    if not v_rejected then raise exception 'Invalid daily rate accepted: %', v_command; end if;
  end loop;
  v_rejected := false;
  begin insert into public.labour_daily_rates(daily_rate) values (1);
  exception when not_null_violation then v_rejected := true; end;
  if not v_rejected then raise exception 'A rate without date or year was accepted.'; end if;

  -- Existing account policies must still isolate reads and every mutation.
  if exists (select 1 from public.labour_daily_rates where user_id = v_other) then
    raise exception 'Daily rates expose another account.';
  end if;
  update public.labour_daily_rates set daily_rate = 1 where id = v_foreign_rate;
  if found then raise exception 'Daily rates permit another account update.'; end if;
  delete from public.labour_daily_rates where id = v_foreign_rate;
  if found then raise exception 'Daily rates permit another account deletion.'; end if;
  v_rejected := false;
  begin insert into public.labour_daily_rates(user_id, effective_from, daily_rate)
    values (v_other, '2026-09-01', 1);
  exception when insufficient_privilege then v_rejected := true; end;
  if not v_rejected then raise exception 'Daily rates permit another account insert.'; end if;
  v_rejected := false;
  begin update public.labour_daily_rates set user_id = v_other where effective_from = '2026-01-01';
  exception when insufficient_privilege then v_rejected := true; end;
  if not v_rejected then raise exception 'Daily rate ownership can be reassigned.'; end if;

  -- Rate edits never rewrite saved wage snapshots or their completion markers.
  perform public.save_weekly_labour('2026-06-24', jsonb_build_array(jsonb_build_object(
    'worker_id', v_worker, 'days_worked', 6, 'daily_rate', 450,
    'excluded', false, 'personal_deduction', 0)));
  select to_jsonb(p) into strict v_payment from public.weekly_payments p
    where worker_id = v_worker and week_start = '2026-06-24';
  select to_jsonb(r) into strict v_run from public.weekly_pay_runs r
    where user_id = v_user and week_start = '2026-06-24';
  update public.labour_daily_rates set daily_rate = 475 where effective_from = '2026-01-01';
  insert into public.labour_daily_rates(effective_from, daily_rate) values ('2026-06-01', 480);
  delete from public.labour_daily_rates where effective_from = '2026-07-01';
  if (select to_jsonb(p) from public.weekly_payments p where worker_id = v_worker
      and week_start = '2026-06-24') is distinct from v_payment then
    raise exception 'Changing rate history rewrote a saved weekly wage.';
  end if;
  if (select to_jsonb(r) from public.weekly_pay_runs r where user_id = v_user
      and week_start = '2026-06-24') is distinct from v_run then
    raise exception 'Changing rate history changed a saved completion snapshot.';
  end if;
  -- Even an explicit re-save of this week keeps its original 450 rate/2700 wage.
  perform public.save_weekly_labour('2026-06-24', jsonb_build_array(jsonb_build_object(
    'worker_id', v_worker, 'days_worked', 6, 'daily_rate', 480,
    'excluded', false, 'personal_deduction', 0)));
  if not exists (select 1 from public.weekly_payments where worker_id = v_worker
      and week_start = '2026-06-24' and daily_rate = 450 and amount = 2700) then
    raise exception 'Re-saving an existing wage adopted a new configured rate.';
  end if;
end;
$$;
reset role;
rollback;
