import type {Connection} from '../database/transaction.ts'
import {normalizeCouponCode,isValidCouponCode} from './coupon-code.ts'
export type PaidCoupon = {id:number;code:string;course_id:number;final_price_minor:number|null;allowed_email:string|null;active:boolean;expires_at:Date|null;uses:number;max_uses:number}
/** Null final price denotes the existing full scholarship path. */
export function paidCouponAmount(coupon:PaidCoupon|undefined,email:string,listPrice:number,now=new Date()) {
 if(!coupon || !coupon.active || coupon.final_price_minor===null || !Number.isSafeInteger(coupon.final_price_minor) || coupon.final_price_minor<100 || coupon.final_price_minor>=listPrice || Number(coupon.uses)>=Number(coupon.max_uses) || coupon.expires_at && +coupon.expires_at<=+now || coupon.allowed_email && coupon.allowed_email.trim().toLowerCase()!==email.trim().toLowerCase())return null
 return coupon.final_price_minor
}
/** Caller holds this lock until the intent reservation commits; parallel last-use claims serialize. */
export async function reservePaidCoupon(db:Connection,courseId:number,raw:string,email:string,listPrice:number) {
 const code=normalizeCouponCode(raw)
 if(!code||!isValidCouponCode(code))return null
 const {rows:[coupon]}=await db.query<PaidCoupon>('SELECT * FROM coupons WHERE course_id=$1 AND code=$2 FOR UPDATE',[courseId,code])
 if(coupon && coupon.final_price_minor!==null)coupon.final_price_minor=Number(coupon.final_price_minor)
 const amount=paidCouponAmount(coupon,email,listPrice)
 if(amount===null)return null
 // Review reservations remain held: an uncertain provider result must never free a paid claim.
 const {rows:[pending]}=await db.query<{n:string}>("SELECT count(*)::text n FROM checkout_intents WHERE coupon_id=$1 AND status IN ('created','review')",[coupon.id])
 if(Number(coupon.uses)+Number(pending.n)>=Number(coupon.max_uses))return null
 return {coupon,amount}
}

/** Routing only; authorization, expiry and capacity are checked again under lock. */
export async function isPaidCoupon(db:Pick<Connection,'query'>,slug:string,code:string|null) {
 if(!code)return false
 return !!(await db.query('SELECT 1 FROM coupons p JOIN courses c ON c.id=p.course_id WHERE c.slug=$1 AND p.code=$2 AND p.final_price_minor IS NOT NULL',[slug,normalizeCouponCode(code)])).rows.length
}
