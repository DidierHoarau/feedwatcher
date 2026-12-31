-- Same index as init-0016.sql, repeated so databases already recorded at db_version 16
-- or 17 receive it: the migration tracker only runs files numbered above its current
-- version, so editing init-0016.sql alone reaches fresh installs only. Added in
-- common-utils 2.20.0, whose lazy cleanup delete filters and orders on "createdAt"
-- (WHERE "createdAt" < ? ORDER BY "createdAt" ASC LIMIT ?) and scans the table without it.
CREATE INDEX IF NOT EXISTS "users_login_codes_created_at" ON "users_login_codes" ("createdAt");
