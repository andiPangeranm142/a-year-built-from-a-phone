-- ============================================================================
-- A Year Built From a Phone (DEV New Year Challenge)
-- 03_analytics.sql - analytics views and questions over ARCHIVE_EVENTS.
--
-- Every view and query states the question it answers. Views are
-- CREATE OR REPLACE so this file is safe to re-run after edits.
--
-- Honesty notes that apply to everything below:
--   * This is one person's year: counts are small. Rates are descriptive,
--     never statistical proof. Win rate is computed only over decided events
--     (won + lost); submitted and awaiting events are not losses.
--   * The lesson taxonomy is simple keyword matching over the lesson text,
--     not machine learning. It is a reading aid, and the keyword lists are
--     visible in the SQL so anyone can audit or adjust them.
-- ============================================================================

USE ROLE ACCOUNTADMIN;          -- or SYSADMIN
USE WAREHOUSE ARCHIVE_WH;
USE DATABASE YEAR_FROM_A_PHONE;
USE SCHEMA ARCHIVE;

-- ----------------------------------------------------------------------------
-- Q: What was the monthly rhythm of the year, including quiet months?
-- A month spine (all 12 months of 2026) is left-joined to the events so
-- months with zero events appear as zeros instead of disappearing, which
-- would flatter the rhythm.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW V_MONTHLY_RHYTHM AS
WITH month_spine AS (
    -- ROW_NUMBER over the generator guarantees 0..11 with no gaps;
    -- raw SEQ4() values are not guaranteed contiguous under parallelism.
    SELECT DATEADD(month, ROW_NUMBER() OVER (ORDER BY SEQ4()) - 1,
                   DATE '2026-01-01') AS event_month
    FROM TABLE(GENERATOR(ROWCOUNT => 12))
)
SELECT
    spine.event_month,
    COUNT(events.event_id)                                   AS total_events,
    COUNT_IF(events.status = 'won')                          AS won,
    COUNT_IF(events.status = 'lost')                         AS lost,
    COUNT_IF(events.status = 'submitted')                    AS submitted,
    COUNT_IF(events.status = 'awaiting')                     AS awaiting,
    COUNT_IF(events.status = 'abandoned')                    AS abandoned,
    COUNT_IF(events.evidence_url IS NOT NULL)                AS with_evidence
FROM month_spine AS spine
LEFT JOIN ARCHIVE_EVENTS AS events
    ON events.event_month = spine.event_month
GROUP BY spine.event_month;

-- ----------------------------------------------------------------------------
-- Q: How did the year break down by outcome?
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW V_STATUS_DISTRIBUTION AS
SELECT
    status,
    COUNT(*) AS event_count,
    ROUND(100.0 * COUNT(*) / NULLIF(SUM(COUNT(*)) OVER (), 0), 1) AS pct_of_year
FROM ARCHIVE_EVENTS
GROUP BY status;

-- ----------------------------------------------------------------------------
-- Q: Which technologies carried the year, and how did each one fare?
-- LATERAL FLATTEN explodes the technologies ARRAY so each event counts once
-- per technology it used. An event with three technologies therefore appears
-- in three rows here; totals across technologies exceed the event count.
-- win_rate_decided uses only won + lost as the denominator.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW V_TECHNOLOGY_RESULTS AS
SELECT
    flattened.value::STRING                                  AS technology,
    COUNT(*)                                                 AS events,
    COUNT_IF(events.status = 'won')                          AS won,
    COUNT_IF(events.status = 'lost')                         AS lost,
    COUNT_IF(events.status = 'submitted')                    AS submitted,
    COUNT_IF(events.status = 'awaiting')                     AS awaiting,
    COUNT_IF(events.status = 'abandoned')                    AS abandoned,
    COUNT_IF(events.status IN ('won', 'lost'))               AS decided,
    ROUND(
        COUNT_IF(events.status = 'won')
        / NULLIF(COUNT_IF(events.status IN ('won', 'lost')), 0),
        3
    )                                                        AS win_rate_decided,
    MIN(events.event_month)                                  AS first_used_month,
    MAX(events.event_month)                                  AS last_used_month
FROM ARCHIVE_EVENTS AS events,
     LATERAL FLATTEN(input => events.technologies) AS flattened
GROUP BY flattened.value::STRING;

