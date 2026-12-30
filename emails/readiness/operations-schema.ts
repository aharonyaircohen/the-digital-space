/** Additive operational glue; no backfill and no legacy queue mutation. */
export const masaOperationsSQL = `
-- Persist the first installation instant, never a rolling env/process cutoff.
SELECT pg_advisory_xact_lock(2026123015,0);
SELECT set_config('waitlist.command','authorized',true);
INSERT INTO waitlist_command_audit(actor_id,kind,details)
 SELECT id,'masa_email_installed','{}'::jsonb FROM users
 WHERE role='admin' AND NOT disabled AND NOT EXISTS(SELECT 1 FROM waitlist_command_audit WHERE kind='masa_email_installed')
 ORDER BY id LIMIT 1;
CREATE OR REPLACE FUNCTION masa_email_installed() RETURNS timestamptz LANGUAGE sql STABLE AS $$
 SELECT min(occurred_at) FROM waitlist_command_audit WHERE kind='masa_email_installed'
$$;
CREATE OR REPLACE FUNCTION masa_email_cutoff(cohort integer) RETURNS timestamptz LANGUAGE sql STABLE AS $$
 SELECT min(occurred_at) FROM waitlist_command_audit WHERE kind='masa_email_cutoff' AND (details->>'cohortId')::integer=cohort
$$;
CREATE OR REPLACE FUNCTION bind_new_masa_enrollment() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE cohort integer; matches integer;
BEGIN
 -- Preserve simulator settlement without inferring a real cohort or granting email eligibility.
 IF EXISTS(SELECT 1 FROM public.payment_simulation_checkouts sim JOIN public.checkout_intents i ON i.id=sim.id
  WHERE i.course_id=NEW.course_id AND sim.learner_id=NEW.user_id) THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM public.courses WHERE id=NEW.course_id AND slug='masa-banishima') THEN
  PERFORM pg_catalog.pg_advisory_xact_lock(2026123015,NEW.course_id);
  SELECT min(h.id),count(*) INTO cohort,matches FROM public.course_cohorts h JOIN public.courses c ON c.id=h.course_id
   WHERE c.id=NEW.course_id AND h.starts_at=c.schedule_starts_at AND h.starts_at IS NOT NULL;
  IF matches<>1 THEN RAISE EXCEPTION 'Masa enrollment requires one current cohort with matching dates'; END IF;
  INSERT INTO public.email_cohort_enrollments(enrollment_id,cohort_id,course_id,user_id) VALUES(NEW.id,cohort,NEW.course_id,NEW.user_id);
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION bind_new_masa_enrollment() FROM PUBLIC;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='enrollments'::regclass AND tgname='bind_masa_email_cohort') THEN
  CREATE TRIGGER bind_masa_email_cohort AFTER INSERT ON enrollments FOR EACH ROW EXECUTE FUNCTION bind_new_masa_enrollment();
 END IF;
END $$;
CREATE OR REPLACE FUNCTION bind_new_masa_send() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 INSERT INTO public.email_cohort_sends(send_id,template_id,enrollment_id,cohort_id,course_id,user_id)
 SELECT NEW.id,t.template_id,e.enrollment_id,t.cohort_id,t.course_id,NEW.user_id
 FROM public.email_cohort_templates t JOIN public.email_cohort_enrollments e ON e.cohort_id=t.cohort_id AND e.course_id=t.course_id AND e.user_id=NEW.user_id
 WHERE t.template_id=NEW.course_email_id;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION bind_new_masa_send() FROM PUBLIC;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='email_sends'::regclass AND tgname='bind_masa_email_send') THEN
  CREATE TRIGGER bind_masa_email_send AFTER INSERT ON email_sends FOR EACH ROW EXECUTE FUNCTION bind_new_masa_send();
 END IF;
END $$;
CREATE OR REPLACE FUNCTION masa_email_identity(template integer, learner integer, delivery integer DEFAULT NULL) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM email_cohort_templates t
 JOIN course_cohorts h ON h.id=t.cohort_id AND h.course_id=t.course_id
 JOIN courses c ON c.id=t.course_id AND c.slug='masa-banishima'
 JOIN email_cohort_enrollments m ON m.cohort_id=h.id AND m.course_id=c.id AND m.user_id=learner
 JOIN enrollments e ON e.id=m.enrollment_id AND e.created_at>=masa_email_cutoff(h.id)
 JOIN course_emails ce ON ce.id=t.template_id
 WHERE t.template_id=template AND h.starts_at=c.schedule_starts_at
 AND h.starts_at>='2027-01-01'::timestamptz
 AND ce.created_at>=masa_email_installed() AND ce.send_until IS NOT NULL
 AND (ce.send_at IS NULL OR ce.send_at>='2027-01-01'::timestamptz)
 AND (delivery IS NULL OR EXISTS(SELECT 1 FROM email_cohort_sends s JOIN email_sends q ON q.id=s.send_id
 WHERE s.send_id=delivery AND s.template_id=template AND s.enrollment_id=e.id AND s.cohort_id=h.id AND q.created_at>=masa_email_cutoff(h.id))))
$$;
CREATE OR REPLACE FUNCTION masa_email_ready(template integer, learner integer, delivery integer DEFAULT NULL) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT masa_email_identity(template,learner,delivery) AND EXISTS(
 SELECT 1 FROM email_cohort_templates t JOIN course_cohorts h ON h.id=t.cohort_id
 JOIN cohort_email_readiness r ON r.cohort_id=h.id AND r.course_id=t.course_id AND r.invalidated_at IS NULL
 JOIN users a ON a.id=r.approved_by_id AND a.role='admin' AND NOT a.disabled
 WHERE t.template_id=template AND r.approved_starts_at=h.starts_at AND r.approved_at<=now())
$$;
-- Reuse the web runtime roles already allowed to edit templates; no PUBLIC write grants.
DO $$ DECLARE item record; BEGIN
 FOR item IN SELECT DISTINCT r.rolname FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles r ON r.oid=a.grantee
 WHERE c.oid='course_emails'::regclass AND a.grantee<>c.relowner AND a.privilege_type='INSERT' LOOP
  EXECUTE format('GRANT SELECT,INSERT ON cohort_email_readiness,email_cohort_templates TO %I',item.rolname);
  EXECUTE format('GRANT UPDATE(invalidated_at) ON cohort_email_readiness TO %I',item.rolname);
  EXECUTE format('GRANT USAGE ON SEQUENCE cohort_email_readiness_id_seq TO %I',item.rolname);
 END LOOP;
END $$;
`
