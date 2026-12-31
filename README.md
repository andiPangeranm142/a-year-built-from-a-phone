# A Year Built From a Phone

A personal archive of a builder's 2026, made for the DEV New Year Challenge
(Build Your 2026 Archive prompt, Best Use of Snowflake category).

This year did not start in January. The first public repository appeared on
14 October 2026, and then the year exploded: 31 recorded entries across the
78 calendar days to 30 December 2026, with 39 public repositories on the
GitHub account by 31 December 2026. Most year in review pages keep only the
wins. This one keeps everything: the shipped entries, the losses, the
abandoned draft, and the results still waiting for an answer, each with the
lesson it left behind. All of it was built, reviewed, recorded, and submitted
from an iPhone 15, with no laptop.

## What is inside

- **Archive**: browse and search every recorded entry, filtered by month,
  result status, and technology. Each entry opens a detail view with what was
  built, the lesson kept, and a public evidence link where one exists.
- **Patterns**: the shape of the year computed from the same dataset, monthly
  shipping rhythm across all twelve months, shipping pace (median gap, the
  27 day longest silence, the densest week), result distribution, the
  technologies that carried it, and the lesson taxonomy. January to
  September stay in the chart as empty months, because the late start is
  part of the record.
- **Snowflake**: a warehouse question explorer. Six questions (rhythm, pace,
  outcomes, technology, lessons, contests) each show the real SQL against
  the analytical views, a result table, and the insight it carries. The
  explorer is connected to the live warehouse: each result carries a badge
  saying whether the warehouse or the snapshot fallback answered. A
  zero-copy clone seals 2026 before the 2027 chapter starts. The warehouse
  itself was loaded and verified on 31 December 2026; see the verified run
  below. Live demo: https://a-year-built-from-a-phone.andipangeranm142.workers.dev
- **Capsule**: seal one intention for 2027 with an opening date and the
  lesson theme it answers, using the same theme vocabulary as the warehouse
  taxonomy. It is stored only in the visitor's browser.
- **About**: why the archive exists, a two minute verification path, the
  architecture in one line, plus a full export of the ledger as Markdown or
  JSON.

## Data honesty

The dataset (`data/events.json`, `data/events.csv`) holds 31 entries compiled
from the builder's own project records and public repositories, from the first
public repository on 14 October 2026 to the last recorded entry on
30 December 2026, a span of 78 calendar days counting both endpoints. The
GitHub account held 39 public repositories on 31 December 2026, verified
against GitHub that day; only two of them predate November. Statuses are a
snapshot from 31 December 2026: 1 won, 7 lost, 1 abandoned, 11 awaiting a
result, and 11 submitted. Twenty-five of the 31 entries carry a public
evidence link; the other six have no public link and are labelled as such in
the interface. The live warehouse table was resynced with `MERGE` on
31 December 2026 and verified at 25 of 31 with evidence. The sealed capsule
clone deliberately keeps the earlier 16-link snapshot, so the nine-link gap
is recorded evidence drift, not a pending correction. Win rates are computed
only over decided results
and are always shown next to the raw counts.

## Architecture

Static site, no build step, no framework, no tracking.

- `index.html`, `styles.css`, `app.js`: the five views behind one navigation,
  hash routed, mobile first.
- `lib/archive-core.js`: pure logic with no DOM access. Filtering, search,
  aggregation, export, and capsule validation live here so they can be unit
  tested in Node.
- `lib/data-loader.js`: the single data entry point. Today it loads the
  committed snapshot and labels it as a snapshot fallback.
- `lib/warehouse-queries.js`: the question allowlist shared by the site and
  the backend. Each question is defined once: the SQL shown to the visitor,
  the view it reads, and the result columns.
- `worker/index.js` and `functions/api/questions.js`: the read-only backend
  (Cloudflare Worker, with the same handler kept as a Pages Function). It
  accepts a question id and nothing else, runs the fixed statement through
  the Snowflake SQL API, caches live answers for five minutes, and returns
  a labelled snapshot fallback when no credential is configured.
  Authentication is key-pair JWT as the `ARCHIVE_BACKEND_READER` service
  user, which holds only the views-only `ARCHIVE_READER` role. The private
  key is a platform secret (`SNOWFLAKE_PRIVATE_KEY`); account, user, and
  public key fingerprint are plain configuration. A legacy token mode
  (`SNOWFLAKE_TOKEN`) remains supported. No secret lives in this repo.
- `lib/snowflake-jwt.js`: RS256 key-pair JWT signing with WebCrypto, unit
  tested against a key pair generated inside the test run.
- `data/`: the archive dataset in JSON and CSV.
- `sql/`: the Snowflake package, numbered and runnable in order.
- `tests/`: Node tests for the core logic.
- `docs/qa/`: QA screenshots at phone and desktop widths.

## Run locally

```bash
python3 -m http.server 8026
# then open http://127.0.0.1:8026
```

Run the tests:

```bash
node --test tests/
```

## Snowflake setup

The full step by step lives in [`sql/README.md`](sql/README.md). In short:

1. Create a Snowflake trial account. No payment method is needed to start,
   and the trial historically includes free credits for 30 days. Confirm the
   current terms on the official trial page before signing up.
2. In Snowsight, run the files in `sql/` in order: `00_setup.sql` creates the
   database, schema, XS warehouse with 60 second auto-suspend, a resource
   monitor with a small monthly credit cap, and a read-only role.
