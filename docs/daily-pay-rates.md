# Daily pay rate history — 15 December 2026

In **Labour → Workers → Pay rate**, choose **Effective from**, enter the daily amount and save. For example, a change effective **1 June 2026** preserves the rate through **31 May 2026**. It remains active through later months and years until the next effective date. The history displays each period's end as the day before the following change; the latest period says **until next change**. Selecting an existing effective date edits that period without replacing other changes.

Payments are weekly. Each new payment uses the rate effective on its **Wednesday payment date**. The app does not split attendance across rates within a week. Saved weekly payments retain their own recorded rate and amount, including when reopened or saved again. Existing legacy wages keep their exact saved amount when their attendance is unchanged.

## Data and backups

`labour_daily_rates.effective_from` identifies each account's rate changes, with uniqueness by account and date. Existing annual settings were backfilled to 1 January of their recorded year. Earlier dates without a setting use the existing ₹450 default; future changes never apply early. The date range is 2000–2200. Account Row Level Security remains in force.

CSV exports include every effective date, its compatibility year and daily amount. New imports match by effective date. Older `rate_year,daily_rate` CSVs still import as 1 January changes. Conflicting years, impossible dates and repeated effective dates are rejected before writing.

## Installation and verification

Apply `202612150001_effective_labour_daily_rates.sql` after the earlier labour migrations. It adds/backfills effective dates and replaces annual uniqueness without rewriting weekly wages. Apply `202612150002_daily_rate_integrity.sql` as well: it adds the existing financial integrity constraint when absent in an older SQL Editor installation, preserving all recorded rates. The original dated-rate migration was already installed in the existing project and its date trigger and constraints were verified against the tested implementation. The integrity migration was activated on 15 December 2026; database-computed snapshots confirmed that all existing rate settings and saved wages remained unchanged. Final frontend changes remain local pending publication.

All 705 application tests and the production build pass. Regression coverage includes the June boundary, cross-year carry-forward, later changes, saved rate snapshots, exact effective-date saves and modern/legacy CSVs. The SQL regression `supabase/tests/effective_labour_daily_rates.sql` passes in a disposable PGlite/PostgreSQL database with the relevant migrations applied unchanged. It checks account isolation, multiple dates, validations, exact-date upserts and unchanged wage/completion snapshots. Both existing and missing finite-rate constraints were exercised. Run SQL regression fixtures only in a disposable database.
