import type {Pool} from '../database/transaction.ts'
import {fail} from './policy.ts'
/** Runtime must not own (or be able to assume ownership of) the evidence guards. */
export async function assertConversionRuntime(db:Pick<Pool,'query'>) {
 const {rows:[r]}=await db.query(`SELECT
 EXISTS(SELECT 1 FROM pg_roles WHERE pg_has_role(current_user,oid,'MEMBER') AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)) AS elevated,
 EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='public' AND (pg_has_role(current_user,nspowner,'MEMBER') OR has_schema_privilege(current_user,oid,'CREATE'))) OR EXISTS(SELECT 1 FROM pg_database WHERE datname=current_database() AND pg_has_role(current_user,datdba,'MEMBER')) AS ddl,
 EXISTS(SELECT 1 FROM pg_class WHERE oid IN ('conversion_journal'::regclass,'conversion_dispatches'::regclass,'registration_offerings'::regclass,'waitlist_invitations'::regclass,'conversion_recipients'::regclass,'conversion_checkouts'::regclass) AND pg_has_role(current_user,relowner,'MEMBER')) AS owns_tables,
 EXISTS(SELECT 1 FROM pg_proc WHERE proname IN ('conversion_guard','conversion_policy_guard') AND pg_has_role(current_user,proowner,'MEMBER')) AS owns_guards,
 has_table_privilege(current_user,'conversion_journal','UPDATE,DELETE,TRUNCATE') AS journal_mutation,
 (SELECT count(*)<>2 FROM pg_trigger WHERE tgrelid='conversion_journal'::regclass AND tgname IN ('conversion_guard','conversion_no_truncate') AND tgenabled IN ('O','A')) AS missing_guards`)
 if(!r||Object.values(r).some(Boolean))fail('restricted_conversion_runtime_required',503)
}
