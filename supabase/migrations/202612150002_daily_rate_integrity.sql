-- Some existing SQL Editor installations predate the financial integrity
-- migration. Reject invalid new rates without changing any saved setting.
begin;
do $$
begin
  if not exists(select 1 from pg_constraint where conrelid='public.labour_daily_rates'::regclass
    and conname='labour_daily_rates_finite_amount') then
    alter table public.labour_daily_rates add constraint labour_daily_rates_finite_amount
      check(daily_rate::text <> 'NaN') not valid;
  end if;
end;
$$;
commit;
