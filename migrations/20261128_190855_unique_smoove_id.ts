import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM "users" WHERE "external_ids_smoove_id" IS NOT NULL
        GROUP BY "external_ids_smoove_id" HAVING count(*) > 1
      ) THEN
        RAISE EXCEPTION 'Duplicate Smoove IDs exist. Resolve them before running this migration.' USING ERRCODE = '23505';
      END IF;
    END $$;
    CREATE UNIQUE INDEX "users_smoove_id_unique_idx" ON "users" ("external_ids_smoove_id")
      WHERE "external_ids_smoove_id" IS NOT NULL;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`DROP INDEX "users_smoove_id_unique_idx";`)
}
