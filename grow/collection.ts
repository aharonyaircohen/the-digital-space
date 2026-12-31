import type { CollectionConfig, Field, FieldAccess } from 'payload'
import { integrationAccess } from '../integrations/collections'
import { consentInputFromPaymentData, getPaymentConsentBatcher } from '../landing/payment-consent'

const hidden = {create: () => false, read: () => false, update: () => false}

export const growPageUrlRead: FieldAccess = ({req}) => req.user?.role === 'admin' && !req.user.disabled
export const outcomes = [
  {value:'enrolled',label:'Enrolled'}, {value:'already_enrolled',label:'Already enrolled'},
  {value:'needs_review',label:'Needs review'}, {value:'not_paid',label:'Unpaid'},
  {value:'failed',label:'Failed'}, {value:'refunded_access_kept',label:'Refunded — access retained'},
  {value:'refunded_access_revoked',label:'Refunded — access revoked'},
]
export const approvalStates = [
  {value:'not_configured',label:'Not configured'}, {value:'queued',label:'Queued'},
  {value:'retrying',label:'Retrying'},
  {value:'sent',label:'Sent'}, {value:'failed',label:'Failed'},
]
export const growCourseFields: Field[] = [
  {name:'growWebhookTokenHash', label: "Grow webhook token hash",type:'text',unique:true,admin:{hidden:true},access:hidden},
  {name:'growPageUrl',type:'text',label:'Grow payment page URL',access:{read:growPageUrlRead,update:()=>false,create:()=>false},admin:{hidden:true,readOnly:true},validate: (value: string | null | undefined) => {
    if (!value) return true
    try {
      const url = new URL(value)
      if (url.protocol === 'https:' && !url.username && !url.password) return true
    } catch { return 'Enter a valid HTTPS URL.' }
    return 'Enter a valid HTTPS URL.'
  }},
  {name:'growExpectedSum',type:'number',admin:{hidden:true,readOnly:true},access:{create:()=>false,update:()=>false},label:'Expected price (ILS)',min:0,max:99999999.99},
  {name:'growPageId',type:'text',admin:{hidden:true,readOnly:true},access:{create:()=>false,update:()=>false},label:'Grow page ID',maxLength:160},
  {name:'growConnection', label: "Grow connection",type:'ui',admin:{components:{Field:'./app/(payload)/admin/_components/grow-admin#GrowConnection'}}},
]

