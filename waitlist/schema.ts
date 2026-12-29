import {z} from 'zod'
import {normalizeName, normalizeEmail, normalizeContactPhone, unsafeText} from './normalize.ts'
export const statuses = ['waiting','notified','converted','unsubscribed'] as const
export const modes = ['waitlist','open','closed'] as const
export const sources = ['course_page','catalog','direct','admin_import'] as const
const text = (max: number) => z.string().max(max).refine(v => !unsafeText.test(v))
const normalize = (fn: (value: string) => string | null, max: number) => text(max).transform((v, ctx) => {
  try {return fn(v)} catch {ctx.addIssue({code:'custom',message:'invalid'});return z.NEVER}
})
export const submissionSchema = z.strictObject({
  fullName: normalize(normalizeName, 240), email: normalize(normalizeEmail, 320).prefault(''), phone: normalize(normalizeContactPhone, 40).prefault(''),
  cohortKey: text(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  source: z.enum(['course_page','catalog','direct']).default('direct'),
  utmSource:text(200).optional(), utmMedium:text(200).optional(), utmCampaign:text(200).optional(), utmTerm:text(200).optional(), utmContent:text(200).optional(),
  honeypot:text(500).prefault(''),
}).refine(v => !!(v.email || v.phone), {path:['email'],message:'contact_required'})
export type Submission = z.output<typeof submissionSchema>
export const idSchema = z.coerce.number().int().positive().max(2147483647)
export const modeSchema = z.strictObject({mode:z.enum(modes), expectedRevision:z.number().int().min(0), cohortId:idSchema.optional()})
export const statusSchema = z.strictObject({status:z.enum(statuses), expectedRevision:z.number().int().positive(), reason:z.enum(['approved_notification','verified_enrollment','verified_unsubscribe','verified_renewal']), enrollmentId:idSchema.optional()})
const copy = (max: number) => text(max).trim().min(1).refine(v => !/[\u2013\u2014]/u.test(v))
export const priceStagesSchema = z.array(z.strictObject({label:copy(200), amount:z.number().finite().min(0).max(99999999), note:text(300).optional()})).max(2)
export const configurationSchema = z.strictObject({priceStages:priceStagesSchema.optional(), formHint:text(200).nullable().optional(), submitNote:text(300).nullable().optional(), headline:text(140).trim().refine(v => !/[\u2013\u2014]/u.test(v)), shortDescription:copy(500), estimatedPriceLabel:copy(120).nullable().optional(), confirmationMessage:copy(300), cohortLabel:copy(100).nullable().optional(), wordingVersion:copy(80), expectedRevision:z.number().int().min(0)})
export const cohortSchema = z.strictObject({deliveryType:z.enum(['recorded','live']).default('recorded'),key:text(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/), label:copy(100), startsAt:z.iso.datetime().nullable().optional(), timeZone:text(80).default('Asia/Jerusalem')})
export const filterSchema = z.strictObject({course:idSchema.optional(),cohort:idSchema.optional(),status:z.enum([...statuses,'all']).optional(),limit:z.coerce.number().int().min(1).max(100).default(50),after:idSchema.optional()})
