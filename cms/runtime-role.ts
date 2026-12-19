import type {Pool} from 'pg'

/** Allows startup to identify this guard without logging arbitrary DB errors. */
export class UnsafeCmsRuntimeError extends Error {
  constructor() {
    super('Unsafe CMS runtime database capability; configure a separate restricted runtime role and privileged migration connection.')
  }
}

/** Never repair deployment grants at startup. Managed owner roles warn by default;
 * ENFORCE_RESTRICTED_DB_ROLE=true requires a separate restricted runtime role. */
export async function assertRestrictedRuntime(pool: Pick<Pool, 'query'>) {
  const result = await pool.query(`
    WITH reachable AS (SELECT oid,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_roles WHERE pg_has_role(current_user,oid,'MEMBER'))
    SELECT
      EXISTS(SELECT 1 FROM reachable WHERE rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) AS elevated,
      EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND (pg_has_role(current_user,c.relowner,'MEMBER') OR
        (c.relkind IN ('r','p') AND has_table_privilege(current_user,c.oid,'TRUNCATE')))) AS owns_or_truncates,
      EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='public' AND pg_has_role(current_user,p.proowner,'MEMBER')) AS owns_functions,
      EXISTS(SELECT 1 FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema' AND has_schema_privilege(current_user,oid,'CREATE')) OR
      EXISTS(SELECT 1 FROM pg_database WHERE datname=current_database() AND pg_has_role(current_user,datdba,'MEMBER')) AS ddl,
      has_table_privilege(current_user,'cms_lifecycle_audit','INSERT,UPDATE,DELETE,TRUNCATE') AS audit_write,
      has_table_privilege(current_user,'article_media_bytes','UPDATE,DELETE,TRUNCATE') AS byte_write,
      EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN
       ('site_articles','site_pages','site_menus','site_systems','site_journeys','courses','lessons','media','site_article_media')
       AND (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid=c.oid AND t.tgname IN ('cms_retained_truncate','cms_retained_delete','cms_retained_write','cms_audit_event') AND t.tgenabled IN ('O','A')) <> 4) AS missing_guards
  `)
  if (!result.rows[0]) throw new UnsafeCmsRuntimeError()
  if (Object.values(result.rows[0]).some(Boolean)) {
    if (process.env.ENFORCE_RESTRICTED_DB_ROLE === 'true') throw new UnsafeCmsRuntimeError()
    console.warn('[cms-runtime] WARNING: managed owner or privileged database capabilities detected; continuing startup because ENFORCE_RESTRICTED_DB_ROLE is not "true". App/Payload no-hard-delete and retained-archive enforcement remain active. Use a restricted runtime role and ENFORCE_RESTRICTED_DB_ROLE=true for strict database-role enforcement.')
  }
}