export const Payments: CollectionConfig = {
  slug:'payments', labels:{singular:'Payment',plural:'Payments'}, access:integrationAccess, defaultSort:'-paidAt',
  admin:{useAsTitle:'asmachta', components:{beforeListTable:['./app/(payload)/admin/_components/grow-admin#PaymentFilters']}, defaultColumns:['paidAt','course','payerName','payerEmail','sum','discountedPayment','couponCode','asmachta','outcome','consentStatus','reviewReason','approveStatus']},
  indexes:[{fields:['provider','environment','transactionId'],unique:true}],
  fields:[
    {name:'provider',type:'text',label:'Provider',required:true,defaultValue:'grow'},
    {name:'inbox',type:'relationship',relationTo:'webhook-inbox',unique:true,label:'Incoming event'},
    {name:'transactionId',type:'text',label:'Transaction ID'},
    {name:'asmachta',type:'text',label:'Reference'},
    {name:'statusCode',type:'text',label:'Status code'},
    {name:'statusText',type:'text',label:'Provider status'},
    {name:'sum',type:'number',label:'Amount (ILS)'},
    {name:'paymentsNum',type:'number',label:'Installment count'},
    {name:'allPaymentsNum',type:'number',label:'Installment total'},
    {name:'paymentType',type:'text',label:'Payment type'},
    {name:'transactionTypeId',type:'text',label:'Transaction type'},
    {name:'payerName',type:'text',label:'Payer name'},
    {name:'payerEmail',type:'text',label:'Payment email'},
    {name:'payerPhone',type:'text',label:'Phone'},
    {name:'loginEmail',type:'text',label:'Login email'},
    {name:'course',type:'relationship',relationTo:'courses',label:'Course',index:true},
    {name:'user',type:'relationship',relationTo:'users',label:'Learner',index:true},
    {name:'pageId',type:'text',label:'Received page ID'},
    {name:'outcome',type:'select',required:true,options:outcomes,label:'Status',index:true},
    {name:'verificationVersion', label: "Verification version",type:'text',admin:{readOnly:true}},
    {name:'couponCode',label:'Coupon code',type:'text',admin:{readOnly:true}},
    {name:'discountedPayment',label:'Paid amount differs from list price',type:'checkbox',defaultValue:false,admin:{readOnly:true}},
    {name:'evaluatedPriceMinor', label: "Evaluated price minor",type:'number',admin:{readOnly:true}},
    {name:'reviewReason',type:'select',label:'Review reason',options:[
      ...['missing_reference','course_mismatch','intent_expired','evidence_missing','intent_already_used'].map(value=>({value,label:value.replaceAll('_', ' ').replace(/^./, first => first.toUpperCase())})),
      {value:'missing_email',label:'Missing or invalid login email'}, {value:'unknown_course',label:'Course not found'},
      {value:'sum_mismatch',label:'Amount below expected price'}, {value:'page_mismatch',label:'Page ID mismatch'},
      {value:'learner_disabled',label:'Learner account disabled'}, {value:'admin_email',label:'Administrator account email'},
      {value:'invalid_body',label:'Invalid request'}, {value:'invalid_learner',label:'Invalid learner details'},
    ]},
    {name:'approveStatus',type:'select',required:true,options:approvalStates,label:'Grow approval'},
    {name:'environment',type:'text',label:'Environment',admin:{readOnly:true,hidden:process.env.GROW_MAKE_PAYMENTS_ENABLED!=='true'}},
    {name:'growMakeReviewReason',type:'text',label:'Grow/Make review reason',admin:{readOnly:true,hidden:process.env.GROW_MAKE_PAYMENTS_ENABLED!=='true'}},
    {name:'decisionDigest',type:'text',label:'Decision digest',admin:{readOnly:true,hidden:true}},
    {name:'approvalOutcome',type:'select',label:'Grow/Make approval',options:[
      {value:'pending',label:'Pending'},{value:'approved',label:'Approved'},{value:'failed',label:'Failed'},
    ],admin:{readOnly:true,hidden:process.env.GROW_MAKE_PAYMENTS_ENABLED!=='true'}},
    {name:'approvalAttempts',type:'number',label:'Approval attempts',admin:{readOnly:true,hidden:process.env.GROW_MAKE_PAYMENTS_ENABLED!=='true'}},
    {name:'consentStatus',type:'text',label:'Consent',virtual:true,admin:{readOnly:true,components:{Cell:'./app/(payload)/admin/_components/grow-admin#ConsentCell',Field:'./app/(payload)/admin/_components/grow-admin#ConsentField'}},
     hooks:{afterRead:[async ({context, data, req, siblingData, value}) => {
       if (typeof value === 'string' && value) return value
       return getPaymentConsentBatcher(context ?? req.context, req.payload.db.pool).resolve(
         consentInputFromPaymentData(data, siblingData),
       )
     }]}},
    // cardExp (Grow) is intentionally not written anymore; stored historical values may still exist.
    {name:'approvalData', label: "Approval data",type:'json',admin:{hidden:true},access:hidden},
    {name:'paidAt',type:'date',label:'Paid at'},
    {name:'refundedAt',type:'date',label:'Refund recorded at'},
    {name:'refundedBy',type:'relationship',relationTo:'users',label:'Refund recorded by'},
    {name:'growActions', label: "Grow actions",type:'ui',admin:{components:{Field:'./app/(payload)/admin/_components/grow-admin#PaymentActions'}}},
  ],
}
