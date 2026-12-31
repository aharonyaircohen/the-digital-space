-- Additive only; historical intent/payment rows remain unchanged.
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS final_price_minor numeric, ADD COLUMN IF NOT EXISTS allowed_email varchar;
ALTER TABLE checkout_intents ADD COLUMN IF NOT EXISTS expected_amount_minor bigint,
 ADD COLUMN IF NOT EXISTS coupon_id integer REFERENCES coupons(id) ON DELETE RESTRICT,
 ADD COLUMN IF NOT EXISTS coupon_code varchar;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS coupon_code varchar, ADD COLUMN IF NOT EXISTS discounted_payment boolean DEFAULT false;
CREATE INDEX IF NOT EXISTS checkout_coupon_reservations_idx ON checkout_intents(coupon_id) WHERE coupon_id IS NOT NULL;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='coupons_final_price_valid' AND conrelid='coupons'::regclass) THEN
 ALTER TABLE coupons ADD CONSTRAINT coupons_final_price_valid CHECK(final_price_minor IS NULL OR (final_price_minor>=100 AND final_price_minor=trunc(final_price_minor)));
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='checkout_expected_amount_valid' AND conrelid='checkout_intents'::regclass) THEN
 ALTER TABLE checkout_intents ADD CONSTRAINT checkout_expected_amount_valid CHECK(expected_amount_minor IS NULL OR (expected_amount_minor>=100 AND expected_amount_minor<=price_minor));
 END IF;
END $$;
-- Admin edits may deactivate a coupon, but cannot steal capacity from committed links.
CREATE OR REPLACE FUNCTION partial_coupon_reservation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE reserved bigint;
BEGIN
 SELECT count(*) INTO reserved FROM checkout_intents WHERE coupon_id=OLD.id AND status IN ('created','review');
 IF NEW.max_uses IS DISTINCT FROM OLD.max_uses AND NEW.max_uses<NEW.uses+reserved THEN
  RAISE EXCEPTION 'Maximum uses must cover existing uses and reserved checkouts';
 END IF;
 IF reserved>0 AND (NEW.course_id IS DISTINCT FROM OLD.course_id OR NEW.final_price_minor IS DISTINCT FROM OLD.final_price_minor) THEN
  RAISE EXCEPTION 'Course and final price cannot change while checkouts are reserved';
 END IF;
 RETURN NEW;
END $$;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='coupons'::regclass AND tgname='partial_coupon_reserved_capacity') THEN
 CREATE TRIGGER partial_coupon_reserved_capacity BEFORE UPDATE OF max_uses,course_id,final_price_minor ON coupons FOR EACH ROW EXECUTE FUNCTION partial_coupon_reservation_guard();
 END IF;
END $$;
