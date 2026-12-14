-- Daily rates can change during a year. Saved weekly wages retain their own
-- rate/amount snapshots; this migration does not rewrite any weekly payment.
begin;

alter table public.labour_daily_rates add column effective_from date;

-- Existing annual settings were effective from the start of their year.
update public.labour_daily_rates
  set effective_from = make_date(rate_year, 1, 1);

alter table public.labour_daily_rates
  alter column effective_from set not null,
  drop constraint labour_daily_rates_user_id_rate_year_key,
  add constraint labour_daily_rates_user_effective_from_key
    unique (user_id, effective_from),
  add constraint labour_daily_rates_effective_from_range
    check (effective_from between date '2000-01-01' and date '2200-12-31'),
  add constraint labour_daily_rates_year_matches_effective_from
    check (rate_year = extract(year from effective_from));

-- Keep rate_year for existing readers and legacy year-only inserts. A caller
-- providing both values must keep them consistent; the CHECK above enforces it.
create function public.set_labour_daily_rate_effective_date()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.effective_from is null and new.rate_year is not null then
    new.effective_from := make_date(new.rate_year, 1, 1);
  elsif new.rate_year is null and new.effective_from is not null then
    new.rate_year := extract(year from new.effective_from)::integer;
  end if;
  return new;
end;
$$;

create trigger set_labour_daily_rate_effective_date
  before insert or update on public.labour_daily_rates
  for each row execute function public.set_labour_daily_rate_effective_date();

comment on column public.labour_daily_rates.effective_from is
  'First date this account daily rate applies to unsaved weekly wages. Saved weekly payments keep their own daily_rate snapshot.';

commit;
