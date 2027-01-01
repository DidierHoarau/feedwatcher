-- Deduplicate legacy rules rows (keep the most recently inserted row per user)
DELETE FROM rules
WHERE rowid NOT IN (SELECT MAX(rowid) FROM rules GROUP BY userId);
CREATE UNIQUE INDEX IF NOT EXISTS "rules_userId" ON "rules" ("userId");
