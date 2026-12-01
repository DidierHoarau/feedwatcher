-- metadata.value is TEXT: it holds both string secrets (JWT signing key, VAPID
-- keys) and the integer db_version (read via CAST(value AS INTEGER)).
-- Do NOT drop or rebuild this table in a migration: it is the migration
-- tracker and losing its db_version rows would re-run every past migration.
CREATE TABLE IF NOT EXISTS metadata (
    type VARCHAR(100) NOT NULL,
    value TEXT NOT NULL,
    dateCreated VARCHAR(100) NOT NULL
)
