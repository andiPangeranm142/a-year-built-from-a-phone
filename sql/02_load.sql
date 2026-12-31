-- ============================================================================
-- A Year Built From a Phone (DEV New Year Challenge)
-- 02_load.sql - two documented load paths plus post-load validation.
--
--   Path A (bulk): PUT data/events.csv to the internal stage, COPY INTO with
--                  a transform that parses dates and the technologies list.
--   Path B (small): INSERT with PARSE_JSON, for adding or fixing single rows
--                  by hand in Snowsight.
--
-- Reloading without duplicates: use the MERGE upsert in section 4 (preferred)
-- or the TRUNCATE + COPY in section 5 (destructive, read the warning first).
-- ============================================================================

USE ROLE ACCOUNTADMIN;          -- or SYSADMIN
USE WAREHOUSE ARCHIVE_WH;
USE DATABASE YEAR_FROM_A_PHONE;
USE SCHEMA ARCHIVE;

-- ============================================================================
-- PATH A: PUT + COPY INTO from data/events.csv
-- ============================================================================

-- Step A1. Upload the file to the stage.
-- PUT is a client-side command: it runs in SnowSQL (or a driver), NOT in the
-- Snowsight worksheet. In Snowsight, upload instead via
-- Data > Databases > YEAR_FROM_A_PHONE > ARCHIVE > Stages > ARCHIVE_STAGE
-- > "+ Files", then continue from step A2.
-- Replace the local path with the real location of data/events.csv.
--
-- PUT 'file:///path/to/data/events.csv' @ARCHIVE_STAGE
--     AUTO_COMPRESS = TRUE
--     OVERWRITE = TRUE;

-- Confirm what is staged before loading anything.
LIST @ARCHIVE_STAGE;

-- Step A2 (optional but recommended). Dry-run validation of the staged file.
-- VALIDATION_MODE checks the file against the table without loading rows.
-- Note: validation mode does not support the transform SELECT used below, so
-- this checks raw column count and basic parseability only.
--
-- COPY INTO ARCHIVE_EVENTS
--     FROM @ARCHIVE_STAGE/events.csv.gz
--     FILE_FORMAT = (FORMAT_NAME = ARCHIVE_CSV_FORMAT)
--     VALIDATION_MODE = RETURN_ERRORS;

-- Step A3. Load in two steps: COPY INTO a raw landing table, then transform
-- with INSERT ... SELECT. A COPY transform only supports a small function
-- subset; DATE_TRUNC and LOWER inside it fail compilation (verified in
-- Snowsight, 31 Dec 2026), so the transform lives in a normal SELECT where
-- every function works. The raw table also keeps the staged file exactly as
-- received, which makes load problems auditable.
-- The CSV contract (see 01_schema.sql): id,date,title,contest,technologies,
-- status,summary,lesson,evidence_url. The transform:
--   * event_date  = exact day, or NULL when date is month precision (YYYY-MM)
--   * event_month = first of month in both cases
--   * technologies = SPLIT on pipe, producing a real ARRAY
-- ON_ERROR = ABORT_STATEMENT means one bad row fails the whole load instead
-- of silently loading a partial archive.
--
-- Important COPY behavior: Snowflake remembers loaded files for 64 days and
-- skips a file it has already loaded, even if the table was truncated since.
-- For a deliberate reload of the same file add FORCE = TRUE, or prefer the
-- MERGE upsert in section 4 which has no such memory.
CREATE TABLE IF NOT EXISTS ARCHIVE_EVENTS_RAW (
    id VARCHAR, event_date VARCHAR, title VARCHAR, contest VARCHAR,
    technologies VARCHAR, status VARCHAR, summary VARCHAR, lesson VARCHAR,
    evidence_url VARCHAR
)
COMMENT = 'Raw landing table for events.csv exactly as staged. Transform reads from here.';

COPY INTO ARCHIVE_EVENTS_RAW
FROM @ARCHIVE_STAGE/events.csv
FILE_FORMAT = (FORMAT_NAME = ARCHIVE_CSV_FORMAT)
ON_ERROR = ABORT_STATEMENT
PURGE = FALSE;

INSERT INTO ARCHIVE_EVENTS (
    event_id, event_date, event_month, title, contest,
    technologies, status, summary, lesson, evidence_url
)
SELECT
    raw.id,
    TRY_TO_DATE(raw.event_date, 'YYYY-MM-DD'),
    DATE_TRUNC('month',
        COALESCE(TRY_TO_DATE(raw.event_date, 'YYYY-MM-DD'),
                 TRY_TO_DATE(raw.event_date || '-01', 'YYYY-MM-DD'))),
    raw.title,
    raw.contest,
    CASE WHEN raw.technologies IS NULL THEN ARRAY_CONSTRUCT()
         ELSE SPLIT(raw.technologies, '|') END,
    LOWER(TRIM(raw.status)),
    raw.summary,
    raw.lesson,
    raw.evidence_url
FROM ARCHIVE_EVENTS_RAW AS raw
WHERE NOT EXISTS (
    SELECT 1 FROM ARCHIVE_EVENTS AS existing
    WHERE existing.event_id = raw.id
);

-- ============================================================================
-- PATH B: INSERT with PARSE_JSON (single rows, fixes, demos)
-- ============================================================================
-- PARSE_JSON turns a JSON array string into a Snowflake ARRAY value, matching
-- the technologies array in data/events.json one to one.
-- The two rows below are EXAMPLE rows only. They are guarded with NOT EXISTS
-- so re-running this file does not duplicate them, and section 6 shows how to
-- delete them once the real dataset is loaded. Replace the values with real
-- events when using this path for actual data.
INSERT INTO ARCHIVE_EVENTS (
    event_id, event_date, event_month, title, contest,
    technologies, status, summary, lesson, evidence_url
)
SELECT
    'EXAMPLE-001',
    DATE '2026-03-14',
    DATE '2026-03-01',
    'Example Build One',
    'Example Contest',
    PARSE_JSON('["TypeScript", "React"]'),
    'submitted',
    'Example row showing the INSERT path. Not a real event.',
    'Example lesson: ship a small proof early.',
    NULL
