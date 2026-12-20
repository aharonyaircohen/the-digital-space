import {APIError,type CollectionConfig} from 'payload'
import {enabledAdmin} from '../cms/admin.ts'
import {parseScreeningConfig} from '../landing/screening-config.ts'
const admin=({req}:{req:Parameters<typeof enabledAdmin>[0]})=>enabledAdmin(req)
export const OfferingPolicies:CollectionConfig={
 slug:'offering-policies',admin:{useAsTitle:'key',defaultColumns:['key','kind','approvedBy','publishedAt']},
 access:{read:admin,create:admin,update:()=>false,delete:()=>false},timestamps:false,
 fields:[
  {name:'key',type:'text',required:true,maxLength:128},
  {name:'kind',type:'select',required:true,options:['consent','screening']},
  {name:'snapshot',type:'json',required:true},
  {name:'approvalReference',type:'text',required:true,maxLength:254},
  {name:'approvedBy',type:'text',admin:{readOnly:true},access:{create:()=>false,update:()=>false}},
  {name:'publishedAt',type:'date',admin:{readOnly:true},access:{create:()=>false,update:()=>false}},
  {name:'createdAt',type:'date',admin:{readOnly:true},access:{create:()=>false,update:()=>false}},
 ],hooks:{beforeChange:[({data,req,operation})=>{
  if(operation!=='create'||!enabledAdmin(req))throw new APIError('Approved policy revisions are immutable',403)
  const snapshot=typeof data.snapshot==='string'?JSON.parse(data.snapshot):data.snapshot
  if(!data.approvalReference?.trim()||!snapshot||typeof snapshot!=='object')throw new APIError('Explicit approval evidence required',400)
  if(data.kind==='consent'&&['wording','wordingVersion','marketingWording','marketingWordingVersion'].some(k=>typeof snapshot[k]!=='string'||!snapshot[k].trim()))throw new APIError('Complete approved wording required',400)
  if(data.kind==='screening'){
   const parsed=parseScreeningConfig(JSON.stringify(snapshot))
   if(!parsed.ok||parsed.value.draft||parsed.value.version!==data.key)throw new APIError('Published matching screening revision required',400)
  }
  return {...data,snapshot,approvedBy:String(req.user!.id),publishedAt:new Date().toISOString(),createdAt:new Date().toISOString()}
 }]},
}
