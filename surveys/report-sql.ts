// Shared with the admin survey report (readSurveyReport) and the course overview
// funnel. Eligible learners are those with a non-null answer on this course, or
// an active enrollment. Skips (answers IS NULL) are not responses and do not,
// by themselves, make a former enrollee eligible. Test users and preview answers
// are excluded; existing enrollment-based eligibility remains unchanged.
// $1 is a course id, or null for every course.

export const surveyReportEligiblePredicate = (courseIdSql: string) =>
  `(b.answers IS NOT NULL OR a.answers IS NOT NULL OR EXISTS (
      SELECT 1 FROM enrollments e
      WHERE e.revoked_at IS NULL AND e.course_id = ${courseIdSql} AND e.user_id = u.id
    ))
    AND NOT u.test_user`

export const surveyReportCountsCte = `
survey_report_counts AS (
  SELECT eligible.course_id,
    count(*)::integer AS eligible,
    count(*) FILTER (WHERE b.answers IS NOT NULL)::integer AS before_count,
    count(*) FILTER (WHERE a.answers IS NOT NULL)::integer AS after_count
  FROM (
    SELECT e.course_id, e.user_id
    FROM enrollments e
    JOIN users u ON u.id = e.user_id AND u.role = 'learner' AND NOT u.test_user
    WHERE e.revoked_at IS NULL AND ($1::integer IS NULL OR e.course_id = $1)
    UNION
    SELECT sr.course_id, sr.user_id
    FROM survey_responses sr
    JOIN users u ON u.id = sr.user_id AND u.role = 'learner' AND NOT u.test_user
    WHERE sr.legacy_course_stage AND sr.answers IS NOT NULL AND NOT sr.preview AND sr.stage IN ('before', 'after')
      AND ($1::integer IS NULL OR sr.course_id = $1)
  ) eligible
  LEFT JOIN survey_responses b
    ON b.legacy_course_stage AND b.user_id = eligible.user_id AND b.course_id = eligible.course_id AND b.stage = 'before' AND NOT b.preview
  LEFT JOIN survey_responses a
    ON a.legacy_course_stage AND a.user_id = eligible.user_id AND a.course_id = eligible.course_id AND a.stage = 'after' AND NOT a.preview
  GROUP BY eligible.course_id
)`