-- ----------------------------------------------------------------------------
-- Q: What kinds of lessons did the year teach?
-- Keyword taxonomy over the lesson text. Themes are multi-label: one event
-- can flag several themes, so theme counts can sum to more than the number
-- of events. 'other' means no keyword matched, which is itself a signal to
-- read those lessons by hand and maybe extend the keyword lists.
-- The keyword lists mirror LESSON_THEMES in lib/archive-core.js exactly, so
-- the snapshot computation on the site and this view agree. Note the polish
-- theme matches the standalone word 'ui' with REGEXP_LIKE: a bare '%ui%'
-- substring would flag every lesson containing the word 'build'.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW V_EVENT_LESSON_THEMES AS
SELECT
    event_id,
    event_month,
    title,
    status,
    lesson,
    (lesson ILIKE '%adopt%' OR lesson ILIKE '%user%' OR lesson ILIKE '%pilot%'
        OR lesson ILIKE '%tester%' OR lesson ILIKE '%audience%'
        OR lesson ILIKE '%feedback%' OR lesson ILIKE '%people%'
        OR lesson ILIKE '%install%' OR lesson ILIKE '%played%'
        OR lesson ILIKE '%community%')                       AS theme_adoption,
    (lesson ILIKE '%proof%' OR lesson ILIKE '%evidence%' OR lesson ILIKE '%demo%'
        OR lesson ILIKE '%test%' OR lesson ILIKE '%verif%'
        OR lesson ILIKE '%measur%' OR lesson ILIKE '%record%'
        OR lesson ILIKE '%baseline%' OR lesson ILIKE '%public%'
        OR lesson ILIKE '%show%')                            AS theme_proof,
    (lesson ILIKE '%scope%' OR lesson ILIKE '%focus%' OR lesson ILIKE '%cut%'
        OR lesson ILIKE '%simple%' OR lesson ILIKE '%smaller%'
        OR lesson ILIKE '%narrow%' OR lesson ILIKE '%small%'
        OR lesson ILIKE '%limit%' OR lesson ILIKE '%volume%'
        OR lesson ILIKE '%split%')                           AS theme_scope,
    (lesson ILIKE '%polish%' OR lesson ILIKE '%design%' OR lesson ILIKE '%visual%'
        OR lesson ILIKE '%video%' OR lesson ILIKE '%presentation%'
        OR lesson ILIKE '%frame%' OR lesson ILIKE '%theme%'
        OR lesson ILIKE '%identity%'
        OR REGEXP_LIKE(lesson, '\\bui\\b', 'i'))             AS theme_polish,
    (lesson ILIKE '%deadline%' OR lesson ILIKE '%late%' OR lesson ILIKE '%early%'
        OR lesson ILIKE '%rush%' OR lesson ILIKE '%timing%'
        OR lesson ILIKE '%schedule%' OR lesson ILIKE '%streak%'
        OR lesson ILIKE '%daily%' OR lesson ILIKE '%waiting%') AS theme_timing
FROM ARCHIVE_EVENTS;

CREATE OR REPLACE VIEW V_LESSON_TAXONOMY AS
SELECT
    COUNT(*)                                                 AS events_with_lessons,
    COUNT_IF(theme_adoption)                                 AS adoption,
    COUNT_IF(theme_proof)                                    AS proof,
    COUNT_IF(theme_scope)                                    AS scope,
    COUNT_IF(theme_polish)                                   AS polish,
    COUNT_IF(theme_timing)                                   AS timing,
    COUNT_IF(NOT (theme_adoption OR theme_proof OR theme_scope
                  OR theme_polish OR theme_timing))          AS other
FROM V_EVENT_LESSON_THEMES
WHERE lesson IS NOT NULL;

-- ----------------------------------------------------------------------------
-- Q: Which contests saw repeat attempts, and with what outcomes?
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW V_CONTEST_RESULTS AS
SELECT
    contest,
    COUNT(*)                                                 AS events,
    COUNT_IF(status = 'won')                                 AS won,
    COUNT_IF(status = 'lost')                                AS lost,
    COUNT_IF(status IN ('submitted', 'awaiting'))            AS still_open,
    COUNT_IF(status = 'abandoned')                           AS abandoned,
    MIN(event_month)                                         AS first_month,
    MAX(event_month)                                         AS last_month
FROM ARCHIVE_EVENTS
WHERE contest IS NOT NULL
GROUP BY contest;

-- ----------------------------------------------------------------------------
-- Q: What are the headline numbers of the year, in one row?
-- The same numbers the site hero shows, computed in the warehouse so the
-- page and the warehouse can be checked against each other.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW V_ARCHIVE_SUMMARY AS
SELECT
    COUNT(*)                                                 AS total_events,
    COUNT_IF(status = 'won')                                 AS won,
    COUNT_IF(status = 'lost')                                AS lost,
    COUNT_IF(status IN ('submitted', 'awaiting'))            AS still_open,
    COUNT_IF(status = 'abandoned')                           AS abandoned,
    COUNT_IF(evidence_url IS NOT NULL)                       AS with_evidence,
    MIN(event_date)                                          AS first_event_date,
    MAX(event_date)                                          AS last_event_date,
    DATEDIFF(day, MIN(event_date), MAX(event_date)) + 1      AS span_days_inclusive,
    ROUND(
        COUNT_IF(status = 'won')
        / NULLIF(COUNT_IF(status IN ('won', 'lost')), 0),
        3
    )                                                        AS win_rate_decided
FROM ARCHIVE_EVENTS;

