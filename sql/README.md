# Snowflake SQL package: A Year Built From a Phone

This folder is the Snowflake side of **A Year Built From a Phone** (DEV New Year
Challenge, Best Use of Snowflake). It turns the 2026 personal archive dataset
(`data/events.json` / `data/events.csv`) into a small analytical warehouse:
monthly rhythm, outcome distribution, results per technology, a keyword
taxonomy of lessons, a frozen 2026 clone, and a 2027 intentions capsule.

The static site reads a labeled JSON snapshot as its fallback, so the site
works with no Snowflake account at all. This package is what runs in Snowflake
for real analysis, and it has been run for real: on 31 December 2026 the full
package executed in a trial account (Enterprise edition, AWS Asia Pacific
Jakarta), loading 31 entries into `YEAR_FROM_A_PHONE.ARCHIVE`, creating all
eight views, sealing the zero-copy clone at the first load's 16 evidence
links, resyncing the live table to a verified 25 of 31 with evidence, and
verifying that the reader role is refused the base tables. The clone keeps
16 by design, so row drift is zero and evidence drift is nine links. The
deployed site answers live from this warehouse through the key-pair
backend, verified 31 December 2026, with the labelled snapshot kept only as
a fallback. Nothing in this
folder contains a credential, and no real password or key should ever be
added to it.

## Prerequisites

- A Snowflake trial account. The trial runs 30 days with a credit allowance
  (historically $400 in credits) and needs no credit card to start. The trial
  user holds the `ACCOUNTADMIN` role, which the setup file needs.
- The dataset file `data/events.csv` from this project, with the header
  `id,date,title,contest,technologies,status,summary,lesson,evidence_url`.
  `date` is `YYYY-MM-DD` when the day is known and `YYYY-MM` when only the
  month is known. `technologies` is pipe separated, for example
  `TypeScript|React`. `status` is one of `won`, `lost`, `submitted`,
  `awaiting`, `abandoned`.
- Either Snowsight (the web UI) alone, or Snowsight plus SnowSQL if you want
  the `PUT` upload path. Snowsight can upload the CSV to the stage through
  the UI, so SnowSQL is optional.

## Run order in Snowsight

Run the files in number order. For each file: open Snowsight, create a SQL
worksheet, paste the file, select all, and run. Check the verification output
at the end of each file before moving on.

1. **`00_setup.sql`** creates the `ARCHIVE_READER` role, a resource monitor
   capped at 10 credits per month, the X-Small warehouse `ARCHIVE_WH`
   (auto-suspend after 60 idle seconds), the database `YEAR_FROM_A_PHONE`,
   and the schema `ARCHIVE`.
   Verify: the three `SHOW` statements at the end list the warehouse, the
   monitor, and the reader role grants.
2. **`01_schema.sql`** creates the `ARCHIVE_EVENTS` table, the CSV file
   format, and the internal stage `ARCHIVE_STAGE`.
   Verify: `DESCRIBE TABLE` shows the 11 columns; the stage listing is empty
   before the first upload.
3. **Upload the data.** In Snowsight go to Data, then Databases, then
   `YEAR_FROM_A_PHONE`, then `ARCHIVE`, then Stages, then `ARCHIVE_STAGE`,
   and use "+ Files" to upload `data/events.csv`. With SnowSQL instead, run
   the commented `PUT` command at the top of `02_load.sql`.
   Verify: `LIST @ARCHIVE_STAGE;` shows the staged file. Uploaded through
   the Snowsight UI it keeps its name, `events.csv` (verified 31 December
   2026, 9,488 bytes); uploaded with `PUT` it arrives as `events.csv.gz`.
   Point the `COPY` in `02_load.sql` at whichever name the listing shows.
4. **`02_load.sql`** loads the CSV in two steps (Path A): `COPY INTO` the
   raw landing table `ARCHIVE_EVENTS_RAW`, then `INSERT ... SELECT` with the
   transform into `ARCHIVE_EVENTS`. The transform cannot live inside the
   `COPY`, because `DATE_TRUNC` and `LOWER` are not supported in a `COPY`
   transform; both compile errors were hit and recorded in Snowsight on
   31 December 2026 before this shape was adopted. The file also shows the
   `INSERT` with `PARSE_JSON` path for single rows (Path B, example rows
   only), and runs validation queries.
   Verify: the row count matches the dataset (31 in the verified run); the
   unknown-status, duplicate id, empty-technologies, and out-of-year checks
   all return zero rows.
   Delete the `EXAMPLE-%` rows with the statement in section 6 once real
   data is in. For later dataset updates, re-upload the CSV and run the
   `MERGE` upsert in section 4 instead of reloading from scratch.
