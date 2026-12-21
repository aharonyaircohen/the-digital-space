import {APIError, type CollectionConfig, type Field} from 'payload'
import {enabledAdmin} from '../cms/admin.ts'
import {reportingWhere} from './policy.ts'
const admin = ({req}: {req: Parameters<typeof enabledAdmin>[0]}) => enabledAdmin(req)
const deny = () => false
const course: Field = {name:'course',type:'relationship',relationTo:'courses',required:true,index:true}
const revision: Field = {name:'revision',type:'number',required:true,defaultValue:1,admin:{readOnly:true}}
const protectedCollection = (slug: string, fields: Field[], title: string): CollectionConfig => ({
  slug, admin:{useAsTitle:title,group:'Waitlist',defaultColumns:['course',title,'updatedAt']},
  access:{read:admin,create:deny,update:deny,delete:deny},
  hooks:{beforeOperation:[({operation,args,req})=>{
    if (['read','readByID','find','findByID','count','readDistinct'].includes(operation)) {
      if(!enabledAdmin(req))throw new APIError('Admin required',403)
      ;(args as {overrideAccess?:boolean}).overrideAccess=false
    }
    return args
  }],beforeChange:[() => {throw new APIError('Use waitlist commands',403)}],beforeDelete:[() => {throw new APIError('Waitlist evidence retained',403)}]},
  fields,
})
export const RegistrationPolicies = protectedCollection('course-registration-policies',[
  {...course,unique:true}, {name:'mode',type:'text',required:true,defaultValue:'closed'},revision,
],'mode')
export const WaitlistConfigurations = protectedCollection('course-waitlist-configurations',[
  {...course,unique:true}, {name:'headline',type:'text',required:true,maxLength:140}, {name:'shortDescription',type:'textarea',required:true,maxLength:500},
  {name:'estimatedPriceLabel',type:'text',maxLength:120}, {name:'confirmationMessage',type:'textarea',required:true,maxLength:300},
  {name:'cohortLabel',type:'text',maxLength:100}, {name:'wordingVersion',type:'text',required:true,maxLength:80},revision,
],'headline')
export const Cohorts = protectedCollection('course-cohorts',[
  course,{name:'key',type:'text',required:true,maxLength:100},{name:'label',type:'text',required:true,maxLength:100},
  {name:'startsAt',type:'date'}, {name:'timeZone',type:'text',required:true,defaultValue:'Asia/Jerusalem'}, {name:'mode',type:'text'},revision,
],'label')
export const WaitlistEntries = protectedCollection('course-waitlist-entries',[
  course,{name:'cohort',type:'relationship',relationTo:'course-cohorts'}, {name:'fullName',type:'text',required:true,maxLength:120},
  {name:'emailNormalized',type:'text',maxLength:254},{name:'phoneNormalized',type:'text',maxLength:16},
  {name:'status',type:'text',required:true,defaultValue:'waiting',admin:{components:{Cell:'./app/(payload)/admin/_components/course-waitlist#WaitlistStatusCell'}}}, {name:'firstSource',type:'text',required:true},
  ...['utmSource','utmMedium','utmCampaign','utmTerm','utmContent'].map(name => ({name,type:'text',maxLength:200} as Field)),
  {name:'referrerOrigin',type:'text',maxLength:255}, {name:'requestedAt',type:'date',required:true},
  ...['notifiedAt','convertedAt','unsubscribedAt'].map(name => ({name,type:'date'} as Field)),
  {name:'statusChangedAt',type:'date',required:true},revision,{name:'requestWordingVersion',type:'text',required:true,maxLength:80},
],'fullName')
WaitlistEntries.admin = {...WaitlistEntries.admin,defaultColumns:['course','cohort','fullName','status','requestedAt'],description:'Distinct lead records, not unique humans. Shared contacts deduplicate. Dates are stored in UTC; workflow displays Asia/Jerusalem. Test identities never appear in reports.'}
WaitlistEntries.access!.read = ({req}) => {
  if (!enabledAdmin(req)) return false
  try {return reportingWhere()} catch {return false}
}
export const StatusEvents = protectedCollection('course-waitlist-status-events',[
  {name:'entry',type:'relationship',relationTo:'course-waitlist-entries',required:true,index:true},
  {name:'fromStatus',type:'text'},{name:'toStatus',type:'text',required:true},{name:'reason',type:'text',required:true},
  {name:'actor',type:'relationship',relationTo:'users'}, {name:'serviceActor',type:'text'},
  {name:'occurredAt',type:'date',required:true},{name:'enrollment',type:'relationship',relationTo:'enrollments'},
],'toStatus')
// Audit is queried through the authorized workflow, never expanded through public relations.
StatusEvents.access!.read = () => false
export const waitlistCollections = [RegistrationPolicies,WaitlistConfigurations,Cohorts,WaitlistEntries,StatusEvents]
