-- ============================================================================
-- A Year Built From a Phone (DEV New Year Challenge)
-- 04_time_capsule.sql - Time Travel, zero-copy clone of 2026, the 2027
--                       capsule table, and 2026 vs 2027 comparison queries.
--
-- The idea: at the end of 2026 the archive is frozen as a zero-copy clone.
-- 2027 intentions live in their own table. A year later, the same queries
-- can compare what 2026 taught against what 2027 intended and did.
-- ============================================================================

USE ROLE ACCOUNTADMIN;          -- or SYSADMIN
USE WAREHOUSE ARCHIVE_WH;
USE DATABASE YEAR_FROM_A_PHONE;
USE SCHEMA ARCHIVE;

-- ============================================================================
-- SECTION 1: Time Travel - reading the table as it was
-- ============================================================================
-- Honest limits first:
--   * Time Travel only reaches back DATA_RETENTION_TIME_IN_DAYS, which this
--     project sets to 1 day (00_setup.sql / 01_schema.sql). That is the
--     maximum on Standard edition. A Snowflake trial runs on Enterprise
--     edition, where retention can be raised to at most 90 days, but the
--     higher setting does not survive a downgrade to Standard, and retained
--     history counts toward storage billing.
--   * After the retention window, data enters Fail-safe for 7 days, which
--     only Snowflake support can recover from, then it is deleted. Fail-safe
--     is not queryable and is not a backup strategy.
--   * Time Travel is therefore a short undo window, not the archive itself.
--     The durable archive is data/events.json and data/events.csv in the
--     project repository; the clone in section 2 is a frozen snapshot inside
--     this account only. If the trial ends without conversion, the account
--     and everything in it goes away.
-- To widen the undo window during the trial (Enterprise only):
--   ALTER TABLE ARCHIVE_EVENTS SET DATA_RETENTION_TIME_IN_DAYS = 7;

-- Q: What did the archive look like one hour ago?
SELECT COUNT(*) AS events_one_hour_ago
FROM ARCHIVE_EVENTS AT (TIMESTAMP => DATEADD(hour, -1, CURRENT_TIMESTAMP()));

-- Q: What did it look like 30 minutes ago, by offset in seconds?
SELECT COUNT(*) AS events_30_min_ago
FROM ARCHIVE_EVENTS AT (OFFSET => -1800);

-- Q: What did it look like just before a specific statement ran?
-- Replace the placeholder with a real query id from Snowsight query history.
-- SELECT COUNT(*) AS events_before_statement
-- FROM ARCHIVE_EVENTS BEFORE (STATEMENT => '<query-id-from-history>');

-- Q: Which rows changed in the last day? (Current rows vs the state 24 hours
-- ago. Only meaningful inside the retention window; on a fresh load the
-- "yesterday" side may not exist yet and this returns an error or empty set,
-- which is expected, not data loss.)
-- SELECT event_id, status AS status_now
-- FROM ARCHIVE_EVENTS
-- WHERE event_id NOT IN (
--     SELECT event_id FROM ARCHIVE_EVENTS
--     AT (TIMESTAMP => DATEADD(day, -1, CURRENT_TIMESTAMP()))
-- );

-- Restoring after a mistake, two patterns (both commented: run deliberately,
-- never as part of a routine script):
--
-- Pattern 1, dropped table: UNDROP restores the table with its data, inside
-- the retention window.
--   DROP TABLE ARCHIVE_EVENTS;        -- the accident
--   UNDROP TABLE ARCHIVE_EVENTS;      -- the fix
--
-- Pattern 2, bad update or truncate: clone the table as it was at a past
-- timestamp into a recovery table, inspect it, then swap or copy rows back.
--   CREATE TABLE ARCHIVE_EVENTS_RECOVERY
--       CLONE ARCHIVE_EVENTS
--       AT (TIMESTAMP => DATEADD(hour, -2, CURRENT_TIMESTAMP()));

-- ============================================================================
-- SECTION 2: Zero-copy clone - freeze 2026
-- ============================================================================
-- A clone shares the underlying micro-partitions with the source table, so it
-- is created instantly and costs no extra storage until either side changes;
-- only the diverged data is billed. From creation onward the clone is fully
-- independent: later loads into ARCHIVE_EVENTS never touch the capsule.
-- Run this once the 2026 dataset is final. IF NOT EXISTS makes re-runs safe,
-- which also means re-running will NOT refresh an existing capsule; to
-- re-freeze deliberately, drop the capsule table first and re-run.
CREATE TABLE IF NOT EXISTS ARCHIVE_EVENTS_2026_CAPSULE
    CLONE ARCHIVE_EVENTS;

COMMENT ON TABLE ARCHIVE_EVENTS_2026_CAPSULE IS
    'Frozen zero-copy clone of ARCHIVE_EVENTS: the 2026 archive as sealed. Do not load into this table.';

-- The same trick works at schema or database level if the whole archive
-- (table plus views) should be frozen together:
--   CREATE SCHEMA ARCHIVE_2026_CAPSULE CLONE ARCHIVE;
--   CREATE DATABASE YEAR_FROM_A_PHONE_2026 CLONE YEAR_FROM_A_PHONE;

