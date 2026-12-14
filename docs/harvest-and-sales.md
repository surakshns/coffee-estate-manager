# Harvest and sales by crop — 15 December 2026

Use **Harvest & sales → Add harvest** or **Sales → Add sale**, then choose the crop. Each record keeps its own product details, quantity and production year. Harvests include a harvest date; sales include the sale date, buyer, selling price and calculated total. Notes are available on both forms.

| Crop | Product details | Quantity | Selling price |
| --- | --- | --- | --- |
| Coffee | Robusta / Arabica; cherry / parchment | Bags and actual kg per bag | ₹ per bag or ₹ per kg |
| Pepper | Pepper | kg or tonnes | ₹ per kg or ₹ per tonne |
| Arecanut | Arecanut | kg | ₹ per kg |

Weight-based quantities allow three decimal places; bag counts, bag weights and prices allow two. One tonne is 1,000 kg. Quantity and price units are independent: **1.25 tonnes of pepper at ₹700/kg totals ₹8,75,000**. Four coffee bags of 50 kg each at ₹200/kg total ₹40,000. The preview and database use matching decimal calculations, rounded once per sale to paise.

## Stock and totals

The Results view and dashboard keep stock separate by crop, coffee variety and coffee form. Remaining stock is calculated in kg from each record's actual bag weight or weight unit. Robusta cherry does not offset Arabica parchment, and no processing conversion is inferred between cherry and parchment. A shortfall is shown for the affected product rather than hidden by another crop's harvest. Missing legacy sale bag weights leave remaining weight unknown.

Crop revenue follows the selected production year, including sales dated in another year. Calendar-year revenue and the dashboard follow the sale date and include every crop. Coffee bag counts include coffee only. Search includes product details, notes, buyer and dates where applicable.

## Existing records and backups

Existing coffee bag quantities, harvest bag weights, prices, buyers, dates, notes and revenue are preserved. Their coffee variety, form and missing sale bag weight remain **not recorded** until explicitly edited. No record is automatically classified as Robusta, Arabica, cherry or parchment. Older bag-only writes remain supported for coffee; an older bag-only editor cannot overwrite a kg/tonne record through bag fields.

CSV backups include the new product, quantity and price-unit fields. Imports restore both modern and legacy CSVs. Totals supplied in a CSV are ignored and recomputed by the database. Invalid crop/unit combinations and contradictory coffee details are rejected before writing.

## Schema and verification

Migration `supabase/migrations/202612150003_multi_crop_harvest_sales.sql` adds the explicit fields, generated sale total, validation constraints and legacy compatibility triggers. Existing account Row Level Security policies remain in force. It was installed in the existing Supabase project on 15 December 2026. Read-only preflight and post-migration checks confirmed unchanged legacy quantities, prices and revenue, preserved account RLS, and the generated totals/compatibility triggers. No real harvest or sale was created during verification. Apply it after earlier migrations for a new installation; no Edge Function update is required.

All **720 tests across 60 files** and the production build pass. Coverage includes all four coffee variety/form combinations, bag and kg prices, pepper tonnes/kg conversions, arecanut kg, product-level stock, legacy edits, CSV restore and decimal rounding. `supabase/tests/multi_crop_harvest_sales.sql` also passes in a disposable PGlite/PostgreSQL database, with migration preservation, generated totals, invalid inputs, compatibility edits and account isolation verified. SQL fixtures must run only in a disposable database.

Frontend changes remain local pending publication through the existing deployment workflow.
