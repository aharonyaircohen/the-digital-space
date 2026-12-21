// Same named checks as the additive SQL migration; preserved across local pushes.
export const waitlistChecks = [
  {
    "table": "waitlist_rate_buckets",
    "name": "waitlist_rate_count",
    "expression": "count>=0"
  },
  {
    "table": "course_cohorts",
    "name": "waitlist_cohort_presentation",
    "expression": "length(trim(label)) BETWEEN 1 AND 100 AND key ~ '^[a-z0-9]+(-[a-z0-9]+)*$'"
  },
  {
    "table": "course_waitlist_status_events",
    "name": "waitlist_event_reason",
    "expression": "reason IN ('course_request','approved_notification','verified_enrollment','verified_unsubscribe','verified_renewal')"
  },
  {
    "table": "course_waitlist_entries",
    "name": "waitlist_entry_wording",
    "expression": "length(trim(request_wording_version)) BETWEEN 1 AND 80"
  },
  {
    "table": "course_waitlist_entries",
    "name": "waitlist_entry_attribution",
    "expression": "(utm_source IS NULL OR length(utm_source)<=200) AND (utm_medium IS NULL OR length(utm_medium)<=200) AND (utm_campaign IS NULL OR length(utm_campaign)<=200) AND (utm_term IS NULL OR length(utm_term)<=200) AND (utm_content IS NULL OR length(utm_content)<=200) AND (referrer_origin IS NULL OR length(referrer_origin)<=255)"
  },
  {
    "table": "course_registration_policies",
    "name": "waitlist_policy_mode",
    "expression": "mode IN ('waitlist','open','closed')"
  },
  {
    "table": "course_registration_policies",
    "name": "waitlist_policy_revision",
    "expression": "revision>=1 AND revision=trunc(revision)"
  },
  {
    "table": "course_waitlist_configurations",
    "name": "waitlist_config_revision",
    "expression": "revision>=1 AND revision=trunc(revision)"
  },
  {
    "table": "course_waitlist_configurations",
    "name": "waitlist_config_copy",
    "expression": "length(trim(headline)) BETWEEN 1 AND 140 AND length(trim(short_description)) BETWEEN 1 AND 500 AND length(trim(confirmation_message)) BETWEEN 1 AND 300 AND length(trim(wording_version)) BETWEEN 1 AND 80 AND (estimated_price_label IS NULL OR length(trim(estimated_price_label)) BETWEEN 1 AND 120) AND (cohort_label IS NULL OR length(trim(cohort_label)) BETWEEN 1 AND 100)"
  },
  {
    "table": "course_cohorts",
    "name": "waitlist_cohort_mode",
    "expression": "mode IS NULL OR mode IN ('waitlist','open','closed')"
  },
  {
    "table": "course_cohorts",
    "name": "waitlist_cohort_revision",
    "expression": "revision>=1 AND revision=trunc(revision)"
  },
  {
    "table": "course_waitlist_entries",
    "name": "waitlist_entry_contact",
    "expression": "email_normalized IS NOT NULL OR phone_normalized IS NOT NULL"
  },
  {
    "table": "course_waitlist_entries",
    "name": "waitlist_entry_email",
    "expression": "email_normalized IS NULL OR (length(email_normalized) BETWEEN 3 AND 254 AND email_normalized=lower(trim(email_normalized)) AND email_normalized LIKE '%@%')"
  },
  {
    "table": "course_waitlist_entries",
    "name": "waitlist_entry_phone",
    "expression": "phone_normalized IS NULL OR phone_normalized ~ '^[+][1-9][0-9]{1,14}$'"
  },
  {
    "table": "course_waitlist_entries",
    "name": "waitlist_entry_name",
    "expression": "length(trim(full_name)) BETWEEN 1 AND 120 AND full_name=trim(full_name) AND full_name !~ '[[:cntrl:]]'"
  },
  {
    "table": "course_waitlist_entries",
    "name": "waitlist_entry_status",
    "expression": "status IN ('waiting','notified','converted','unsubscribed')"
  },
  {
    "table": "course_waitlist_entries",
    "name": "waitlist_entry_revision",
    "expression": "revision>=1 AND revision=trunc(revision)"
  },
  {
    "table": "course_waitlist_entries",
    "name": "waitlist_entry_source",
    "expression": "first_source IN ('course_page','catalog','direct','admin_import')"
  },
  {
    "table": "course_waitlist_status_events",
    "name": "waitlist_event_status",
    "expression": "to_status IN ('waiting','notified','converted','unsubscribed') AND (from_status IS NULL OR from_status IN ('waiting','notified','converted','unsubscribed'))"
  },
  {
    "table": "course_waitlist_status_events",
    "name": "waitlist_event_actor",
    "expression": "(actor_id IS NOT NULL)::int + (service_actor IS NOT NULL)::int = 1"
  }
] as const
