// Root records are retained; Payload's bounded internal versions remain prunable.
export const protectedTables = ['site_articles', 'site_pages', 'site_menus', 'site_systems', 'site_journeys', 'courses', 'lessons', 'media', 'site_article_media'] as const
const mediaTables = ['media', 'site_article_media']
const childTables = ['site_pages_sections', 'site_pages_sections_entries']
const documents = protectedTables.filter(t => !mediaTables.includes(t))
export const retentionSQL = `
CREATE TABLE IF NOT EXISTS cms_lifecycle_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor text NOT NULL, collection text NOT NULL, record_id text NOT NULL,
 operation text NOT NULL, operation_id uuid NOT NULL DEFAULT gen_random_uuid(),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 old_hash text, new_hash text NOT NULL, old_state jsonb, new_state jsonb NOT NULL
);
REVOKE ALL ON cms_lifecycle_audit FROM PUBLIC;
CREATE OR REPLACE FUNCTION cms_reject_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Retained content cannot be deleted or truncated: %', TG_TABLE_NAME USING ERRCODE = '23514'; END $$;
CREATE OR REPLACE FUNCTION cms_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Retained evidence is immutable' USING ERRCODE = '23514'; END $$;
${[...protectedTables, 'article_media_bytes', 'cms_lifecycle_audit'].map(table => `
DROP TRIGGER IF EXISTS cms_retained_delete ON "${table}";
CREATE TRIGGER cms_retained_delete BEFORE DELETE ON "${table}" FOR EACH ROW EXECUTE FUNCTION cms_reject_delete();
DROP TRIGGER IF EXISTS cms_retained_truncate ON "${table}";
CREATE TRIGGER cms_retained_truncate BEFORE TRUNCATE ON "${table}" FOR EACH STATEMENT EXECUTE FUNCTION cms_reject_delete();`).join('\n')}
${['article_media_bytes', 'cms_lifecycle_audit'].map(table => `
DROP TRIGGER IF EXISTS cms_retained_update ON "${table}";
CREATE TRIGGER cms_retained_update BEFORE UPDATE ON "${table}" FOR EACH ROW EXECUTE FUNCTION cms_immutable();`).join('\n')}
-- Both forward writes and archive scans use this exact predicate. Persisted
-- child rows are folded into the root document, not omitted from archive checks.
CREATE OR REPLACE FUNCTION cms_nested_reference(doc jsonb, slug text, media_id text) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE child jsonb;
BEGIN
 IF jsonb_typeof(doc)='object' THEN
   IF doc->>'relationTo'=slug AND coalesce(doc->'value'->>'id',doc->>'value')=media_id THEN RETURN true; END IF;
   FOR child IN SELECT value FROM jsonb_each(doc) LOOP IF cms_nested_reference(child,slug,media_id) THEN RETURN true; END IF; END LOOP;
 ELSIF jsonb_typeof(doc)='array' THEN
   FOR child IN SELECT value FROM jsonb_array_elements(doc) LOOP IF cms_nested_reference(child,slug,media_id) THEN RETURN true; END IF; END LOOP;
 END IF;
 RETURN false;
END $$;
CREATE OR REPLACE FUNCTION cms_references(doc jsonb, media_table text, m jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT cms_nested_reference(doc,replace(media_table,'_','-'),m->>'id') OR (media_table = 'media' AND doc->>'attachment_id' = m->>'id')
 OR (media_table = 'site_article_media' AND (doc->>'hero_id' = m->>'id' OR EXISTS (
 SELECT 1 FROM jsonb_each_text(CASE WHEN jsonb_typeof(doc->'assets') = 'object' THEN doc->'assets' ELSE '{}'::jsonb END) a WHERE a.value = m->>'id')))
 OR (coalesce(m->>'filename','') <> '' AND position(m->>'filename' IN doc::text) > 0)
 OR (coalesce(m->>'url','') <> '' AND position(m->>'url' IN doc::text) > 0)
$$;
CREATE OR REPLACE FUNCTION cms_document(t text, d jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
 IF t = 'site_pages' THEN
   RETURN d || jsonb_build_object('sections', (SELECT jsonb_agg(to_jsonb(s) || jsonb_build_object('entries',
     (SELECT jsonb_agg(to_jsonb(e)) FROM site_pages_sections_entries e WHERE e._parent_id=s.id)))
     FROM site_pages_sections s WHERE s._parent_id=(d->>'id')::integer));
 END IF;
 RETURN d;
END $$;
CREATE OR REPLACE FUNCTION cms_guard_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE m record; r record; d jsonb; previous jsonb; root_table text; published boolean; old_published boolean;
BEGIN
 PERFORM pg_advisory_xact_lock(18712, 1);
 d := to_jsonb(NEW); previous := CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
 IF TG_TABLE_NAME IN ('media','site_article_media') THEN
   IF TG_OP='UPDATE' AND EXISTS (SELECT 1 FROM unnest(ARRAY['filename','prefix','_object_key','source_key','source_hash']) k WHERE d->k IS DISTINCT FROM previous->k) THEN
     RAISE EXCEPTION 'Retained upload identity is immutable' USING ERRCODE='23514';
   END IF;
   IF coalesce((previous->>'unlisted')::boolean,false) AND NEW.unlisted IS NOT TRUE AND pg_trigger_depth() < 2 THEN RAISE EXCEPTION 'Unlisted media requires explicit published reuse' USING ERRCODE='23514'; END IF;
   IF previous->>'archived_at' IS NOT NULL AND d->>'archived_at' IS NULL THEN NEW.unlisted := true; d := to_jsonb(NEW); END IF;
   IF d->>'archived_at' IS NOT NULL THEN
     ${documents.map(table => `FOR r IN SELECT cms_document('${table}',to_jsonb(c)) doc FROM "${table}" c WHERE c.${['courses','lessons'].includes(table) ? 'state' : '_status'}='published' AND c.archived_at IS NULL LOOP
       IF cms_references(r.doc,TG_TABLE_NAME,d) THEN RAISE EXCEPTION 'Media is referenced by published content: ${table}/%',r.doc->>'id' USING ERRCODE='23514'; END IF;
     END LOOP;`).join('\n')}
   END IF;
 ELSE
   IF TG_TABLE_NAME IN ('site_articles','site_pages','site_menus','site_systems','site_journeys') AND previous->>'archived_at' IS NOT NULL AND d->>'archived_at' IS NULL THEN NEW._status := 'draft'; END IF;
   IF TG_TABLE_NAME='lessons' AND (d->>'archived_at' IS NOT NULL OR previous->>'archived_at' IS NOT NULL) THEN NEW.state := 'draft'; END IF;
   d := to_jsonb(NEW);
   root_table := TG_TABLE_NAME;
   IF TG_TABLE_NAME = 'site_pages_sections' THEN
     SELECT to_jsonb(p) INTO r FROM site_pages p WHERE p.id=NEW._parent_id;
     d := coalesce(r.to_jsonb,'{}'::jsonb) || jsonb_build_object('child',d);
     previous := coalesce(r.to_jsonb,'{}'::jsonb) || jsonb_build_object('child',previous);
   ELSIF TG_TABLE_NAME = 'site_pages_sections_entries' THEN
     SELECT to_jsonb(p) INTO r FROM site_pages p JOIN site_pages_sections s ON s._parent_id=p.id WHERE s.id=NEW._parent_id;
     d := coalesce(r.to_jsonb,'{}'::jsonb) || jsonb_build_object('child',d);
     previous := coalesce(r.to_jsonb,'{}'::jsonb) || jsonb_build_object('child',previous);
   ELSE
     d := cms_document(root_table,d); previous := cms_document(root_table,previous);
   END IF;
   published := d->>'archived_at' IS NULL AND (d->>'_status'='published'
      OR d->>'state'='published');
   old_published := previous->>'archived_at' IS NULL AND (previous->>'_status'='published'
      OR previous->>'state'='published');
   ${mediaTables.map(table => `FOR m IN SELECT to_jsonb(x) doc FROM "${table}" x LOOP
     IF cms_references(d,'${table}',m.doc) THEN
       IF m.doc->>'archived_at' IS NOT NULL AND (published OR NOT coalesce(cms_references(previous,'${table}',m.doc),false)) THEN
         RAISE EXCEPTION 'Archived media cannot be selected or published' USING ERRCODE='23514';
       END IF;
       IF published AND (NOT coalesce(old_published,false) OR NOT coalesce(cms_references(previous,'${table}',m.doc),false)) AND (m.doc->>'unlisted')::boolean THEN
         UPDATE "${table}" SET unlisted=false WHERE id=(m.doc->>'id')::integer;
       END IF;
     END IF;
   END LOOP;`).join('\n')}
   IF TG_TABLE_NAME='courses' THEN
     IF d->>'archived_at' IS NOT NULL OR (previous->>'archived_at' IS NOT NULL AND d->>'archived_at' IS NULL) THEN NEW.registration_paused := true; END IF;
   END IF;
 END IF;
 RETURN NEW;
END $$;
${[...protectedTables, ...childTables].map(table => `
DROP TRIGGER IF EXISTS cms_retained_write ON "${table}";
CREATE TRIGGER cms_retained_write BEFORE INSERT OR UPDATE ON "${table}" FOR EACH ROW EXECUTE FUNCTION cms_guard_write();`).join('\n')}
CREATE OR REPLACE FUNCTION cms_audit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a jsonb := CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END; b jsonb := to_jsonb(NEW); op text;
BEGIN
 op := CASE WHEN a->>'archived_at' IS NULL AND b->>'archived_at' IS NOT NULL THEN 'archive'
 WHEN a->>'archived_at' IS NOT NULL AND b->>'archived_at' IS NULL THEN 'restore'
 WHEN (b->>'_status'='published'
   OR b->>'state'='published') AND (a->>'_status' IS DISTINCT FROM b->>'_status' OR a->>'state' IS DISTINCT FROM b->>'state') THEN 'publish' END;
 IF op IS NOT NULL THEN
 INSERT INTO public.cms_lifecycle_audit(actor,collection,record_id,operation,old_hash,new_hash,old_state,new_state)
 VALUES(coalesce(nullif(current_setting('cms.actor',true),''),b->>'archived_by_id',session_user),TG_TABLE_NAME,b->>'id',op,
 CASE WHEN TG_OP='UPDATE' THEN encode(sha256(convert_to(a::text,'UTF8')),'hex') END,encode(sha256(convert_to(b::text,'UTF8')),'hex'),
 jsonb_build_object('status',a->'_status','state',a->'state','archivedAt',a->'archived_at','archivedBy',a->'archived_by_id','archiveReason',a->'archive_reason','catalogDisplay',a->'catalog_display','interestFormOpen',a->'interest_form_open'),
 jsonb_build_object('status',b->'_status','state',b->'state','archivedAt',b->'archived_at','archivedBy',b->'archived_by_id','catalogDisplay',b->'catalog_display','interestFormOpen',b->'interest_form_open'));
 END IF;
 RETURN NEW;
END $$;
${protectedTables.map(table => `DROP TRIGGER IF EXISTS cms_audit_event ON "${table}";
CREATE TRIGGER cms_audit_event AFTER INSERT OR UPDATE ON "${table}" FOR EACH ROW EXECUTE FUNCTION cms_audit();`).join('\n')}
`
