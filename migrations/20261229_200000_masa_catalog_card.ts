import {type MigrateUpArgs, type MigrateDownArgs, sql} from '@payloadcms/db-postgres'
import {masaCopy} from '../waitlist/masa-copy'

const releaseKey = 'tasks114-masa-catalog-card-2026-12-29'
const cardSlug = 'site-catalog-masa'

export async function up({db}: MigrateUpArgs) {
  // Reuse the append-only release backup store created by the earlier migration.
  // Snapshot only the catalog fields we own, never contacts or enrollment data.
  await db.execute(sql`
    INSERT INTO course_release_backups(release_key, course_snapshot, lesson_snapshots)
    SELECT ${releaseKey}, jsonb_build_object('id', id, 'slug', slug,
      'catalog_display', catalog_display, 'catalog_status_label', catalog_status_label,
      'catalog_format_label', catalog_format_label, 'catalog_description', catalog_description,
      'catalog_button_label', catalog_button_label, 'catalog_href', catalog_href), '[]'::jsonb
    FROM courses WHERE slug = ${cardSlug}
    ON CONFLICT(release_key) DO NOTHING
  `)
  await db.execute(sql`
    UPDATE courses SET catalog_display = 'open', catalog_status_label = ${masaCopy.badge},
      catalog_format_label = ${masaCopy.details}, catalog_description = ${masaCopy.description},
      catalog_button_label = ${masaCopy.cardCta}, catalog_href = '/courses/masa-banishima/waitlist'
    WHERE slug = ${cardSlug}
      AND id = (SELECT (course_snapshot->>'id')::integer FROM course_release_backups WHERE release_key = ${releaseKey})
      AND ROW(catalog_display, catalog_status_label, catalog_format_label, catalog_description, catalog_button_label, catalog_href)
        IS DISTINCT FROM ROW('open', ${masaCopy.badge}, ${masaCopy.details}, ${masaCopy.description}, ${masaCopy.cardCta}, '/courses/masa-banishima/waitlist')
  `)
}

export async function down({db}: MigrateDownArgs) {
  // Compare-and-restore: refuse to overwrite later editorial changes. Preserve
  // the immutable snapshot so repeated down/up cycles remain reversible.
  await db.execute(sql`
    UPDATE courses AS c SET catalog_display = previous.catalog_display,
      catalog_status_label = previous.catalog_status_label, catalog_format_label = previous.catalog_format_label,
      catalog_description = previous.catalog_description, catalog_button_label = previous.catalog_button_label,
      catalog_href = previous.catalog_href
    FROM course_release_backups AS backup,
      LATERAL jsonb_populate_record(NULL::courses, backup.course_snapshot) AS previous
    WHERE backup.release_key = ${releaseKey} AND c.id = previous.id AND c.slug = ${cardSlug}
      AND ROW(c.catalog_display, c.catalog_status_label, c.catalog_format_label, c.catalog_description, c.catalog_button_label, c.catalog_href)
        IS NOT DISTINCT FROM ROW('open', ${masaCopy.badge}, ${masaCopy.details}, ${masaCopy.description}, ${masaCopy.cardCta}, '/courses/masa-banishima/waitlist')
  `)
}
