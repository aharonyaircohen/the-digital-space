-- Data only. Payload runs this block in the migration transaction.
DO $$
DECLARE
  target_id integer;
  matches integer;
  versions regclass := to_regclass('_courses_v');
  collision boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(734843,43);
  LOCK TABLE courses IN SHARE ROW EXCLUSIVE MODE;
  SELECT count(*), min(id) INTO matches, target_id FROM courses
    WHERE slug IN ('chronic-dehydration','chronic-dehydration-1');
  IF matches > 1 THEN RAISE EXCEPTION 'TASKS100_SLUG_COLLISION'; END IF;
  -- Empty installations are seeded later. Never infer a production course ID.
  IF matches = 0 THEN RETURN; END IF;
  IF versions IS NOT NULL THEN
    EXECUTE format('LOCK TABLE %s IN SHARE ROW EXCLUSIVE MODE', versions);
    -- Fail closed on an unfamiliar version schema rather than skipping history.
    IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=versions AND attname='version_slug' AND NOT attisdropped)
      OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=versions AND attname='parent_id' AND NOT attisdropped) THEN
      RAISE EXCEPTION 'TASKS100_VERSION_SCHEMA_UNSUPPORTED';
    END IF;
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE version_slug IN ($1,$2) AND parent_id IS DISTINCT FROM $3)', versions)
      INTO collision USING 'chronic-dehydration','chronic-dehydration-1',target_id;
    IF collision THEN RAISE EXCEPTION 'TASKS100_VERSION_SLUG_COLLISION'; END IF;
  END IF;
  -- All collision checks precede the first mutation. Preserve timestamps/content.
  UPDATE courses SET slug='chronic-dehydration' WHERE id=target_id AND slug='chronic-dehydration-1';
  IF versions IS NOT NULL THEN
    EXECUTE format('UPDATE %s SET version_slug=$1 WHERE parent_id=$2 AND version_slug=$3', versions)
      USING 'chronic-dehydration',target_id,'chronic-dehydration-1';
  END IF;
END $$;
