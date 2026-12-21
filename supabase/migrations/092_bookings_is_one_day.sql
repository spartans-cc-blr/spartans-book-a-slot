-- Migration: 092_bookings_is_one_day
-- Per-booking "One Day Tournament" flag, alongside stage_type (league/knockout)
-- and is_practice. Feeds Team Record's One Day / Regular filter and split.
-- See .claude/rules/features/team-stats.md §4.1.

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS is_one_day boolean NOT NULL DEFAULT false;

-- One-off backfill: a tournament whose confirmed bookings total no more than
-- 2, all played on the same date (so exactly 2 games on one day), is a
-- one-day event. On 21 Dec 2026 this matched 6 tournaments / 12 bookings
-- (Sankranti, Republic Day, MSB Ugadi, MSB Bakrid, Independence Day and PSG
-- Ganesh Chathurthi cups, all 2026).
UPDATE bookings b
SET is_one_day = true
WHERE b.status = 'confirmed'
  AND b.tournament_id IN (
    SELECT tournament_id
    FROM bookings
    WHERE status = 'confirmed' AND tournament_id IS NOT NULL
    GROUP BY tournament_id
    HAVING count(*) = 2 AND count(DISTINCT game_date) = 1
  );
