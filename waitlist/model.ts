import {adminFieldLabel} from '../admin/field-label.ts'
import {APIError, type CollectionConfig, type Field} from 'payload'
import {enabledAdmin} from '../cms/admin.ts'
import {reportingWhere} from './policy.ts'
const admin = ({req}: {req: Parameters<typeof enabledAdmin>[0]}) => enabledAdmin(req)
const deny = () => false
const course: Field = {name:'course', label: "Course",type:'relationship',relationTo:'courses',required:true,index:true}
const revision: Field = {name:'revision', label: "Revision",type:'number',required:true,defaultValue:1,admin:{readOnly:true}}
const protectedCollection = (slug: string, fields: Field[], title: string): CollectionConfig => ({
  slug, labels: ({"course-registration-policies": {singular:"Course registration policy", plural:"Course registration policies"},"course-waitlist-configurations": {singular:"Waitlist configuration", plural:"Waitlist configurations"},"course-cohorts": {singular:"Cohort", plural:"Cohorts"},"course-waitlist-entries": {singular:"Waitlist entry", plural:"Waitlist entries"},"course-waitlist-status-events": {singular:"Waitlist status event", plural:"Waitlist status events"}} as Record<string, {singular: string; plural: string}>)[slug], admin:{useAsTitle:title,group:'Waitlist',defaultColumns:['course',title,'updatedAt']},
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
  {...course,unique:true}, {name:'mode', label: "Registration mode",type:'text',required:true,defaultValue:'closed'},revision,
],'mode')
export const WaitlistConfigurations = protectedCollection('course-waitlist-configurations',[
  {...course,unique:true}, {name:'headline', label: "Headline",type:'text',maxLength:140,admin:{description:'Leave empty to hide the heading.'}}, {name:'shortDescription', label: "Short description",type:'textarea',required:true,maxLength:500},
  {name:'priceStages', label:'Display price stages', type:'json', admin:{description:'Up to two display-only stages: label, amount (ILS), optional note. Configure using Course waitlist settings.'}},
  {name:'formHint', label:'Form hint', type:'text', maxLength:200},
  {name:'submitNote', label:'Submit note', type:'textarea', maxLength:300},
  {name:'estimatedPriceLabel', label: "Estimated price label",type:'text',maxLength:120}, {name:'confirmationMessage', label: "Confirmation message",type:'textarea',required:true,maxLength:300},
  {name:'cohortLabel', label: "Cohort label",type:'text',maxLength:100}, {name:'wordingVersion', label: "Wording version",type:'text',required:true,maxLength:80},revision,
],'headline')
export const Cohorts = protectedCollection('course-cohorts',[
  course,{name:'deliveryType',label:'Delivery type',type:'select',options:[{label:'Recorded',value:'recorded'},{label:'Live',value:'live'}],defaultValue:'recorded',required:true},{name:'key', label: "Key",type:'text',required:true,maxLength:100},{name:'label', label: "Label",type:'text',required:true,maxLength:100},
  {name:'startsAt', label: "Starts at",type:'date'}, {name:'timeZone', label: "Time zone",type:'text',required:true,defaultValue:'Asia/Jerusalem'}, {name:'mode', label: "Registration mode",type:'text'},revision,
],'label')
export const WaitlistEntries = protectedCollection('course-waitlist-entries',[
  course,{name:'cohort', label: "Cohort",type:'relationship',relationTo:'course-cohorts'}, {name:'fullName', label: "Full name",type:'text',required:true,maxLength:120},
  {name:'emailNormalized', label: "Email normalized",type:'text',maxLength:254},{name:'phoneNormalized', label: "Phone normalized",type:'text',maxLength:16},
  {name:'status', label: "Status",type:'text',required:true,defaultValue:'waiting',admin:{components:{Cell:'./app/(payload)/admin/_components/course-waitlist#WaitlistStatusCell'}}}, {name:'firstSource', label: "First source",type:'text',required:true},
  ...['utmSource','utmMedium','utmCampaign','utmTerm','utmContent'].map(name => ({name,label:adminFieldLabel(name),type:'text',maxLength:200} as Field)),
  {name:'referrerOrigin', label: "Referrer origin",type:'text',maxLength:255}, {name:'requestedAt', label: "Requested at",type:'date',required:true},
  ...['notifiedAt','convertedAt','unsubscribedAt'].map(name => ({name,label:adminFieldLabel(name),type:'date'} as Field)),
  {name:'statusChangedAt', label: "Status changed at",type:'date',required:true},revision,{name:'requestWordingVersion', label: "Request wording version",type:'text',required:true,maxLength:80},
],'fullName')
WaitlistEntries.admin = {...WaitlistEntries.admin,defaultColumns:['course','cohort','fullName','status','requestedAt'],description:'Distinct lead records, not unique humans. Shared contacts deduplicate. Dates are stored in UTC; workflow displays Asia/Jerusalem. Test identities never appear in reports.'}
WaitlistEntries.access!.read = ({req}) => {
  if (!enabledAdmin(req)) return false
  try {return reportingWhere()} catch {return false}
}
export const StatusEvents = protectedCollection('course-waitlist-status-events',[
  {name:'entry', label: "Entry",type:'relationship',relationTo:'course-waitlist-entries',required:true,index:true},
  {name:'fromStatus', label: "From status",type:'text'},{name:'toStatus', label: "To status",type:'text',required:true},{name:'reason', label: "Reason",type:'text',required:true},
  {name:'actor', label: "Actor",type:'relationship',relationTo:'users'}, {name:'serviceActor', label: "Service actor",type:'text'},
  {name:'occurredAt', label: "Occurred at",type:'date',required:true},{name:'enrollment', label: "Enrollment",type:'relationship',relationTo:'enrollments'},
],'toStatus')
// Audit is queried through the authorized workflow, never expanded through public relations.
StatusEvents.access!.read = () => false
export const waitlistCollections = [RegistrationPolicies,WaitlistConfigurations,Cohorts,WaitlistEntries,StatusEvents]
