-- ימי סקר: multi-step writes as single-transaction functions, called by
-- backend/src/routes/screeningSurveys.js via supabase.rpc(). Functions only:
-- no table, column, policy or data changes.
--
-- Custom SQLSTATE codes (the route maps them to Hebrew 400/404s):
--   SV404  survey or day not found
--   SV001  survey is not open for voting
--   SV002  a day id does not belong to the survey
--
-- service_role only, like decrement_catalog_stock: employees never call these
-- directly (RLS on the tables is service_role only too).

-- Replace one employee's votes on an open survey and upsert their response.
-- FOR SHARE on the survey and its days: a concurrent close / day edit waits,
-- so a vote can't land on a closed survey or on a day whose date just changed.
CREATE OR REPLACE FUNCTION public.screening_vote_replace(
  p_survey_id uuid, p_user_id uuid, p_day_ids uuid[], p_none boolean
) RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_status text;
  v_day_ids uuid[] := coalesce(p_day_ids, '{}');
BEGIN
  SELECT status INTO v_status FROM screening_surveys WHERE id = p_survey_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'survey not found' USING ERRCODE = 'SV404';
  END IF;
  IF v_status <> 'open' THEN
    RAISE EXCEPTION 'survey not open' USING ERRCODE = 'SV001';
  END IF;

  PERFORM 1 FROM screening_survey_days WHERE survey_id = p_survey_id ORDER BY id FOR SHARE;

  IF EXISTS (
    SELECT 1 FROM unnest(v_day_ids) AS x(day_id)
    WHERE NOT EXISTS (
      SELECT 1 FROM screening_survey_days d WHERE d.id = x.day_id AND d.survey_id = p_survey_id
    )
  ) THEN
    RAISE EXCEPTION 'day not in survey' USING ERRCODE = 'SV002';
  END IF;

  DELETE FROM screening_survey_votes v
  USING screening_survey_days d
  WHERE v.day_id = d.id AND d.survey_id = p_survey_id AND v.user_id = p_user_id;

  INSERT INTO screening_survey_votes (day_id, user_id)
  SELECT DISTINCT x.day_id, p_user_id FROM unnest(v_day_ids) AS x(day_id);

  INSERT INTO screening_survey_responses (survey_id, user_id, none_available, updated_at)
  VALUES (p_survey_id, p_user_id, coalesce(p_none, false), now())
  ON CONFLICT (survey_id, user_id)
  DO UPDATE SET none_available = EXCLUDED.none_available, updated_at = EXCLUDED.updated_at;
END;
$$;

-- Replace a day's assignment set. p_rows: [{user_id, test_count|null}], unique
-- user ids. Returns the previous rows [{user_id, test_count}] for the notify
-- diff. Any failure (e.g. unknown user -> 23503) rolls back the whole set.
CREATE OR REPLACE FUNCTION public.screening_assignments_replace(p_day_id uuid, p_rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_old jsonb;
  v_rows jsonb := coalesce(p_rows, '[]'::jsonb);
BEGIN
  PERFORM 1 FROM screening_survey_days WHERE id = p_day_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'day not found' USING ERRCODE = 'SV404';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', a.user_id, 'test_count', a.test_count)), '[]'::jsonb)
  INTO v_old
  FROM screening_day_assignments a WHERE a.day_id = p_day_id;

  DELETE FROM screening_day_assignments a
  WHERE a.day_id = p_day_id
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_to_recordset(v_rows) AS r(user_id uuid, test_count int)
      WHERE r.user_id = a.user_id
    );

  INSERT INTO screening_day_assignments (day_id, user_id, test_count)
  SELECT p_day_id, r.user_id, r.test_count
  FROM jsonb_to_recordset(v_rows) AS r(user_id uuid, test_count int)
  ON CONFLICT (day_id, user_id) DO UPDATE SET test_count = EXCLUDED.test_count;

  RETURN v_old;
END;
$$;