3. `01_schema.sql` creates the `ARCHIVE_EVENTS` table, CSV file format, and
   internal stage.
4. Upload `data/events.csv` to the stage and run `02_load.sql`. The load is
   two steps: `COPY INTO` lands the file in the raw table
   `ARCHIVE_EVENTS_RAW`, then `INSERT ... SELECT` transforms it into
   `ARCHIVE_EVENTS`. A one step `COPY` transform cannot do this job, because
   `DATE_TRUNC` and `LOWER` are not supported inside a `COPY` transform;
   both failures were verified in Snowsight on 31 December 2026. The file
   then validates the result and can reload without duplicates through a
   `MERGE` upsert.
5. `03_analytics.sql` creates eight analytical views: monthly rhythm with a
   full twelve month spine, status distribution, results per technology,
   lesson taxonomy, results per contest, a one row archive summary, and
   shipping pace with gaps, longest silence, and densest week.
6. `04_time_capsule.sql` shows Time Travel queries and seals the year with a
   zero-copy clone, then opens the `CAPSULE_2027` table for the next chapter.
7. `05_reader_access.sql` grants the `ARCHIVE_READER` role `SELECT` on the
   analytical views only, never on the base tables, with an allowlisted
   query pattern. The `ARCHIVE_BACKEND_READER` service user authenticates
   with key-pair JWT, so no password exists for it.

No credential belongs in this repository. The private key lives only in the
hosting platform secret store; the public key fingerprint is configuration,
not a secret.

## Verified warehouse run, 31 December 2026

This package was run end to end in a real Snowflake trial account
(Enterprise edition, AWS Asia Pacific Jakarta) on 31 December 2026. The
account identifier and every credential stay out of this repository.

- Database `YEAR_FROM_A_PHONE`, schema `ARCHIVE`, warehouse `ARCHIVE_WH`
  (X-Small, auto-suspend 60 seconds), resource monitor capped at 10 credits
  per month.
- `events.csv` was staged and loaded in two steps: `COPY INTO` the raw
  landing table `ARCHIVE_EVENTS_RAW`, then `INSERT ... SELECT` into
  `ARCHIVE_EVENTS`. Validation returned 31 entries from 14 October to
  30 December 2026, a span of 78 days: 11 submitted, 11 awaiting, 7 lost,
  1 won, 1 abandoned, 16 with an evidence link in the first load, decided
  win rate 0.125. Unknown statuses, duplicate ids, empty technologies, and
  out of year rows all returned zero. A later audit found nine more public
  evidence links. The live table was then resynced with `MERGE` on
  31 December 2026, and `V_ARCHIVE_SUMMARY` verified 31 total, 1 won, 7 lost,
  22 still open, 1 abandoned, 25 with evidence, span 78 days, and decided
  win rate 0.125. Six entries still have no public link.
- All eight analytical views were created and answered. The lesson taxonomy
  returned proof 13, polish 6, other 6, adoption 5, scope 4, timing 4.
  Shipping pace returned a median gap of 1 day, the longest silence at
  27 days (18 October to 14 November), the densest seven days at 10 entries
  starting 14 December, and 2.78 entries per week. Comparing the warehouse
  against the site computation caught one real bug in the pace view, a
  duplicated window start date inflating the densest week; it was fixed in
  both places and re-verified at 10.
- The zero-copy clone `ARCHIVE_EVENTS_2026_CAPSULE` was sealed at 31 rows
  and 16 evidence links. After the live resync it still holds 31 rows and
  16 evidence links, while live `ARCHIVE_EVENTS` holds 31 rows and 25
  evidence links. Row drift is zero; the nine-link evidence drift is
  deliberate and shows exactly what the later audit added. `CAPSULE_2027`
  exists and is still empty. A Time Travel read 60 seconds back returned
  all 31 rows.
- `ARCHIVE_READER` holds 11 grants: usage on the warehouse, database, and
  schema, plus `SELECT` on the eight views. With secondary roles switched
  off, selecting from a view succeeded and selecting from `ARCHIVE_EVENTS`
  and `ARCHIVE_EVENTS_RAW` was refused by Snowflake. The boundary is
  verified, not assumed.
- The live path is deployed and verified: the Cloudflare Worker at
  https://a-year-built-from-a-phone.andipangeranm142.workers.dev signs key-pair JWTs as `ARCHIVE_BACKEND_READER`, the
  views-only service user. On 31 December 2026 all six explorer questions
  returned live warehouse rows through the deployed site (rhythm 12 rows,
  pace 1, outcomes 5, technology 10, lessons 1, contests 12), each labelled
  as a live warehouse result. The committed snapshot remains only as a
  labelled fallback for when the warehouse does not answer.

## Limitations, stated plainly

- Every explorer result carries its source badge. Live results are only
  labelled live when rows actually come back from the warehouse; if the
  warehouse does not answer, the page falls back to the committed snapshot
  and says so on the badge.
- A trial warehouse stops when the trial ends. The durable archive is the
  dataset in this repository; the warehouse is the analytical layer on top.
- The lesson taxonomy in SQL is a transparent keyword heuristic, not machine
  learning, and it is documented as such.
- Entry dates are the recorded submission or result dates from project
  records. They are labelled as recorded dates, not as a uniform event type.
- The capsule is stored in the visitor's own browser. Clearing site data
  clears the capsule.

## License

MIT. See `LICENSE`.
