-- Outstanding-dues reminders (features/dues-reminders.md).
-- One row per reminder: the weekly automatic push, or an admin opening the
-- pre-filled WhatsApp message from /admin/wallet.
CREATE TABLE IF NOT EXISTS dues_reminders (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id     uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  channel       text NOT NULL CHECK (channel IN ('push', 'whatsapp')),
  -- Monday of the IST week. Set for pushes only: it is the once-a-week guard.
  week_start    date,
  balance       numeric NOT NULL,
  status        text NOT NULL CHECK (status IN ('pending', 'sent', 'failed', 'opened')),
  error_message text,
  sent_by       text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (channel <> 'push' OR week_start IS NOT NULL)
);

-- A second run in the same week fails this insert, so nobody is pushed twice.
CREATE UNIQUE INDEX IF NOT EXISTS dues_reminders_one_push_per_week
  ON dues_reminders (player_id, week_start) WHERE channel = 'push';
CREATE INDEX IF NOT EXISTS dues_reminders_player_latest
  ON dues_reminders (player_id, created_at DESC);

ALTER TABLE dues_reminders ENABLE ROW LEVEL SECURITY;
-- No anon/authenticated policies: service role only.
