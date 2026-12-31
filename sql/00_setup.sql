-- ============================================================================
-- A Year Built From a Phone (DEV New Year Challenge)
-- 00_setup.sql - account level setup: role, resource monitor, warehouse,
--                database, schema, baseline grants.
--
-- Run order: 00 -> 01 -> 02 -> 03 -> 04 -> 05. See README.md.
-- Idempotent: safe to re-run. IF NOT EXISTS creates missing objects only;
-- the ALTER WAREHOUSE statement below converges warehouse settings on re-run.
--
-- Roles required:
--   * ACCOUNTADMIN: creating roles, creating resource monitors, and granting
--     privileges. A fresh Snowflake trial user holds ACCOUNTADMIN, so on a
--     trial this whole file runs as-is.
--   * SYSADMIN alone could create the database, schema, and warehouse, but
--     not the role or the resource monitor.
-- ============================================================================

USE ROLE ACCOUNTADMIN;

-- ----------------------------------------------------------------------------
-- 1. Read-only role for the future backend / dashboard reader.
--    It receives USAGE here; SELECT on the analytics views is granted in
--    05_reader_access.sql, after those views exist. It never receives access
--    to the base table.
-- ----------------------------------------------------------------------------
CREATE ROLE IF NOT EXISTS ARCHIVE_READER
    COMMENT = 'Read-only access to analytics views for A Year Built From a Phone.';

-- Let SYSADMIN administer objects the reader can see (standard hierarchy).
GRANT ROLE ARCHIVE_READER TO ROLE SYSADMIN;

-- ----------------------------------------------------------------------------
-- 2. Resource monitor: hard credit ceiling for this project.
--    Credit quota is deliberately tiny. An X-Small warehouse burns
--    1 credit per hour while running, and this archive is a few hundred rows
--    at most, so 10 credits per month is far more than the workload needs
--    while still capping a runaway session or a forgotten warehouse.
--    Requires ACCOUNTADMIN.
-- ----------------------------------------------------------------------------
CREATE RESOURCE MONITOR IF NOT EXISTS ARCHIVE_RM
    WITH CREDIT_QUOTA = 10
         FREQUENCY = MONTHLY
         START_TIMESTAMP = IMMEDIATELY
         TRIGGERS ON 75 PERCENT DO NOTIFY
                  ON 90 PERCENT DO SUSPEND
                  ON 100 PERCENT DO SUSPEND_IMMEDIATE;

-- ----------------------------------------------------------------------------
-- 3. Warehouse: X-Small, suspends after 60 idle seconds, resumes on demand.
--    Snowflake bills a 60 second minimum each time a warehouse starts, then
--    per second. With auto-suspend at 60 seconds, short Snowsight sessions
--    cost roughly one billed minute each.
-- ----------------------------------------------------------------------------
CREATE WAREHOUSE IF NOT EXISTS ARCHIVE_WH
    WAREHOUSE_SIZE = 'XSMALL'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE
    INITIALLY_SUSPENDED = TRUE
    COMMENT = 'X-Small warehouse for the 2026 personal archive. Auto-suspends after 60 idle seconds.';

-- Converge settings if the warehouse already existed with other values.
ALTER WAREHOUSE ARCHIVE_WH SET
    WAREHOUSE_SIZE = 'XSMALL'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE;

-- Attach the credit ceiling. Once the quota is hit the warehouse suspends
-- and stays suspended until the quota resets or an admin raises it.
ALTER WAREHOUSE ARCHIVE_WH SET RESOURCE_MONITOR = ARCHIVE_RM;

-- ----------------------------------------------------------------------------
-- 4. Database and schema.
--    DATA_RETENTION_TIME_IN_DAYS = 1 is the safe default on every edition
--    (Standard edition caps Time Travel retention at 1 day). A trial runs on
--    Enterprise edition, where retention can be raised up to 90 days; see
--    04_time_capsule.sql for the honest trade-off before raising it.
-- ----------------------------------------------------------------------------
CREATE DATABASE IF NOT EXISTS YEAR_FROM_A_PHONE
    DATA_RETENTION_TIME_IN_DAYS = 1
    COMMENT = 'Personal archive of one year of building from a phone (2026), plus a 2027 time capsule.';

CREATE SCHEMA IF NOT EXISTS YEAR_FROM_A_PHONE.ARCHIVE
    DATA_RETENTION_TIME_IN_DAYS = 1
    COMMENT = 'Events, analytics views, and the 2027 capsule for A Year Built From a Phone.';

-- ----------------------------------------------------------------------------
-- 5. Baseline grants for the reader role: it may use the warehouse and see
--    the database and schema. No table access is granted here on purpose.
-- ----------------------------------------------------------------------------
GRANT USAGE ON WAREHOUSE ARCHIVE_WH TO ROLE ARCHIVE_READER;
GRANT USAGE ON DATABASE YEAR_FROM_A_PHONE TO ROLE ARCHIVE_READER;
GRANT USAGE ON SCHEMA YEAR_FROM_A_PHONE.ARCHIVE TO ROLE ARCHIVE_READER;

-- ----------------------------------------------------------------------------
-- 6. Session context for the files that follow, plus verification output.
-- ----------------------------------------------------------------------------
USE WAREHOUSE ARCHIVE_WH;
USE DATABASE YEAR_FROM_A_PHONE;
USE SCHEMA ARCHIVE;

SHOW WAREHOUSES LIKE 'ARCHIVE_WH';
SHOW RESOURCE MONITORS LIKE 'ARCHIVE_RM';
SHOW GRANTS TO ROLE ARCHIVE_READER;
