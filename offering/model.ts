import {legacyRegistrationAccess} from '../waitlist/access.ts'
import type {Field} from 'payload'
import {enabledAdmin} from '../cms/admin.ts'
import {scheduleErrors, validGrowUrl} from './domain.ts'
const locked = {create: () => false, update: () => false}
export const offeringFields: Field[] = [
 {name:'commerce', type:'group', access:{read:({req}) => enabledAdmin(req)}, fields:[
  {name:'priceMinor',type:'number',min:1,max:9999999999,validate:(v:unknown)=> v == null || Number.isSafeInteger(v) || 'Integer minor units required'},
  {name:'currency',type:'select',defaultValue:'ILS',options:['ILS']},
  {name:'growPageUrl',type:'text',validate:(v:unknown)=> !v || validGrowUrl(v) || 'Approved Grow HTTPS host required'},
  {name:'growPageId',type:'text',maxLength:160},
  {name:'revision',type:'number',admin:{readOnly:true},access:locked},
  {name:'registrationMode',type:'select',access:{update:legacyRegistrationAccess},defaultValue:'closed',options:['closed','interest','open','scheduled']},
  {name:'opensAt',type:'date'}, {name:'closesAt',type:'date'},
  {name:'verificationPolicy',type:'select',defaultValue:'intentRequired',options:['legacyGrandfathered','intentRequired']},
  {name:'intentRequiredAt',type:'date',admin:{readOnly:true},access:locked},
  {name:'reconciled',type:'checkbox',defaultValue:false,admin:{readOnly:true},access:locked},
 ]},
 {name:'schedule',type:'group',validate:(v:unknown)=> scheduleErrors(v as Parameters<typeof scheduleErrors>[0]).join(', ') || true,fields:[
  {name:'datesAnnounced',type:'checkbox',defaultValue:false}, {name:'startsAt',type:'date'}, {name:'endsAt',type:'date'},
  {name:'introEveningAt',type:'date'}, {name:'introEveningCutoff',type:'date'}, {name:'timeZone',type:'text',defaultValue:'Asia/Jerusalem'},
 ]},
 {name:'landing',type:'group',fields:[
  {name:'enabled',type:'checkbox',defaultValue:false}, {name:'published',type:'checkbox',defaultValue:false},
  {name:'template',type:'select',defaultValue:'generic',options:['generic','legacyJourney']},
  {name:'heroTitle',type:'text'}, {name:'lead',type:'textarea'},
  {name:'sections',type:'json'}, {name:'faqs',type:'json'},
  {name:'hero',type:'upload',relationTo:'site-article-media'},
  {name:'seoTitle',type:'text'}, {name:'seoDescription',type:'textarea'}, {name:'shareImage',type:'upload',relationTo:'site-article-media'},
  {name:'consentRevision',type:'text',admin:{description:'Published approved revision key; evidence is immutable.'}},
  {name:'screeningPolicy',type:'text',admin:{description:'Published approved screening policy key, independent of learner surveys.'}},
  {name:'whatsAppUrl',type:'text',validate:(v:unknown)=> !v || (typeof v === 'string' && /^https:\/\/(?:chat\.whatsapp\.com|wa\.me)\/[a-zA-Z0-9]+$/.test(v)) || 'Approved WhatsApp URL required'},
 ]},
]
