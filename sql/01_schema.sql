-- ============================================================================
-- A Year Built From a Phone (DEV New Year Challenge)
-- 01_schema.sql - the archive table, CSV file format, and internal stage.
--
-- Prerequisite: 00_setup.sql has run (database, schema, warehouse exist).
-- Idempotent: CREATE ... IF NOT EXISTS throughout. Note that re-running this
-- file will NOT change columns of an existing table; use ALTER TABLE for
-- deliberate schema changes so loaded data is never silently dropped.
-- ============================================================================

USE ROLE ACCOUNTADMIN;          -- or SYSADMIN, which owns the objects from 00
USE WAREHOUSE ARCHIVE_WH;
USE DATABASE YEAR_FROM_A_PHONE;
USE SCHEMA ARCHIVE;

-- ----------------------------------------------------------------------------
-- ARCHIVE_EVENTS: one row per 2026 event (contest entry, submission, result,
-- abandoned attempt). Source of truth for the dataset is data/events.json in
-- the project repository; this table is the analytical copy loaded from
-- data/events.csv (see 02_load.sql).
--
-- Date handling is deliberately honest about precision:
--   * event_date  is set only when the source knows the exact day.
--   * event_month is always set (first day of the month) so monthly rhythm
--     analytics never drop month-precision events.
--
-- Constraint honesty: Snowflake enforces NOT NULL. PRIMARY KEY and CHECK are
-- declared for documentation and tooling; do not rely on them as the only
-- guard. The validation queries in 02_load.sql are the authoritative check
-- for duplicate ids and unknown status values after every load.
--
-- No CLUSTER BY: the table holds at most a few hundred rows, so clustering
-- would add cost with zero query benefit. Micro-partition pruning is already
-- more than fast enough at this size.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ARCHIVE_EVENTS (
    event_id     VARCHAR       NOT NULL,
    event_date   DATE,
    event_month  DATE          NOT NULL,
    title        VARCHAR       NOT NULL,
    contest      VARCHAR,
    technologies ARRAY         NOT NULL,
    status       VARCHAR       NOT NULL,
    summary      VARCHAR,
    lesson       VARCHAR,
    evidence_url VARCHAR,
    loaded_at    TIMESTAMP_NTZ NOT NULL DEFAULT CURRENT_TIMESTAMP(),
    CONSTRAINT pk_archive_events PRIMARY KEY (event_id),
    CONSTRAINT ck_archive_events_status CHECK (
        status IN ('won', 'lost', 'submitted', 'awaiting', 'abandoned')
    ),
    CONSTRAINT ck_archive_events_month_start CHECK (
        event_month = DATE_TRUNC('month', event_month)
    )
)
DATA_RETENTION_TIME_IN_DAYS = 1
COMMENT = 'One row per 2026 build event. Loaded from data/events.csv; see 02_load.sql.';

COMMENT ON COLUMN ARCHIVE_EVENTS.event_id     IS 'Stable id from data/events.json (id field). Never reuse an id for a different event.';
COMMENT ON COLUMN ARCHIVE_EVENTS.event_date   IS 'Exact event day when known; NULL when the source only knows the month.';
COMMENT ON COLUMN ARCHIVE_EVENTS.event_month  IS 'First day of the event month. Always set; monthly analytics group by this column.';
COMMENT ON COLUMN ARCHIVE_EVENTS.title        IS 'Build or event title, for example the project name.';
COMMENT ON COLUMN ARCHIVE_EVENTS.contest      IS 'Contest or program the event belongs to; NULL for non-contest events.';
COMMENT ON COLUMN ARCHIVE_EVENTS.technologies IS 'Semi-structured ARRAY of technology names, for example ["TypeScript", "React"]. Flatten with LATERAL FLATTEN.';
COMMENT ON COLUMN ARCHIVE_EVENTS.status       IS 'One of: won, lost, submitted, awaiting, abandoned.';
COMMENT ON COLUMN ARCHIVE_EVENTS.summary      IS 'Short factual summary of what happened.';
COMMENT ON COLUMN ARCHIVE_EVENTS.lesson       IS 'Lesson learned, in plain words. Keyword taxonomy in 03_analytics.sql reads this column.';
COMMENT ON COLUMN ARCHIVE_EVENTS.evidence_url IS 'Public evidence link (submission page, repo, post). NULL when there is none.';
COMMENT ON COLUMN ARCHIVE_EVENTS.loaded_at    IS 'When this row was loaded into Snowflake. Set by default; not part of the source dataset.';

-- ----------------------------------------------------------------------------
-- CSV file format for data/events.csv.
-- Contract (header row, exactly these columns in this order):
--   id,date,title,contest,technologies,status,summary,lesson,evidence_url
--   * date is YYYY-MM-DD when the day is known, otherwise YYYY-MM.
--   * technologies is pipe separated, for example: TypeScript|React|Solidity
--     (pipe, not comma, so the CSV needs no nested quoting for the list).
--   * Empty fields load as NULL.
-- ----------------------------------------------------------------------------
CREATE FILE FORMAT IF NOT EXISTS ARCHIVE_CSV_FORMAT
    TYPE = CSV
    FIELD_DELIMITER = ','
    SKIP_HEADER = 1
    FIELD_OPTIONALLY_ENCLOSED_BY = '"'
    TRIM_SPACE = TRUE
    EMPTY_FIELD_AS_NULL = TRUE
    NULL_IF = ('NULL', 'null', '')
    DATE_FORMAT = 'YYYY-MM-DD'
    ERROR_ON_COLUMN_COUNT_MISMATCH = TRUE
    COMMENT = 'Format for data/events.csv. Technologies column is pipe separated.';

-- ----------------------------------------------------------------------------
-- Internal stage: files uploaded here are stored inside Snowflake (encrypted
-- at rest by default) and loaded with COPY INTO in 02_load.sql. No external
-- cloud bucket or credentials are involved.
-- ----------------------------------------------------------------------------
CREATE STAGE IF NOT EXISTS ARCHIVE_STAGE
    FILE_FORMAT = ARCHIVE_CSV_FORMAT
    COMMENT = 'Internal stage for events.csv uploads.';

-- Verification: structure should match the column list above.
DESCRIBE TABLE ARCHIVE_EVENTS;
LIST @ARCHIVE_STAGE;