-- Auto-fill writes: add rows [{day_id, user_id}] without exceeding each day's
-- headcount, under the same day lock as screening_assignments_replace.
-- Existing rows are kept. Returns the number of rows added.
CREATE OR REPLACE FUNCTION public.screening_assignments_add(p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_rows jsonb := coalesce(p_rows, '[]'::jsonb);
  r record;
  v_headcount int;
  v_count int;
  v_n int;
  v_added int := 0;
BEGIN
  -- Lock every day touched, in id order, before writing (no deadlock with another add).
  PERFORM 1 FROM screening_survey_days
  WHERE id IN (SELECT x.day_id FROM jsonb_to_recordset(v_rows) AS x(day_id uuid, user_id uuid))
  ORDER BY id FOR UPDATE;

  FOR r IN SELECT x.day_id, x.user_id FROM jsonb_to_recordset(v_rows) AS x(day_id uuid, user_id uuid) LOOP
    SELECT headcount INTO v_headcount FROM screening_survey_days WHERE id = r.day_id;
    CONTINUE WHEN NOT FOUND;
    SELECT count(*) INTO v_count FROM screening_day_assignments WHERE day_id = r.day_id;
    CONTINUE WHEN v_count >= v_headcount;
    INSERT INTO screening_day_assignments (day_id, user_id, test_count)
    VALUES (r.day_id, r.user_id, NULL)
    ON CONFLICT (day_id, user_id) DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_added := v_added + v_n;
  END LOOP;

  RETURN v_added;
END;
$$;

-- Edit a day. p_patch holds only the fields to change (branch_id, work_date,
-- start_time, end_time, headcount, note; JSON null clears an optional field).
-- A date or branch change deletes the day's votes and assignments.
-- Returns {cleared: bool, removed_user_ids: [uuid]} (assigned users removed).
CREATE OR REPLACE FUNCTION public.screening_day_update(p_day_id uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_old screening_survey_days;
  v_new screening_survey_days;
  v_removed jsonb;
BEGIN
  SELECT * INTO v_old FROM screening_survey_days WHERE id = p_day_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'day not found' USING ERRCODE = 'SV404';
  END IF;

  UPDATE screening_survey_days SET
    branch_id  = CASE WHEN p_patch ? 'branch_id'  THEN (p_patch->>'branch_id')::uuid  ELSE branch_id  END,
    work_date  = CASE WHEN p_patch ? 'work_date'  THEN (p_patch->>'work_date')::date  ELSE work_date  END,
    start_time = CASE WHEN p_patch ? 'start_time' THEN (p_patch->>'start_time')::time ELSE start_time END,
    end_time   = CASE WHEN p_patch ? 'end_time'   THEN (p_patch->>'end_time')::time   ELSE end_time   END,
    headcount  = CASE WHEN p_patch ? 'headcount'  THEN (p_patch->>'headcount')::int   ELSE headcount  END,
    note       = CASE WHEN p_patch ? 'note'       THEN p_patch->>'note'               ELSE note       END
  WHERE id = p_day_id
  RETURNING * INTO v_new;

  IF v_new.work_date IS DISTINCT FROM v_old.work_date OR v_new.branch_id IS DISTINCT FROM v_old.branch_id THEN
    SELECT coalesce(jsonb_agg(user_id), '[]'::jsonb) INTO v_removed
    FROM screening_day_assignments WHERE day_id = p_day_id;
    DELETE FROM screening_survey_votes WHERE day_id = p_day_id;
    DELETE FROM screening_day_assignments WHERE day_id = p_day_id;
    RETURN jsonb_build_object('cleared', true, 'removed_user_ids', v_removed);
  END IF;

  RETURN jsonb_build_object('cleared', false, 'removed_user_ids', '[]'::jsonb);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.screening_vote_replace(uuid, uuid, uuid[], boolean) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.screening_assignments_replace(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.screening_assignments_add(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.screening_day_update(uuid, jsonb) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.screening_vote_replace(uuid, uuid, uuid[], boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.screening_assignments_replace(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.screening_assignments_add(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.screening_day_update(uuid, jsonb) TO service_role;
