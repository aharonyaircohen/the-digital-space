/** Shared by migration SQL installation and local schema registration. */
export const approvedManifestChecks=[
  {name:'offering_manifest_object',expression:"jsonb_typeof(manifest)='object'"},
  {name:'offering_manifest_course',expression:"manifest ? 'courseId' AND (manifest->>'courseId')::integer=course_id"},
  {name:'offering_manifest_actor',expression:"manifest ? 'actor' AND length(btrim(manifest->>'actor'))>0"},
  {name:'offering_manifest_approval',expression:"manifest ? 'approvalReference' AND length(btrim(manifest->>'approvalReference'))>0"},
] as const

export const approvedManifestConstraintSQL=approvedManifestChecks.map(c=>`
 DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='offering_approved_manifests'::regclass AND conname='${c.name}') THEN
 ALTER TABLE offering_approved_manifests ADD CONSTRAINT ${c.name} CHECK(${c.expression});
 END IF;
 END $$;
`).join('\n')