5. **`03_analytics.sql`** creates eight views (`V_MONTHLY_RHYTHM`,
   `V_STATUS_DISTRIBUTION`, `V_TECHNOLOGY_RESULTS`, `V_EVENT_LESSON_THEMES`,
   `V_LESSON_TAXONOMY`, `V_CONTEST_RESULTS`, `V_ARCHIVE_SUMMARY`,
   `V_SHIPPING_PACE`) and runs the standalone
   questions: busiest month, overall decided win rate, longest active-month
   streak.
   Verify: `V_MONTHLY_RHYTHM` shows all 12 months of 2026, including zeros.
   In the verified run the summary read 31 total, 1 won, 7 lost, 22 still
   open, 1 abandoned, 16 with evidence in the first load, span 78 days,
   decided win rate 0.125. A later audit gained nine public evidence links,
   and the `MERGE` resync in `02_load.sql` section 4 was run on
   31 December 2026. The live summary then verified 31 total, 1 won, 7 lost,
   22 still open, 1 abandoned, 25 with evidence, span 78 days, and decided
   win rate 0.125; six entries have no public link. The taxonomy read
   proof 13,
   polish 6, other 6, adoption 5, scope 4, timing 4; pace read median gap
   1 day, longest silence 27 days,
   densest seven days 10 entries from 14 December, 2.78 entries per week.
6. **`04_time_capsule.sql`** demonstrates Time Travel reads, freezes 2026 as
   the zero-copy clone `ARCHIVE_EVENTS_2026_CAPSULE`, creates the
   `CAPSULE_2027` intentions table, and compares 2026 lessons against 2027
   intentions theme by theme.
   Verify: the drift query shows zero row drift right after cloning. In the
   verified run the clone and the live table both held 31 rows. The clone
   remains sealed at 16 evidence links after the live table was resynced to
   25, so the nine-link evidence drift is deliberate. `CAPSULE_2027` was
   created empty with no example intentions
   inserted, and a Time Travel read 60 seconds back returned 31 rows. A
   Time Travel read from before the table existed errors, as it should.
7. **`05_reader_access.sql`** prepares read-only backend access: `SELECT`
   grants on the eight views only for `ARCHIVE_READER`, and the allowlisted
   query shapes a backend should expose. The `ARCHIVE_BACKEND_READER`
   service user authenticates with key-pair JWT, so no password exists for
   it; only the public key is registered in Snowflake and the private key
   stays in the hosting platform secret store.
   Verify: switch the worksheet role to `ARCHIVE_READER` and run
   `USE SECONDARY ROLES NONE;` first, because secondary roles union their
   privileges and would let the table query through. Selecting from a view
   then succeeds and selecting from `ARCHIVE_EVENTS` fails with an access
   control error, exactly as verified on 31 December 2026, when
   `SHOW GRANTS TO ROLE ARCHIVE_READER` returned 11 grants: usage on the
   warehouse, database, and schema, plus `SELECT` on the eight views.
   Restore with `USE ROLE ACCOUNTADMIN;` and `USE SECONDARY ROLES ALL;`
   afterwards.

Every file is idempotent or guarded so it can be re-run safely: setup uses
`IF NOT EXISTS`, views use `CREATE OR REPLACE`, example inserts check
`NOT EXISTS`, and destructive statements (truncate, drop, undrop, example
cleanup) are commented out and must be run deliberately.

## Credit estimate (honest)

- The warehouse is X-Small: 1 credit per hour while running, billed per
  second after a 60 second minimum each time it starts.
- Auto-suspend is 60 seconds, so an idle warehouse stops billing about a
  minute after the last query. A typical Snowsight session of running these
  files costs roughly one to a few billed minutes, i.e. a small fraction of
  one credit.
- The dataset is a few hundred rows at most. Storage is negligible, and the
  zero-copy clone costs no extra storage until the clone and the source
  diverge.
- The resource monitor caps the warehouse at 10 credits per month and
  suspends it at the cap, so even a forgotten session cannot quietly burn
  the trial allowance. Realistically this whole package runs for well under
  1 credit total; the cap exists for accidents, not for expected use.

## Limitations, stated plainly

- **Trial lifetime.** The trial ends after 30 days (or when its credits run
  out). Without conversion to a paid account, the database, clone, and
  capsule disappear with the account. The durable archive is
  `data/events.json` and `data/events.csv` in the project repository;
  Snowflake here is the analytical layer, not the only copy.
- **Time Travel window.** Retention is set to 1 day, the Standard edition
  maximum. The trial's Enterprise edition allows raising it to at most 90
  days, but that does not survive a downgrade, and retained history bills as
  storage. Time Travel is a short undo window, not a backup.
- **AI features.** Snowflake Cortex AI functions are not used in this
  package. On a trial without a payment method they may be unavailable or
  restricted, and the lesson taxonomy here is deliberately plain keyword
  matching in SQL: auditable, free, and honest about being a heuristic.
- **Small numbers.** One person's year means small counts. Win rates are
  computed over decided events only (won plus lost) and always shown next to
  their raw counts. Treat every rate as description, not statistical proof.
- **Warehouse loaded, site live.** The warehouse run is done and verified,
  and the site is deployed at https://a-year-built-from-a-phone.andipangeranm142.workers.dev.
  `worker/index.js` in the project root implements the query allowlist
  against the Snowflake SQL API, signing key-pair JWTs as
  `ARCHIVE_BACKEND_READER` with the private key held as a platform secret.
  All six explorer questions returned live warehouse rows through the
  deployed site on 31 December 2026. The labelled snapshot remains only as
  a fallback, and a result is labelled live only when rows actually return
  from the warehouse.
- **Credentials.** Never store a real private key in this repository. The
  public key fingerprint is plain configuration; the private key belongs
  only in the hosting platform secret store.
