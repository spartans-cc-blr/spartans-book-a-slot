-- Holiday calendar (features/holidays.md): club-wide wishes (push + pop-up)
-- and long-weekend awareness for bookings (rule R9).
CREATE TABLE IF NOT EXISTS holidays (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holiday_date     date NOT NULL,
  name             text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 60),
  -- true = the weekend next to this date is a holiday weekend (R9 applies)
  affects_weekend  boolean NOT NULL DEFAULT false,
  wish_title       text NOT NULL CHECK (char_length(wish_title) BETWEEN 2 AND 60),
  wish_message     text NOT NULL CHECK (char_length(wish_message) BETWEEN 2 AND 240),
  send_push        boolean NOT NULL DEFAULT false,
  show_modal       boolean NOT NULL DEFAULT false,
  -- Set when a run claims the push, so two runs on one day send it once.
  push_claimed_at  timestamptz,
  push_sent_count  integer,
  created_by       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (holiday_date, name)
);
ALTER TABLE holidays ENABLE ROW LEVEL SECURITY;
-- No anon/authenticated policies: service role only.

-- Day on which this player last dismissed the holiday wishes pop-up.
ALTER TABLE players ADD COLUMN IF NOT EXISTS holiday_wishes_seen_date date;

-- 2027 Karnataka holidays. Wishes start switched off: the admin turns on the
-- ones to send. affects_weekend is on for long weekends (Fri/Mon) and for
-- festivals that fall on the weekend itself.
INSERT INTO holidays (holiday_date, name, affects_weekend, wish_title, wish_message) VALUES
  ('2027-01-15', 'Makara Sankranti',     true,  '🪁 Happy Sankranti!',          'Ellu bella thindu olle maathadi! Spartans CC wishes you and your family a happy Makara Sankranti.'),
  ('2027-01-26', 'Republic Day',         false, '🇮🇳 Happy Republic Day!',       'Spartans CC wishes you and your family a happy Republic Day.'),
  ('2027-03-06', 'Maha Shivaratri',      true,  '🔱 Happy Maha Shivaratri!',    'Spartans CC wishes you and your family a blessed Maha Shivaratri.'),
  ('2027-03-10', 'Ramzan (Eid-ul-Fitr)', false, '🌙 Eid Mubarak!',              'Spartans CC wishes you and your family a joyful Eid-ul-Fitr.'),
  ('2027-03-26', 'Good Friday',          true,  '✝️ Good Friday',               'Spartans CC wishes you and your family a peaceful and blessed Good Friday.'),
  ('2027-04-07', 'Ugadi',                false, '🌿 Happy Ugadi!',              'Ugadi habbada shubhashayagalu! Spartans CC wishes you and your family a happy new year.'),
  ('2027-04-14', 'Dr. B.R. Ambedkar Jayanti', false, '🙏 Ambedkar Jayanti',     'Spartans CC remembers Dr. B.R. Ambedkar on his birth anniversary.'),
  ('2027-05-01', 'May Day',              false, '🛠️ Happy May Day!',            'Spartans CC wishes you and your family a happy May Day.'),
  ('2027-05-17', 'Bakrid',               true,  '🌙 Eid Mubarak!',              'Spartans CC wishes you and your family a blessed Bakrid.'),
  ('2027-08-15', 'Independence Day',     false, '🇮🇳 Happy Independence Day!',   'Spartans CC wishes you and your family a happy Independence Day.'),
  ('2027-09-04', 'Ganesh Chaturthi',     true,  '🐘 Happy Ganesh Chaturthi!',   'Ganapati Bappa Morya! Spartans CC wishes you and your family a happy Ganesh Chaturthi.'),
  ('2027-09-29', 'Mahalaya Amavasya',    false, '🙏 Mahalaya Amavasya',         'Spartans CC joins you in remembering your loved ones on Mahalaya Amavasya.'),
  ('2027-10-02', 'Gandhi Jayanti',       false, '🕊️ Gandhi Jayanti',            'Spartans CC remembers Mahatma Gandhi on his birth anniversary.'),
  ('2027-10-10', 'Vijayadashami',        true,  '🏹 Happy Dasara!',             'Dasara habbada shubhashayagalu! Spartans CC wishes you and your family a happy Vijayadashami.'),
  ('2027-10-15', 'Valmiki Jayanti',      true,  '🙏 Valmiki Jayanti',           'Spartans CC wishes you and your family a happy Valmiki Jayanti.'),
  ('2027-10-28', 'Naraka Chaturdashi',   true,  '🪔 Happy Naraka Chaturdashi!', 'Spartans CC wishes you and your family a bright start to Deepavali.'),
  ('2027-10-30', 'Deepavali',            true,  '🪔 Happy Deepavali!',          'Deepavali habbada shubhashayagalu! Spartans CC wishes you and your family a bright and safe Deepavali.'),
  ('2027-11-01', 'Kannada Rajyotsava',   true,  '💛❤️ Happy Kannada Rajyotsava!', 'Kannada Rajyotsavada shubhashayagalu from everyone at Spartans CC.'),
  ('2027-11-16', 'Kanakadasa Jayanti',   false, '🙏 Kanakadasa Jayanti',        'Spartans CC wishes you and your family a happy Kanakadasa Jayanti.'),
  ('2027-12-25', 'Christmas',            true,  '🎄 Merry Christmas!',          'Spartans CC wishes you and your family a merry Christmas.')
ON CONFLICT (holiday_date, name) DO NOTHING;
