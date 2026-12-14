-- Same partial index as init-0016.sql, repeated so databases already recorded at
-- db_version 16 receive it: the tracker only runs files numbered above its
-- current version, so editing init-0016.sql alone reaches fresh installs only.
-- The library poll lookup filters on both hash columns
-- ("codeHash" = ? OR "previousCodeHash" = ?) and scans the table without this index.
CREATE INDEX IF NOT EXISTS "users_login_codes_previous_code_hash" ON "users_login_codes" ("previousCodeHash") WHERE "previousCodeHash" IS NOT NULL;
