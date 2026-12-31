-- ============================================================================
-- A Year Built From a Phone (DEV New Year Challenge)
-- 05_reader_access.sql - read-only access for a future backend.
--
-- Principle: the backend identity can SELECT from the analytics views and
-- nothing else. It cannot read the base table, cannot write, cannot create
-- objects, and cannot see other databases. Grants are per view (an
-- allowlist), never "all future views", so a new view is private until it is
-- deliberately added here.
--
-- Prerequisite: 00_setup.sql (role, warehouse), 03_analytics.sql (views),
-- and 04_time_capsule.sql (capsule tables referenced by the REVOKEs below).
-- Requires ACCOUNTADMIN (user creation and grants).
--
-- SECURITY: this file contains NO real credential. The password below is a
-- placeholder that must be replaced through a secrets manager or the
-- Snowflake UI at creation time, and the real value must never be committed
-- to the repository. Key-pair authentication is preferred for a backend;
-- see the commented alternative in section 1.
-- ============================================================================

USE ROLE ACCOUNTADMIN;
USE WAREHOUSE ARCHIVE_WH;
USE DATABASE YEAR_FROM_A_PHONE;
USE SCHEMA ARCHIVE;

-- ============================================================================
-- SECTION 1: Backend user (placeholder credential)
-- ============================================================================
-- Replace '<REPLACE_FROM_SECRETS_MANAGER>' before running, or create the user
-- in Snowsight (Admin > Users & Roles) and skip this statement.
-- DEFAULT_ROLE and DEFAULT_WAREHOUSE pin the session to the reader role and
-- the capped warehouse, so a backend connection cannot accidentally run on a
-- bigger warehouse or a stronger role.
CREATE USER IF NOT EXISTS ARCHIVE_BACKEND_READER
    PASSWORD = '<REPLACE_FROM_SECRETS_MANAGER>'
    DEFAULT_ROLE = ARCHIVE_READER
    DEFAULT_WAREHOUSE = ARCHIVE_WH
    DEFAULT_NAMESPACE = 'YEAR_FROM_A_PHONE.ARCHIVE'
    MUST_CHANGE_PASSWORD = FALSE
    COMMENT = 'Service user for the archive backend. Read-only via ARCHIVE_READER.';

-- Preferred alternative for a real backend: key-pair authentication, so no
-- password exists at all. Generate the key pair outside Snowflake, keep the
-- private key in a secrets manager, and register only the public key here.
--   ALTER USER ARCHIVE_BACKEND_READER SET RSA_PUBLIC_KEY = '<public-key-body>';
--   ALTER USER ARCHIVE_BACKEND_READER UNSET PASSWORD;

GRANT ROLE ARCHIVE_READER TO USER ARCHIVE_BACKEND_READER;

-- ============================================================================
-- SECTION 2: Allowlist grants - views only, never the base table
-- ============================================================================
GRANT USAGE ON WAREHOUSE ARCHIVE_WH TO ROLE ARCHIVE_READER;
GRANT USAGE ON DATABASE YEAR_FROM_A_PHONE TO ROLE ARCHIVE_READER;
GRANT USAGE ON SCHEMA YEAR_FROM_A_PHONE.ARCHIVE TO ROLE ARCHIVE_READER;

GRANT SELECT ON VIEW V_MONTHLY_RHYTHM       TO ROLE ARCHIVE_READER;
GRANT SELECT ON VIEW V_STATUS_DISTRIBUTION  TO ROLE ARCHIVE_READER;
GRANT SELECT ON VIEW V_TECHNOLOGY_RESULTS   TO ROLE ARCHIVE_READER;
GRANT SELECT ON VIEW V_EVENT_LESSON_THEMES  TO ROLE ARCHIVE_READER;
GRANT SELECT ON VIEW V_LESSON_TAXONOMY      TO ROLE ARCHIVE_READER;
GRANT SELECT ON VIEW V_CONTEST_RESULTS      TO ROLE ARCHIVE_READER;
GRANT SELECT ON VIEW V_ARCHIVE_SUMMARY      TO ROLE ARCHIVE_READER;
GRANT SELECT ON VIEW V_SHIPPING_PACE        TO ROLE ARCHIVE_READER;

-- Belt and braces: make sure no earlier experiment left base-table access in
-- place. These REVOKEs are safe to re-run as part of this file.
REVOKE SELECT ON TABLE ARCHIVE_EVENTS FROM ROLE ARCHIVE_READER;
REVOKE SELECT ON TABLE ARCHIVE_EVENTS_2026_CAPSULE FROM ROLE ARCHIVE_READER;
REVOKE SELECT ON TABLE CAPSULE_2027 FROM ROLE ARCHIVE_READER;

