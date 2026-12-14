-- Disposable database only. All fixtures and temporary grants roll back.
begin;
grant usage on schema public,auth to authenticated;
grant select,insert,update,delete on public.production_records,public.sales to authenticated;
do $$ declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); begin
  insert into auth.users(id,email) values(a,a||'@crop-test.invalid'),(b,b||'@crop-test.invalid');
  perform set_config('crop.test.a',a::text,true); perform set_config('crop.test.b',b::text,true);
  insert into public.sales(user_id,production_year,sale_date,crop,quantity,quantity_unit,unit_price,price_unit,buyer)
    values(b,2026,'2026-12-01','PEPPER',1,'tonne',700,'kg','Foreign buyer');
  insert into public.production_records(user_id,production_year,crop,quantity,quantity_unit) values(b,2026,'PEPPER',2,'tonne');
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('crop.test.a'),true);
do $$ declare
  v_sale uuid; v_harvest uuid; v_legacy uuid; cmd text; rejected boolean;
begin
  insert into public.production_records(production_year,crop,coffee_variety,coffee_form,quantity,quantity_unit,bag_weight_kg,harvest_date)
    values(2026,'COFFEE','ROBUSTA','CHERRY',12.5,'bag',60,'2026-12-01') returning id into v_harvest;
  if not exists(select 1 from public.production_records where id=v_harvest and bags_produced=12.5 and quantity*bag_weight_kg=750) then raise exception 'Coffee harvest bag details were not retained'; end if;
  insert into public.sales(production_year,sale_date,crop,coffee_variety,coffee_form,quantity,quantity_unit,bag_weight_kg,unit_price,price_unit,buyer)
    values(2026,'2026-12-12','COFFEE','ARABICA','PARCHMENT',4,'bag',50,200,'kg','Coffee buyer') returning id into v_sale;
  if not exists(select 1 from public.sales where id=v_sale and total_amount=40000 and bags_sold=4 and selling_price_per_bag is null) then raise exception 'Coffee kg-priced bags were miscalculated'; end if;
  update public.sales set price_unit='bag',selling_price_per_bag=200 where id=v_sale;
  if (select total_amount from public.sales where id=v_sale)<>800 then raise exception 'Price unit change was not retained'; end if;
  update public.sales set price_unit='kg',selling_price_per_bag=null where id=v_sale;
  if (select total_amount from public.sales where id=v_sale)<>40000 then raise exception 'Price unit change confused the compatibility trigger'; end if;
  -- Changing products at the same numeric quantity must not be mistaken for
  -- an older client overwriting a weight-based record through bag fields.
  update public.sales set crop='PEPPER',coffee_variety=null,coffee_form=null,quantity_unit='tonne',bag_weight_kg=null,bags_sold=null where id=v_sale;
  if (select total_amount from public.sales where id=v_sale)<>800000 then raise exception 'Product change corrupted quantity units'; end if;
  update public.production_records set crop='PEPPER',coffee_variety=null,coffee_form=null,quantity_unit='kg',bag_weight_kg=null,bags_produced=null where id=v_harvest;
  if not exists(select 1 from public.production_records where id=v_harvest and quantity=12.5 and bags_produced is null) then raise exception 'Harvest product change lost quantity'; end if;
  insert into public.sales(production_year,sale_date,crop,quantity,quantity_unit,unit_price,price_unit,buyer)
    values(2026,'2026-12-12','PEPPER',1.25,'tonne',700,'kg','Pepper buyer') returning id into v_sale;
  if (select total_amount from public.sales where id=v_sale)<>875000 then raise exception 'Tonne-to-kg pricing failed'; end if;
  update public.sales set quantity=1250,quantity_unit='kg',unit_price=700000,price_unit='tonne' where id=v_sale;
  if (select total_amount from public.sales where id=v_sale)<>875000 then raise exception 'Kg-to-tonne pricing failed'; end if;
  if not exists(select 1 from public.sales where id=v_sale and bags_sold is null and selling_price_per_bag is null) then raise exception 'Pepper was recorded as coffee bags'; end if;
  insert into public.sales(production_year,sale_date,crop,quantity,quantity_unit,unit_price,price_unit,buyer)
    values(2026,'2026-12-12','ARECANUT',123.456,'kg',350.25,'kg','Arecanut buyer') returning id into v_sale;
  if (select total_amount from public.sales where id=v_sale)<>43240.46 then raise exception 'Arecanut sale did not round to paise'; end if;
  insert into public.sales(production_year,sale_date,crop,quantity,quantity_unit,unit_price,price_unit,buyer)
    values(2026,'2026-12-12','ARECANUT',10.075,'kg',1,'kg','Rounding fixture');
  if not exists(select 1 from public.sales where buyer='Rounding fixture' and total_amount=10.08) then raise exception 'Half-paise rounding failed'; end if;
  insert into public.production_records(production_year,crop,quantity,quantity_unit) values(2026,'PEPPER',1.125,'tonne');
  insert into public.production_records(production_year,crop,quantity,quantity_unit) values(2026,'ARECANUT',123.456,'kg');
  -- Legacy bag-only writes remain supported, with classifications/weight unknown.
  insert into public.sales(production_year,sale_date,bags_sold,selling_price_per_bag,buyer)
    values(2026,'2026-12-12',2,3000,'Legacy buyer') returning id into v_legacy;
  if not exists(select 1 from public.sales where id=v_legacy and total_amount=6000 and quantity=2 and unit_price=3000 and coffee_variety is null and coffee_form is null and bag_weight_kg is null) then raise exception 'Legacy sale was reclassified or repriced'; end if;
  update public.sales set bags_sold=3,selling_price_per_bag=3500 where id=v_legacy;
  if (select total_amount from public.sales where id=v_legacy)<>10500 then raise exception 'Legacy sale edit did not synchronize'; end if;
  insert into public.production_records(production_year,bags_produced,bag_weight_kg) values(2026,2,50) returning id into v_harvest;
  update public.production_records set bags_produced=3 where id=v_harvest;
  if (select quantity from public.production_records where id=v_harvest)<>3 then raise exception 'Legacy harvest edit did not synchronize'; end if;
  for cmd in select unnest(array[
    'insert into public.production_records(production_year,crop,quantity,quantity_unit) values(2026,''PEPPER'',1,''bag'')',
    'insert into public.production_records(production_year,crop,quantity,quantity_unit) values(2026,''ARECANUT'',1,''tonne'')',
    'insert into public.production_records(production_year,crop,quantity,quantity_unit) values(2026,''PEPPER'',''NaN'',''kg'')',
    'insert into public.production_records(production_year,crop,coffee_variety,quantity,quantity_unit) values(2026,''PEPPER'',''ROBUSTA'',1,''kg'')',
    'insert into public.production_records(production_year,crop,quantity,quantity_unit,bag_weight_kg) values(2026,''COFFEE'',1,''bag'',null)',
    'insert into public.production_records(production_year,crop,quantity,quantity_unit,bag_weight_kg) values(2026,''COFFEE'',1.234,''bag'',50)',
    'insert into public.sales(production_year,sale_date,crop,quantity,quantity_unit,unit_price,price_unit,buyer) values(2026,''2026-12-12'',''COFFEE'',1,''bag'',200,''kg'',''Invalid'')',
    'insert into public.sales(production_year,sale_date,crop,quantity,quantity_unit,unit_price,price_unit,buyer) values(2026,''2026-12-12'',''PEPPER'',1,''kg'',''NaN'',''kg'',''Invalid'')',
    'insert into public.sales(production_year,sale_date,crop,quantity,quantity_unit,unit_price,price_unit,buyer) values(2026,''2026-12-12'',''ARECANUT'',1,''kg'',-1,''kg'',''Invalid'')',
    'insert into public.sales(production_year,sale_date,crop,quantity,quantity_unit,unit_price,price_unit,buyer) values(2026,''2026-12-12'',''PEPPER'',100000,''tonne'',9999999999,''kg'',''Invalid'')'
  ]) loop
    rejected:=false; begin execute cmd; exception when check_violation or numeric_value_out_of_range then rejected:=true; end;
    if not rejected then raise exception 'Invalid crop record accepted: %',cmd; end if;
  end loop;
  rejected:=false;
  begin update public.sales set bags_sold=10 where id=v_sale; exception when raise_exception then rejected:=true; end;
  if not rejected then raise exception 'Older bag editor could corrupt a weight-based sale'; end if;
  if exists(select 1 from public.sales where user_id=current_setting('crop.test.b')::uuid) then raise exception 'Foreign crop sales visible'; end if;
  if exists(select 1 from public.production_records where user_id=current_setting('crop.test.b')::uuid) then raise exception 'Foreign crop harvest visible'; end if;
  update public.sales set unit_price=1 where user_id=current_setting('crop.test.b')::uuid;
  if found then raise exception 'Foreign crop sale editable'; end if;
  rejected:=false;
  begin insert into public.production_records(user_id,production_year,crop,quantity,quantity_unit) values(current_setting('crop.test.b')::uuid,2026,'PEPPER',1,'kg'); exception when insufficient_privilege then rejected:=true; end;
  if not rejected then raise exception 'Crop harvest could be assigned to another account'; end if;
end;
$$;
reset role;
rollback;
