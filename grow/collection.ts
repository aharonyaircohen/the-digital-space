import type { CollectionConfig, Field, FieldAccess, FieldAccessArgs } from 'payload'
import { integrationAccess } from '../integrations/collections'
import { consentInputFromPaymentData, getPaymentConsentBatcher } from '../landing/payment-consent'
import { isScreeningEnabled } from '../landing/screening-config'
import { screeningCourseSlug } from '../landing/screening'

const hidden = {create: () => false, read: () => false, update: () => false}

async function courseSlugForAccess({req, id, data, doc}: FieldAccessArgs): Promise<string | null> {
  for (const source of [data, doc]) {
    const slug = (source as {slug?: unknown} | undefined)?.slug
    if (typeof slug === 'string' && slug.length > 0) return slug
  }
  if (id === undefined || id === null) return null
  try {
    const course = await req.payload.findByID({
      collection: 'courses',
      id,
      overrideAccess: true,
      depth: 0,
      select: {slug: true},
    })
    const slug = (course as {slug?: unknown} | null | undefined)?.slug
    return typeof slug === 'string' && slug.length > 0 ? slug : null
  } catch {
    return null
  }
}

// Screening gates the masa-banishima checkout, so non-admin reads must not see
// its Grow payment URL. A selected projection may omit slug: resolve it safely
// by id, and fail closed if that is not possible. Off returns true without DB.
export const growPageUrlRead: FieldAccess = async (args) => {
  if (!isScreeningEnabled()) return true
  if ((args.req.user as {role?: string} | null | undefined)?.role === 'admin') return true
  const slug = await courseSlugForAccess(args)
  return slug !== null && slug !== screeningCourseSlug
}
export const outcomes = [
  {value:'enrolled',label:'נרשם לקורס'}, {value:'already_enrolled',label:'כבר רשום'},
  {value:'needs_review',label:'נדרשת בדיקה'}, {value:'not_paid',label:'לא שולם'},
  {value:'failed',label:'נכשל'}, {value:'refunded_access_kept',label:'הוחזר עם גישה'},
  {value:'refunded_access_revoked',label:'הוחזר והגישה בוטלה'},
]
export const approvalStates = [
  {value:'not_configured',label:'לא הוגדר'}, {value:'queued',label:'בתור'},
  {value:'retrying',label:'בניסיון חוזר'},
  {value:'sent',label:'נשלח'}, {value:'failed',label:'נכשל'},
]
export const growCourseFields: Field[] = [
  {name:'growWebhookTokenHash',type:'text',unique:true,admin:{hidden:true},access:hidden},
  {name:'growPageUrl',type:'text',label:'קישור לדף התשלום ב-Grow',access:{read:growPageUrlRead},validate: (value: string | null | undefined) => {
    if (!value) return true
    try {
      const url = new URL(value)
      if (url.protocol === 'https:' && !url.username && !url.password) return true
    } catch { return 'יש להזין קישור HTTPS תקין.' }
    return 'יש להזין קישור HTTPS תקין.'
  }},
  {name:'growExpectedSum',type:'number',label:'מחיר צפוי (₪)',min:0,max:99999999.99},
  {name:'growPageId',type:'text',label:'מזהה דף Grow',maxLength:160},
  {name:'growConnection',type:'ui',admin:{components:{Field:'./app/(payload)/admin/_components/grow-admin#GrowConnection'}}},
]

export const Payments: CollectionConfig = {
  slug:'payments', labels:{singular:'תשלום',plural:'תשלומים'}, access:integrationAccess, defaultSort:'-paidAt',
  admin:{useAsTitle:'asmachta', components:{beforeListTable:['./app/(payload)/admin/_components/grow-admin#PaymentFilters']}, defaultColumns:['paidAt','course','payerName','payerEmail','sum','asmachta','outcome','consentStatus','reviewReason','approveStatus']},
  indexes:[{fields:['provider','transactionId'],unique:true}],
  fields:[
    {name:'provider',type:'text',label:'ספק',required:true,defaultValue:'grow'},
    {name:'inbox',type:'relationship',relationTo:'webhook-inbox',unique:true,label:'אירוע נכנס'},
    {name:'transactionId',type:'text',label:'מזהה עסקה'},
    {name:'asmachta',type:'text',label:'אסמכתא'},
    {name:'statusCode',type:'text',label:'קוד מצב'},
    {name:'statusText',type:'text',label:'מצב אצל הספק'},
    {name:'sum',type:'number',label:'סכום (₪)'},
    {name:'paymentsNum',type:'number',label:'מספר תשלומים'},
    {name:'allPaymentsNum',type:'number',label:'סך תשלומים'},
    {name:'paymentType',type:'text',label:'סוג תשלום'},
    {name:'transactionTypeId',type:'text',label:'סוג עסקה'},
    {name:'payerName',type:'text',label:'שם המשלם'},
    {name:'payerEmail',type:'text',label:'אימייל לתשלום'},
    {name:'payerPhone',type:'text',label:'טלפון'},
    {name:'loginEmail',type:'text',label:'אימייל לכניסה'},
    {name:'course',type:'relationship',relationTo:'courses',label:'קורס',index:true},
    {name:'user',type:'relationship',relationTo:'users',label:'לומד',index:true},
    {name:'pageId',type:'text',label:'מזהה דף שהתקבל'},
    {name:'outcome',type:'select',required:true,options:outcomes,label:'מצב',index:true},
    {name:'reviewReason',type:'select',label:'סיבת בדיקה',options:[
      {value:'missing_email',label:'אימייל לכניסה חסר או שגוי'}, {value:'unknown_course',label:'הקורס לא נמצא'},
      {value:'sum_mismatch',label:'הסכום נמוך מהצפוי'}, {value:'page_mismatch',label:'מזהה הדף אינו תואם'},
      {value:'learner_disabled',label:'חשבון הלומד מושבת'}, {value:'admin_email',label:'אימייל של חשבון מנהל'},
      {value:'invalid_body',label:'בקשה לא תקינה'}, {value:'invalid_learner',label:'פרטי לומד לא תקינים'},
    ]},
    {name:'approveStatus',type:'select',required:true,options:approvalStates,label:'אישור ל-Grow'},
    {name:'consentStatus',type:'text',label:'הסכמה',virtual:true,admin:{readOnly:true,components:{Cell:'./app/(payload)/admin/_components/grow-admin#ConsentCell'}},
     hooks:{afterRead:[async ({context, data, req, siblingData, value}) => {
       if (typeof value === 'string' && value) return value
       return getPaymentConsentBatcher(context ?? req.context, req.payload.db.pool).resolve(
         consentInputFromPaymentData(data, siblingData),
       )
     }]}},
    // cardExp (Grow) is intentionally not written anymore; stored historical values may still exist.
    {name:'approvalData',type:'json',admin:{hidden:true},access:hidden},
    {name:'paidAt',type:'date',label:'מועד תשלום'},
    {name:'refundedAt',type:'date',label:'מועד רישום החזר'},
    {name:'refundedBy',type:'relationship',relationTo:'users',label:'ההחזר נרשם על ידי'},
    {name:'growActions',type:'ui',admin:{components:{Field:'./app/(payload)/admin/_components/grow-admin#PaymentActions'}}},
  ],
}
