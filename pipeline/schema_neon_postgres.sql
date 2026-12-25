-- Portable Neon Serverless Postgres Schema for Public / Multi-Collaborator Deployment
-- Usage when deploying to Cloudflare Pages / Vercel + Neon:
--   psql "$NEON_DATABASE_URL" -f pipeline/schema_neon_postgres.sql
-- Only collaborative human overlays need live DB reads/writes; book essays & scans serve straight from CDN/R2!

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS human_edits (
    id BIGSERIAL PRIMARY KEY,
    target_key TEXT NOT NULL,
    payload JSONB NOT NULL,
    reviewer TEXT DEFAULT 'editor',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_human_edits_target_latest
    ON human_edits (target_key, id DESC);

-- Latest overlay materialized view / fast lookup table for <5ms edge fetches
CREATE TABLE IF NOT EXISTS human_edits_latest (
    target_key TEXT PRIMARY KEY,
    payload JSONB NOT NULL,
    reviewer TEXT DEFAULT 'editor',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Optional server-side cross-corpus trigram search table if not using static/Workers SQLite FTS
CREATE TABLE IF NOT EXISTS archive_units (
    unit_id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL,
    work_id TEXT NOT NULL,
    work_title TEXT NOT NULL,
    folio TEXT,
    page_id TEXT,
    zh_text TEXT NOT NULL,
    en_text TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_archive_units_zh_trgm ON archive_units USING GIN (zh_text gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_archive_units_en_trgm ON archive_units USING GIN (en_text gin_trgm_ops);
