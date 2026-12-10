-- JobDex performance migration (prepared 2026-12-10)
--
-- STATUS: NOT YET APPLIED to the live job_post database.
-- The tooling available to Muse (PostgREST via sb.py, anon/service keys)
-- cannot execute DDL, and no direct Postgres connection or Supabase
-- Management API token is registered. Apply this file once in the Supabase
-- Dashboard SQL editor (project ref ngsfugndmboqquyksnwr), then verify with:
--   SELECT indexname FROM pg_indexes
--   WHERE tablename IN ('jobs', 'job_skills') ORDER BY indexname;
-- All statements are IF NOT EXISTS / idempotent, so re-running is safe.
-- Some indexes below may already exist if schema.sql was applied at setup.

BEGIN;

-- List paging: the dashboard orders by (crawled_at DESC, id DESC) and pages
-- with LIMIT/OFFSET; a composite index lets Postgres walk pages in order.
CREATE INDEX IF NOT EXISTS idx_jobs_crawled_id
  ON jobs (crawled_at DESC, id DESC);

-- Company filter / joins.
CREATE INDEX IF NOT EXISTS idx_jobs_company_id
  ON jobs (company_id);

-- Income range filter (annual_income_min / annual_income_max overlap checks).
CREATE INDEX IF NOT EXISTS idx_jobs_income_range
  ON jobs (annual_income_min, annual_income_max);

-- Skill lookups run in both directions (jobs of a skill, skills of a job).
CREATE INDEX IF NOT EXISTS idx_job_skills_skill_job
  ON job_skills (skill_id, job_id);
CREATE INDEX IF NOT EXISTS idx_job_skills_job_skill
  ON job_skills (job_id, skill_id);

COMMIT;

-- Pre-aggregated skill counts for the dashboard/statistics pages.
-- Refresh after each monthly import batch with:
--   REFRESH MATERIALIZED VIEW CONCURRENTLY job_skill_counts;
-- (CONCURRENTLY needs the unique index created below.)
CREATE MATERIALIZED VIEW IF NOT EXISTS job_skill_counts AS
SELECT
  s.id AS skill_id,
  s.name AS skill_name,
  js.skill_type,
  COUNT(DISTINCT js.job_id) AS job_count
FROM job_skills js
JOIN skills s ON s.id = js.skill_id
GROUP BY s.id, s.name, js.skill_type;

CREATE UNIQUE INDEX IF NOT EXISTS idx_job_skill_counts_pk
  ON job_skill_counts (skill_id, skill_type);
