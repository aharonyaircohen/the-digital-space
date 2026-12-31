import {APIError,type CollectionConfig} from 'payload'
import {enabledAdmin} from '../cms/admin.ts'
import {parseScreeningConfig} from '../landing/screening-config.ts'
const admin=({req}:{req:Parameters<typeof enabledAdmin>[0]})=>enabledAdmin(req)
export const OfferingPolicies:CollectionConfig={
 slug:'offering-policies', labels: {singular:"Offering policy", plural:"Offering policies"},admin:{useAsTitle:'key',defaultColumns:['key','kind','approvedBy','publishedAt']},
 access:{read:admin,create:admin,update:()=>false,delete:()=>false},timestamps:false,
 fields:[
  {name:'key', label: "Key",type:'text',required:true,maxLength:128},
  {name:'kind', label: "Kind",type:'select',required:true,options:[{value:'consent',label:"Consent"},{value:'screening',label:"Screening"}]},
  {name:'snapshot', label: "Snapshot",type:'json',required:true,admin:{description:'Consent: wording is the full body; optional checkboxLabel supplies a separate required checkbox label. Publish a new approved revision to change either.'}},
  {name:'approvalReference', label: "Approval reference",type:'text',required:true,maxLength:254},
  {name:'approvedBy', label: "Approved by",type:'text',admin:{readOnly:true},access:{create:()=>false,update:()=>false}},
  {name:'publishedAt', label: "Published at",type:'date',admin:{readOnly:true},access:{create:()=>false,update:()=>false}},
  {name:'createdAt', label: "Created at",type:'date',admin:{readOnly:true},access:{create:()=>false,update:()=>false}},
 ],hooks:{beforeChange:[({data,req,operation})=>{
  if(operation!=='create'||!enabledAdmin(req))throw new APIError('Approved policy revisions are immutable',403)
  const snapshot=typeof data.snapshot==='string'?JSON.parse(data.snapshot):data.snapshot
  if(!data.approvalReference?.trim()||!snapshot||typeof snapshot!=='object')throw new APIError('Explicit approval evidence required',400)
  if(data.kind==='consent'&&['wording','wordingVersion','marketingWording','marketingWordingVersion'].some(k=>typeof snapshot[k]!=='string'||!snapshot[k].trim()))throw new APIError('Complete approved wording required',400)
  if(data.kind==='consent' && snapshot.checkboxLabel!==undefined && typeof snapshot.checkboxLabel!=='string')throw new APIError('Checkbox label must be text',400)
  if(data.kind==='screening'){
   const parsed=parseScreeningConfig(JSON.stringify(snapshot))
   if(!parsed.ok||parsed.value.draft||parsed.value.version!==data.key)throw new APIError('Published matching screening revision required',400)
  }
  return {...data,snapshot,approvedBy:String(req.user!.id),publishedAt:new Date().toISOString(),createdAt:new Date().toISOString()}
 }]},
}