-- ----------------------------------------------------------------------------
-- Q: How fast did entries actually ship, and where was the silence?
-- Gaps between consecutive dated entries via LAG, the longest silence, and
-- the densest seven day window via a self join. Mirrors shippingPace in
-- lib/archive-core.js. Month-precision rows (event_date NULL) are excluded,
-- because inventing a day for them would invent a pace.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW V_SHIPPING_PACE AS
WITH dated AS (
    SELECT event_date
    FROM ARCHIVE_EVENTS
    WHERE event_date IS NOT NULL
),
gaps AS (
    SELECT
        LAG(event_date) OVER (ORDER BY event_date) AS gap_from,
        event_date                                AS gap_to,
        DATEDIFF(day,
            LAG(event_date) OVER (ORDER BY event_date),
            event_date)                           AS gap_days
    FROM dated
),
longest AS (
    SELECT gap_from, gap_to, gap_days
    FROM gaps
    WHERE gap_days IS NOT NULL
    QUALIFY RANK() OVER (ORDER BY gap_days DESC, gap_from) = 1
),
windows AS (
    -- Distinct start dates only: grouping by a duplicated start date would
    -- multiply the window count by the number of entries that day.
    SELECT
        start_row.event_date AS window_start,
        COUNT(*)             AS entries_in_window
    FROM (SELECT DISTINCT event_date FROM dated) AS start_row
    JOIN dated AS inside_row
        ON DATEDIFF(day, start_row.event_date, inside_row.event_date)
           BETWEEN 0 AND 6
    GROUP BY start_row.event_date
),
busiest AS (
    SELECT window_start, entries_in_window
    FROM windows
    QUALIFY RANK() OVER (ORDER BY entries_in_window DESC, window_start) = 1
)
SELECT
    (SELECT COUNT(*) FROM dated)                             AS dated_entries,
    DATEDIFF(day,
        (SELECT MIN(event_date) FROM dated),
        (SELECT MAX(event_date) FROM dated)) + 1             AS span_days,
    ROUND(
        (SELECT COUNT(*) FROM dated)
        / NULLIF(
            (DATEDIFF(day,
                (SELECT MIN(event_date) FROM dated),
                (SELECT MAX(event_date) FROM dated)) + 1) / 7.0,
            0),
        2)                                                   AS entries_per_week,
    (SELECT MEDIAN(gap_days) FROM gaps)                      AS median_gap_days,
    (SELECT gap_days FROM longest)                           AS longest_gap_days,
    (SELECT gap_from FROM longest)                           AS longest_gap_from,
    (SELECT gap_to FROM longest)                             AS longest_gap_to,
    (SELECT entries_in_window FROM busiest)                  AS busiest_7d_entries,
    (SELECT window_start FROM busiest)                       AS busiest_7d_start;

-- ============================================================================
-- Standalone questions (run directly; not views)
-- ============================================================================

-- Q: What was the single busiest month? (QUALIFY keeps ties, so two equally
-- busy months both appear instead of one being hidden by LIMIT 1.)
SELECT event_month, total_events
FROM V_MONTHLY_RHYTHM
QUALIFY RANK() OVER (ORDER BY total_events DESC) = 1;

-- Q: What is the overall decided win rate, with the raw counts beside it so
-- the small sample size is impossible to miss?
SELECT
    COUNT(*)                                                 AS total_events,
    COUNT_IF(status = 'won')                                 AS won,
    COUNT_IF(status = 'lost')                                AS lost,
    COUNT_IF(status IN ('submitted', 'awaiting'))            AS undecided,
    COUNT_IF(status = 'abandoned')                           AS abandoned,
    ROUND(
        COUNT_IF(status = 'won')
        / NULLIF(COUNT_IF(status IN ('won', 'lost')), 0),
        3
    )                                                        AS win_rate_decided
FROM ARCHIVE_EVENTS;

-- Q: What was the longest streak of consecutive active months?
-- Gaps-and-islands: for active months, (month index - row number) is constant
-- inside one streak, so grouping by it yields each streak and its length.
WITH active_months AS (
    SELECT event_month
    FROM V_MONTHLY_RHYTHM
    WHERE total_events > 0
),
numbered AS (
    SELECT
        event_month,
        DATEDIFF(month, DATE '2026-01-01', event_month)
            - ROW_NUMBER() OVER (ORDER BY event_month) AS streak_group
    FROM active_months
)
SELECT
    MIN(event_month) AS streak_start,
    MAX(event_month) AS streak_end,
    COUNT(*)         AS streak_months
FROM numbered
GROUP BY streak_group
ORDER BY streak_months DESC, streak_start
LIMIT 1;

-- Q: Which technologies were used most, and which only once?
-- (One-off technologies often mark experiments; repeat technologies are the
-- real stack. Small counts again: read as description, not ranking proof.)
SELECT technology, events, won, lost, win_rate_decided
FROM V_TECHNOLOGY_RESULTS
ORDER BY events DESC, technology;

-- Q: Which lessons mention adoption, the theme this archive watches most?
SELECT event_month, title, status, lesson
FROM V_EVENT_LESSON_THEMES
WHERE theme_adoption
ORDER BY event_month, title;

-- Quick verification of every view in one pass.
SELECT * FROM V_MONTHLY_RHYTHM ORDER BY event_month;
SELECT * FROM V_STATUS_DISTRIBUTION ORDER BY event_count DESC;
SELECT * FROM V_LESSON_TAXONOMY;
SELECT * FROM V_ARCHIVE_SUMMARY;
SELECT * FROM V_SHIPPING_PACE;