-- ============================================================================
-- SECTION 3: CAPSULE_2027 - intentions for the next year
-- ============================================================================
-- One row per intention, themed with the same vocabulary as the lesson
-- taxonomy in 03_analytics.sql (adoption, proof, scope, polish, timing) so
-- 2026 lessons and 2027 intentions can be compared theme by theme.
CREATE TABLE IF NOT EXISTS CAPSULE_2027 (
    intention_id   VARCHAR       NOT NULL,
    theme          VARCHAR       NOT NULL,
    intention      VARCHAR       NOT NULL,
    target_date    DATE,
    success_signal VARCHAR,
    status         VARCHAR       NOT NULL DEFAULT 'planned',
    created_at     TIMESTAMP_NTZ NOT NULL DEFAULT CURRENT_TIMESTAMP(),
    CONSTRAINT pk_capsule_2027 PRIMARY KEY (intention_id),
    CONSTRAINT ck_capsule_2027_theme CHECK (
        theme IN ('adoption', 'proof', 'scope', 'polish', 'timing', 'other')
    ),
    CONSTRAINT ck_capsule_2027_status CHECK (
        status IN ('planned', 'in_progress', 'done', 'dropped')
    )
)
DATA_RETENTION_TIME_IN_DAYS = 1
COMMENT = '2027 intentions written against 2026 lessons. Themes match V_LESSON_TAXONOMY.';

COMMENT ON COLUMN CAPSULE_2027.theme          IS 'Lesson theme this intention answers: adoption, proof, scope, polish, timing, or other.';
COMMENT ON COLUMN CAPSULE_2027.intention      IS 'The intention in plain words, written at the start of 2027.';
COMMENT ON COLUMN CAPSULE_2027.success_signal IS 'Observable signal that would prove the intention was met. Decided up front, not after the fact.';
COMMENT ON COLUMN CAPSULE_2027.status         IS 'planned, in_progress, done, or dropped. Updated during 2027, never rewritten to hide a miss.';

-- Example intentions only, guarded so re-runs do not duplicate them.
-- Replace with real intentions before sealing the capsule, then delete the
-- EXAMPLE rows: DELETE FROM CAPSULE_2027 WHERE intention_id LIKE 'EXAMPLE-%';
INSERT INTO CAPSULE_2027 (intention_id, theme, intention, target_date, success_signal)
SELECT 'EXAMPLE-2027-001', 'adoption',
       'Example: every build ships with one named outside tester before submission.',
       DATE '2027-12-31',
       'Tester evidence attached to each submission.'
WHERE NOT EXISTS (SELECT 1 FROM CAPSULE_2027 WHERE intention_id = 'EXAMPLE-2027-001');

INSERT INTO CAPSULE_2027 (intention_id, theme, intention, target_date, success_signal)
SELECT 'EXAMPLE-2027-002', 'proof',
       'Example: every claim in a submission links to a rerunnable test or live page.',
       DATE '2027-12-31',
       'No submission claim without an evidence link.'
WHERE NOT EXISTS (SELECT 1 FROM CAPSULE_2027 WHERE intention_id = 'EXAMPLE-2027-002');

-- ============================================================================
-- SECTION 4: Comparing the sealed 2026 archive with the 2027 capsule
-- ============================================================================

-- Q: Side by side, what does each side hold right now?
SELECT '2026 archive (sealed clone)' AS source, COUNT(*) AS rows_held
FROM ARCHIVE_EVENTS_2026_CAPSULE
UNION ALL
SELECT '2026 archive (live table)', COUNT(*)
FROM ARCHIVE_EVENTS
UNION ALL
SELECT '2027 capsule (intentions)', COUNT(*)
FROM CAPSULE_2027;

-- Q: Did the 2027 intentions answer the themes 2026 taught most?
-- Left side: how often each theme appeared in 2026 lessons.
-- Right side: how many 2027 intentions target that theme, and their status.
-- A theme with many lessons and zero intentions is the gap to notice.
WITH lesson_themes AS (
    SELECT 'adoption' AS theme, adoption AS lesson_count FROM V_LESSON_TAXONOMY
    UNION ALL SELECT 'proof',  proof  FROM V_LESSON_TAXONOMY
    UNION ALL SELECT 'scope',  scope  FROM V_LESSON_TAXONOMY
    UNION ALL SELECT 'polish', polish FROM V_LESSON_TAXONOMY
    UNION ALL SELECT 'timing', timing FROM V_LESSON_TAXONOMY
    UNION ALL SELECT 'other',  other  FROM V_LESSON_TAXONOMY
)
SELECT
    lesson_themes.theme,
    lesson_themes.lesson_count                         AS lessons_2026,
    COUNT(capsule.intention_id)                        AS intentions_2027,
    COUNT_IF(capsule.status = 'done')                  AS intentions_done,
    COUNT_IF(capsule.status = 'dropped')               AS intentions_dropped
FROM lesson_themes
LEFT JOIN CAPSULE_2027 AS capsule
    ON capsule.theme = lesson_themes.theme
GROUP BY lesson_themes.theme, lesson_themes.lesson_count
ORDER BY lesson_themes.lesson_count DESC;

-- Q: Has the live table drifted from the sealed capsule since freezing?
-- (Expected: zero drift right after cloning; drift later means new loads,
-- which is fine as long as it is intentional.)
SELECT
    (SELECT COUNT(*) FROM ARCHIVE_EVENTS)              AS live_rows,
    (SELECT COUNT(*) FROM ARCHIVE_EVENTS_2026_CAPSULE) AS capsule_rows,
    (SELECT COUNT(*) FROM ARCHIVE_EVENTS)
        - (SELECT COUNT(*) FROM ARCHIVE_EVENTS_2026_CAPSULE) AS drift;
