import {APIError,type CollectionConfig,type Field,type CollectionSlug} from 'payload'
import {enabledAdmin} from '../cms/admin.ts'
const text=(name:string,label:string):Field=>({name,label,type:'text',...({state:{defaultValue:'draft'},deliveryType:{defaultValue:'recorded'},status:{defaultValue:'prepared'}}[name]||{})})
const number=(name:string,label:string):Field=>({name,label,type:'number',...(['revision','openingRevision'].includes(name)?{defaultValue:1,required:true}:{})})
const date=(name:string,label:string):Field=>({name,label,type:'date',...(name==='occurredAt'?{defaultValue:()=>new Date().toISOString(),required:true}:{})})
function evidence(slug:string,singular:string,plural:string,fields:Field[]):CollectionConfig {
 return {slug,labels:{singular,plural},admin:{group:'Waitlist conversion',useAsTitle:'id',defaultColumns:['id','createdAt']},
  access:{read:({req})=>enabledAdmin(req),create:()=>false,update:()=>false,delete:()=>false},
  hooks:{beforeOperation:[({operation,args,req})=>{
   if(!enabledAdmin(req))throw new APIError('Admin required',403)
   if(!['read','readByID','find','findByID','count','readDistinct'].includes(operation))throw new APIError('Use conversion commands',403)
   ;(args as {overrideAccess?:boolean}).overrideAccess=false;return args
  }],beforeChange:[()=>{throw new APIError('Use conversion commands',403)}],beforeDelete:[()=>{throw new APIError('Conversion evidence retained',403)}]},fields}
}
const relation=(name:string,label:string,relationTo:CollectionSlug):Field=>({name,label,type:'relationship',relationTo})
export const RegistrationOfferings=evidence('registration-offerings','Registration offering','Registration offerings',[
 relation('course','Course','courses'),relation('cohort','Cohort','course-cohorts'),text('deliveryType','Delivery type'),text('state','State'),{name:'priority',label:'Priority',type:'checkbox',defaultValue:true},number('capacity','Capacity'),number('recommendedMinimum','Recommended minimum'),number('revision','Revision'),number('openingRevision','Opening revision'),date('startsAt','Starts at'),date('expiresAt','Expires at'),date('publicOpenedAt','Public opened at'),{name:'draft',label:'Draft',type:'json'},
])
export const Invitations=evidence('waitlist-invitations','Priority invitation','Priority invitations',[
 relation('entry','Entry','course-waitlist-entries'),relation('offering','Offering','registration-offerings'),number('openingRevision','Opening revision'),date('expiresAt','Expires at'),text('status','Status'),relation('learner','Learner','users'),
])
export const Dispatches=evidence('conversion-dispatches','Conversion dispatch','Conversion dispatches',[
 relation('offering','Offering','registration-offerings'),number('openingRevision','Opening revision'),text('kind','Kind'),text('status','Status'),{name:'snapshot',label:'Snapshot',type:'json'},text('digest','Digest'),relation('approvedBy','Approved by','users'),date('approvedAt','Approved at'),
])
export const Journal=evidence('conversion-journal','Conversion journal event','Conversion journal',[
 relation('offering','Offering','registration-offerings'),text('kind','Kind'),text('actor','Actor'),text('commandId','Command ID'),{name:'details',label:'Details',type:'json'},date('occurredAt','Occurred at'),
])
export const conversionCollections=[RegistrationOfferings,Invitations,Dispatches,Journal]
