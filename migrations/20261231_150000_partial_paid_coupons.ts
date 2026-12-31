import {readPartialCouponsSQL} from '../offering/sql-source.mjs'
import {type MigrateUpArgs,type MigrateDownArgs,sql} from '@payloadcms/db-postgres'
/** Additive only. Existing intents fall back to their original list price. */
export async function up({db}:MigrateUpArgs):Promise<void>{
 await db.execute(sql.raw(await readPartialCouponsSQL()))
}
export async function down({db}:MigrateDownArgs):Promise<void>{
 await db.execute(sql`
 DROP TRIGGER partial_coupon_reserved_capacity ON coupons;
 DROP FUNCTION partial_coupon_reservation_guard();
 ALTER TABLE payments DROP COLUMN discounted_payment, DROP COLUMN coupon_code;
 DROP INDEX checkout_coupon_reservations_idx;
 ALTER TABLE checkout_intents DROP CONSTRAINT checkout_expected_amount_valid, DROP COLUMN coupon_code, DROP COLUMN coupon_id, DROP COLUMN expected_amount_minor;
 ALTER TABLE coupons DROP CONSTRAINT coupons_final_price_valid, DROP COLUMN allowed_email, DROP COLUMN final_price_minor;
 `)
}