WHERE NOT EXISTS (SELECT 1 FROM ARCHIVE_EVENTS WHERE event_id = 'EXAMPLE-001');

INSERT INTO ARCHIVE_EVENTS (
    event_id, event_date, event_month, title, contest,
    technologies, status, summary, lesson, evidence_url
)
SELECT
    'EXAMPLE-002',
    NULL,                       -- month precision only: event_date stays NULL
    DATE '2026-07-01',
    'Example Build Two',
    NULL,
    PARSE_JSON('["Solidity", "TypeScript"]'),
    'awaiting',
    'Example row with month-precision date. Not a real event.',
    'Example lesson: adoption evidence matters more than polish.',
    NULL
WHERE NOT EXISTS (SELECT 1 FROM ARCHIVE_EVENTS WHERE event_id = 'EXAMPLE-002');

-- ============================================================================
-- SECTION 3: Post-load validation. Run after every load; all checks should
-- return zero problem rows (except the intentional counts).
-- ============================================================================

-- 3a. How many events are loaded, and over what span?
SELECT
    COUNT(*)            AS event_count,
    MIN(event_month)    AS first_month,
    MAX(event_month)    AS last_month,
    COUNT(event_date)   AS events_with_exact_day,
    COUNT(*) - COUNT(event_date) AS events_month_precision_only
FROM ARCHIVE_EVENTS;

-- 3b. Unknown status values (anything outside the five-value enum).
SELECT event_id, status
FROM ARCHIVE_EVENTS
WHERE status NOT IN ('won', 'lost', 'submitted', 'awaiting', 'abandoned');

-- 3c. Duplicate ids.
SELECT event_id, COUNT(*) AS row_count
FROM ARCHIVE_EVENTS
GROUP BY event_id
HAVING COUNT(*) > 1;

-- 3d. Rows with an empty technologies array (probably a parsing mistake).
SELECT event_id, title
FROM ARCHIVE_EVENTS
WHERE ARRAY_SIZE(technologies) = 0;

-- 3e. Rows outside the archive year (catches date parse mistakes).
SELECT event_id, event_month
FROM ARCHIVE_EVENTS
WHERE event_month < DATE '2026-01-01' OR event_month > DATE '2026-12-01';

-- ============================================================================
-- SECTION 4: Clean reload with MERGE (preferred).
-- Upserts the staged CSV by event_id: new events insert, changed events
-- update, nothing duplicates. Safe to re-run whenever events.csv changes.
-- Rows deleted from the CSV are NOT deleted here; remove those explicitly so
-- a truncated CSV can never wipe the archive by accident.
-- ============================================================================
MERGE INTO ARCHIVE_EVENTS AS target
USING (
    SELECT
        $1 AS event_id,
        TRY_TO_DATE($2, 'YYYY-MM-DD') AS event_date,
        DATE_TRUNC('month',
            COALESCE(TRY_TO_DATE($2, 'YYYY-MM-DD'),
                     TRY_TO_DATE($2 || '-01', 'YYYY-MM-DD'))) AS event_month,
        $3 AS title,
        $4 AS contest,
        CASE WHEN $5 IS NULL THEN ARRAY_CONSTRUCT() ELSE SPLIT($5, '|') END AS technologies,
        LOWER(TRIM($6)) AS status,
        $7 AS summary,
        $8 AS lesson,
        $9 AS evidence_url
    FROM @ARCHIVE_STAGE/events.csv.gz (FILE_FORMAT => 'ARCHIVE_CSV_FORMAT')
) AS source
ON target.event_id = source.event_id
WHEN MATCHED THEN UPDATE SET
    event_date   = source.event_date,
    event_month  = source.event_month,
    title        = source.title,
    contest      = source.contest,
    technologies = source.technologies,
    status       = source.status,
    summary      = source.summary,
    lesson       = source.lesson,
    evidence_url = source.evidence_url,
    loaded_at    = CURRENT_TIMESTAMP()
WHEN NOT MATCHED THEN INSERT (
    event_id, event_date, event_month, title, contest,
    technologies, status, summary, lesson, evidence_url
) VALUES (
    source.event_id, source.event_date, source.event_month, source.title,
    source.contest, source.technologies, source.status, source.summary,
    source.lesson, source.evidence_url
);

-- ============================================================================
-- SECTION 5: Full reload with TRUNCATE + COPY (destructive alternative).
-- WARNING: TRUNCATE removes every current row. Time Travel can still read the
-- pre-truncate state inside the retention window (1 day by default, see
-- 04_time_capsule.sql), but after that window the old rows are gone.
-- Also remember the COPY load-history behavior from Path A: reloading the
-- same file after TRUNCATE needs FORCE = TRUE or nothing loads.
-- Prefer the MERGE in section 4 unless the table is genuinely corrupt.
-- ============================================================================
-- TRUNCATE TABLE ARCHIVE_EVENTS;
-- (then re-run the COPY INTO from Path A step A3 with FORCE = TRUE added)

-- ============================================================================
-- SECTION 6: Remove the EXAMPLE rows from Path B once real data is loaded.
-- ============================================================================
-- DELETE FROM ARCHIVE_EVENTS WHERE event_id LIKE 'EXAMPLE-%';
