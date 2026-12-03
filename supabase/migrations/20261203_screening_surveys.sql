-- ימי סקר: admin builds a survey of screening days (each at one branch),
-- employees vote which days they can work, admin assigns and publishes.
-- Planning only: no link to entries or pay.
-- RLS is service_role only (like time_off_requests): headcount is admin-only
-- and must never reach employees, so the backend is the only access path.

CREATE TABLE screening_surveys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'closed', 'published')),
  deadline DATE,
  created_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  opened_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  published_at TIMESTAMPTZ
);

CREATE TABLE screening_survey_days (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  survey_id UUID NOT NULL REFERENCES screening_surveys(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES screening_branches(id) ON DELETE RESTRICT,
  work_date DATE NOT NULL,
  start_time TIME,
  end_time TIME,
  headcount INT NOT NULL CHECK (headcount > 0),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX screening_survey_days_survey_idx ON screening_survey_days (survey_id);
CREATE INDEX screening_survey_days_date_idx ON screening_survey_days (work_date);

-- One row per employee who answered the survey (even with zero days ticked).
CREATE TABLE screening_survey_responses (
  survey_id UUID NOT NULL REFERENCES screening_surveys(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  none_available BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (survey_id, user_id)
);

CREATE TABLE screening_survey_votes (
  day_id UUID NOT NULL REFERENCES screening_survey_days(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (day_id, user_id)
);

CREATE TABLE screening_day_assignments (
  day_id UUID NOT NULL REFERENCES screening_survey_days(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  test_count INT CHECK (test_count >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (day_id, user_id)
);
CREATE INDEX screening_day_assignments_user_idx ON screening_day_assignments (user_id);

ALTER TABLE screening_surveys ENABLE ROW LEVEL SECURITY;
ALTER TABLE screening_survey_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE screening_survey_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE screening_survey_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE screening_day_assignments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "screening_surveys_service" ON screening_surveys FOR ALL USING (auth.role() = 'service_role');
CREATE POLICY "screening_survey_days_service" ON screening_survey_days FOR ALL USING (auth.role() = 'service_role');
CREATE POLICY "screening_survey_responses_service" ON screening_survey_responses FOR ALL USING (auth.role() = 'service_role');
CREATE POLICY "screening_survey_votes_service" ON screening_survey_votes FOR ALL USING (auth.role() = 'service_role');
CREATE POLICY "screening_day_assignments_service" ON screening_day_assignments FOR ALL USING (auth.role() = 'service_role');
