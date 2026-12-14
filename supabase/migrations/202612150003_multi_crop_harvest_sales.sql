-- Preserve legacy coffee bags/prices. New records carry explicit product,
-- quantity and price units; weight-based crops never masquerade as bags.
begin;

alter table public.production_records
  add column crop text not null default 'COFFEE',
  add column coffee_variety text,
  add column coffee_form text,
  add column quantity numeric(14,3),
  add column quantity_unit text not null default 'bag',
  add column harvest_date date,
  alter column bags_produced drop not null,
  alter column bag_weight_kg drop not null;
update public.production_records set quantity=bags_produced;
alter table public.production_records alter column quantity set not null;

alter table public.sales
  add column crop text not null default 'COFFEE',
  add column coffee_variety text,
  add column coffee_form text,
  add column quantity numeric(14,3),
  add column quantity_unit text not null default 'bag',
  add column unit_price numeric(12,2),
  add column price_unit text not null default 'bag',
  add column bag_weight_kg numeric(12,2),
  add column notes text,
  alter column bags_sold drop not null,
  alter column selling_price_per_bag drop not null;
update public.sales set quantity=bags_sold,unit_price=selling_price_per_bag;
alter table public.sales alter column quantity set not null,alter column unit_price set not null;

alter table public.production_records
  add constraint production_crop_details check(
    crop in ('COFFEE','PEPPER','ARECANUT')
    and (coffee_variety is null or coffee_variety in ('ROBUSTA','ARABICA'))
    and (coffee_form is null or coffee_form in ('CHERRY','PARCHMENT'))
    and (crop='COFFEE' or (coffee_variety is null and coffee_form is null))
  ),
  add constraint production_quantity_units check(
    quantity>=0 and quantity<=9999999999.99 and quantity::text<>'NaN'
    and ((crop='COFFEE' and quantity_unit='bag' and quantity=round(quantity,2) and bag_weight_kg>0 and bag_weight_kg::text<>'NaN' and bag_weight_kg is not null)
      or (crop='PEPPER' and quantity_unit in ('kg','tonne') and bag_weight_kg is null)
      or (crop='ARECANUT' and quantity_unit='kg' and bag_weight_kg is null))
  );
alter table public.sales
  add constraint sales_crop_details check(
    crop in ('COFFEE','PEPPER','ARECANUT')
    and (coffee_variety is null or coffee_variety in ('ROBUSTA','ARABICA'))
    and (coffee_form is null or coffee_form in ('CHERRY','PARCHMENT'))
    and (crop='COFFEE' or (coffee_variety is null and coffee_form is null))
  ),
  add constraint sales_quantity_price_units check(
    quantity>=0 and quantity<=9999999999.99 and quantity::text<>'NaN'
    and unit_price>=0 and unit_price::text<>'NaN'
    and ((crop='COFFEE' and quantity_unit='bag' and quantity=round(quantity,2) and price_unit in ('bag','kg')
      and (bag_weight_kg is null or (bag_weight_kg>0 and bag_weight_kg::text<>'NaN')) and (price_unit='bag' or bag_weight_kg is not null))
      or (crop='PEPPER' and quantity_unit in ('kg','tonne') and price_unit in ('kg','tonne') and bag_weight_kg is null)
      or (crop='ARECANUT' and quantity_unit='kg' and price_unit='kg' and bag_weight_kg is null))
  );
alter table public.sales add column total_amount numeric(20,2) generated always as (
  round(case when quantity_unit=price_unit then quantity*unit_price else
    quantity * (case quantity_unit when 'tonne' then 1000 when 'bag' then bag_weight_kg else 1 end)
      / (case price_unit when 'tonne' then 1000 when 'bag' then bag_weight_kg else 1 end) * unit_price end,2)
) stored;
alter table public.sales add constraint sales_total_amount_valid check(total_amount is not null and total_amount between 0 and 9999999999.99 and total_amount::text<>'NaN');

-- Older bag-only inserts/edits remain usable for coffee. Metadata is retained;
-- older clients cannot rewrite a kg/tonne record through the bag fields.
create function public.sync_harvest_crop_quantity() returns trigger
language plpgsql set search_path=pg_catalog,public as $$
begin
  if TG_OP='INSERT' then
    new.quantity:=coalesce(new.quantity,new.bags_produced);
  elsif new.quantity is not distinct from old.quantity and new.quantity_unit is not distinct from old.quantity_unit and new.bags_produced is distinct from old.bags_produced then
    if new.quantity_unit<>'bag' then raise exception 'Use the current harvest editor for weight-based crops'; end if;
    new.quantity:=new.bags_produced;
  end if;
  new.bags_produced:=case when new.quantity_unit='bag' then new.quantity else null end;
  return new;
end;
$$;
create trigger sync_harvest_crop_quantity before insert or update on public.production_records
  for each row execute function public.sync_harvest_crop_quantity();
create function public.sync_sale_crop_quantity() returns trigger
language plpgsql set search_path=pg_catalog,public as $$
begin
  if TG_OP='INSERT' then
    new.quantity:=coalesce(new.quantity,new.bags_sold);
    new.unit_price:=coalesce(new.unit_price,new.selling_price_per_bag);
  else
    if new.quantity is not distinct from old.quantity and new.quantity_unit is not distinct from old.quantity_unit and new.bags_sold is distinct from old.bags_sold then
      if new.quantity_unit<>'bag' then raise exception 'Use the current sales editor for weight-based crops'; end if;
      new.quantity:=new.bags_sold;
    end if;
    if new.unit_price is not distinct from old.unit_price and new.price_unit is not distinct from old.price_unit and new.selling_price_per_bag is distinct from old.selling_price_per_bag then
      if new.price_unit<>'bag' then raise exception 'Use the current sales editor for weight-based prices'; end if;
      new.unit_price:=new.selling_price_per_bag;
    end if;
  end if;
  new.bags_sold:=case when new.quantity_unit='bag' then new.quantity else null end;
  new.selling_price_per_bag:=case when new.price_unit='bag' then new.unit_price else null end;
  return new;
end;
$$;
create trigger sync_sale_crop_quantity before insert or update on public.sales
  for each row execute function public.sync_sale_crop_quantity();

comment on column public.sales.total_amount is 'Rounded INR total using explicit quantity and price units; one tonne is 1000 kg. No cherry/parchment processing conversion.';
comment on column public.production_records.coffee_variety is 'Null for legacy/unclassified coffee; never inferred from old bag records.';
notify pgrst,'reload schema';
commit;
