-- "Allow self-update" ends at each month end (features/dues-override.md).
-- When the override was last switched on. NULL (every existing row) counts as
-- expired, so overrides from before this change stop working.
-- Apply BEFORE deploying the code: the availability routes select this column.
ALTER TABLE players ADD COLUMN IF NOT EXISTS dues_override_at timestamptz;
