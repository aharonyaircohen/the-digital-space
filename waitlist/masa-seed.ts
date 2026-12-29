import {masaCopy, masaSlug} from './masa-copy.ts'
const literal = (value:unknown) => "'" + String(value).replaceAll("'", "''") + "'"
/** Data-only, exact-slug seed. No contacts or existing evidence are changed. */
export function masaRegistrationSeedSQL() {
  const c = masaCopy
  return `
    SELECT set_config('waitlist.command','authorized',true);
    ALTER TABLE course_waitlist_configurations ADD COLUMN IF NOT EXISTS price_stages jsonb;
    ALTER TABLE course_waitlist_configurations ADD COLUMN IF NOT EXISTS form_hint varchar;
    ALTER TABLE course_waitlist_configurations ADD COLUMN IF NOT EXISTS submit_note varchar;
    INSERT INTO course_waitlist_configurations(course_id,headline,short_description,confirmation_message,wording_version,price_stages,form_hint,submit_note)
      SELECT id,title,${literal(c.intro)},${literal(c.confirmation)},'task114-approved-v1',${literal(JSON.stringify(c.stages))}::jsonb,${literal(c.hint)},${literal(c.note)}
      FROM courses WHERE slug=${literal(masaSlug)}
      ON CONFLICT(course_id) DO UPDATE SET short_description=EXCLUDED.short_description,confirmation_message=EXCLUDED.confirmation_message,
        estimated_price_label=NULL,price_stages=EXCLUDED.price_stages,form_hint=EXCLUDED.form_hint,submit_note=EXCLUDED.submit_note,
        wording_version=EXCLUDED.wording_version,revision=course_waitlist_configurations.revision+1,updated_at=now();
    INSERT INTO course_registration_policies(course_id,mode) SELECT id,'waitlist' FROM courses WHERE slug=${literal(masaSlug)}
      ON CONFLICT(course_id) DO UPDATE SET mode='waitlist',revision=course_registration_policies.revision+1,updated_at=now();
    UPDATE courses SET commerce_registration_mode='interest',interest_form_open=false,schedule_dates_announced=false,
      landing_enabled=true,landing_published=true,catalog_display='open',
      catalog_status_label=${literal(c.badge)},catalog_format_label=${literal(c.details)},catalog_description=${literal(c.description)},
      catalog_button_label=${literal(c.cardCta)},catalog_href='/courses/masa-banishima/waitlist'
      WHERE slug=${literal(masaSlug)};
  `
}
