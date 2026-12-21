-- Migration: 093_move_one_day_to_tournaments
-- "One Day Tournament" describes the tournament (every game in it is played
-- on one day), so it moves from bookings (migration 092) to tournaments,
-- the same reasoning that moved pitch_type to tournaments (079).
-- See .claude/rules/features/team-stats.md §4.1.

ALTER TABLE tournaments
  ADD COLUMN IF NOT EXISTS is_one_day boolean NOT NULL DEFAULT false;

-- Carry forward the 092 backfill: any tournament with a flagged booking.
UPDATE tournaments t
SET is_one_day = true
WHERE EXISTS (
  SELECT 1 FROM bookings b WHERE b.tournament_id = t.id AND b.is_one_day
);

ALTER TABLE bookings DROP COLUMN IF EXISTS is_one_day;