-- Views run with the view owner's rights on the underlying table in
-- Snowflake, which is exactly why the reader needs SELECT on the view only
-- and never on ARCHIVE_EVENTS itself.

-- ============================================================================
-- SECTION 3: Network policy (note only, deliberately not applied)
-- ============================================================================
-- A network policy can restrict this user to known backend IP addresses.
-- It is NOT created here because the backend does not exist yet and a wrong
-- allowlist can lock the account out. When the backend has a stable egress
-- IP, an ACCOUNTADMIN can apply, for example:
--
--   CREATE NETWORK POLICY ARCHIVE_BACKEND_POLICY
--       ALLOWED_IP_LIST = ('<backend-egress-ip>/32')
--       COMMENT = 'Archive backend egress only.';
--   ALTER USER ARCHIVE_BACKEND_READER SET NETWORK_POLICY = ARCHIVE_BACKEND_POLICY;
--
-- Prefer attaching the policy to the user, not the whole account, so a
-- mistake cannot lock out the human admin. Test with a second admin session
-- open before relying on it.

-- ============================================================================
-- SECTION 4: Backend query allowlist pattern
-- ============================================================================
-- The backend should expose fixed queries with bound parameters, never
-- caller-supplied SQL, table names, or sort columns. Every query below reads
-- a granted view, binds its inputs, and caps its result size.
-- In application code use the driver's bind syntax (for example ? or :name);
-- the literals here only show the shape.

-- Session guardrails the backend should set on connect:
--   ALTER SESSION SET STATEMENT_TIMEOUT_IN_SECONDS = 15;
--   ALTER SESSION SET QUERY_TAG = 'archive-backend';

-- Allowlisted query 1: monthly rhythm for a month range.
--   SELECT event_month, total_events, won, lost, submitted, awaiting, abandoned
--   FROM YEAR_FROM_A_PHONE.ARCHIVE.V_MONTHLY_RHYTHM
--   WHERE event_month BETWEEN ? AND ?
--   ORDER BY event_month
--   LIMIT 24;

-- Allowlisted query 2: outcome distribution for the whole year.
--   SELECT status, event_count, pct_of_year
--   FROM YEAR_FROM_A_PHONE.ARCHIVE.V_STATUS_DISTRIBUTION
--   ORDER BY event_count DESC
--   LIMIT 10;

-- Allowlisted query 3: technology results, most used first.
--   SELECT technology, events, won, lost, win_rate_decided
--   FROM YEAR_FROM_A_PHONE.ARCHIVE.V_TECHNOLOGY_RESULTS
--   ORDER BY events DESC, technology
--   LIMIT 50;

-- Allowlisted query 4: lesson taxonomy totals.
--   SELECT events_with_lessons, adoption, proof, scope, polish, timing, other
--   FROM YEAR_FROM_A_PHONE.ARCHIVE.V_LESSON_TAXONOMY;

-- Allowlisted query 5: contest results, repeat attempts first.
--   SELECT contest, events, won, lost, still_open, abandoned
--   FROM YEAR_FROM_A_PHONE.ARCHIVE.V_CONTEST_RESULTS
--   ORDER BY events DESC, contest
--   LIMIT 12;

-- Allowlisted query 6: shipping pace, one row.
--   SELECT dated_entries, span_days, entries_per_week, median_gap_days,
--          longest_gap_days, longest_gap_from, longest_gap_to,
--          busiest_7d_entries, busiest_7d_start
--   FROM YEAR_FROM_A_PHONE.ARCHIVE.V_SHIPPING_PACE;

-- The deployed backend in functions/api/questions.js implements exactly
-- this allowlist: it accepts a question id, runs the fixed statement above
-- through the Snowflake SQL API as ARCHIVE_READER, and falls back to the
-- labelled snapshot when no credential is configured.

-- ============================================================================
-- SECTION 5: Verification
-- ============================================================================
SHOW GRANTS TO ROLE ARCHIVE_READER;
SHOW GRANTS TO USER ARCHIVE_BACKEND_READER;

-- Manual check in Snowsight: switch the worksheet role to ARCHIVE_READER,
-- then confirm both halves of the boundary:
--   SELECT * FROM YEAR_FROM_A_PHONE.ARCHIVE.V_MONTHLY_RHYTHM;   -- must succeed
--   SELECT * FROM YEAR_FROM_A_PHONE.ARCHIVE.ARCHIVE_EVENTS;     -- must fail
-- Switch back to ACCOUNTADMIN afterwards. Do not leave a worksheet running
-- as the reader role for later setup work.
