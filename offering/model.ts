import {legacyRegistrationAccess} from '../waitlist/access.ts'
import type {Field} from 'payload'
import {enabledAdmin} from '../cms/admin.ts'
import {scheduleErrors, validGrowUrl} from './domain.ts'
const locked = {create: () => false, update: () => false}
export const offeringFields: Field[] = [
 {name:'commerce', label: "Commerce", type:'group', access:{read:({req}) => enabledAdmin(req)}, fields:[
  {name:'priceMinor', label: "Price (minor units)",type:'number',min:1,max:9999999999,validate:(v:unknown)=> v == null || Number.isSafeInteger(v) || 'Integer minor units required'},
  {name:'currency', label: "Currency",type:'select',defaultValue:'ILS',options:[{value:'ILS',label:"ILS"}]},
  {name:'growPageUrl', label: "Grow page URL",type:'text',validate:(v:unknown)=> !v || validGrowUrl(v) || 'Approved Grow HTTPS host required'},
  {name:'growPageId', label: "Grow page ID",type:'text',maxLength:160},
  {name:'revision', label: "Revision",type:'number',admin:{readOnly:true},access:locked},
  {name:'registrationMode', label: "Registration mode",type:'select',access:{update:legacyRegistrationAccess},defaultValue:'closed',options:[{value:'closed',label:"Closed"},{value:'interest',label:"Interest form"},{value:'open',label:"Open"},{value:'scheduled',label:"Scheduled"}]},
  {name:'opensAt', label: "Opens at",type:'date'}, {name:'closesAt', label: "Closes at",type:'date'},
  {name:'verificationPolicy', label: "Verification policy",type:'select',defaultValue:'intentRequired',options:[{value:'legacyGrandfathered',label:"Legacy exemption"},{value:'intentRequired',label:"Checkout intent required"}]},
  {name:'intentRequiredAt', label: "Intent required since",type:'date',admin:{readOnly:true},access:locked},
  {name:'reconciled', label: "Reconciled",type:'checkbox',defaultValue:false,admin:{readOnly:true},access:locked},
 ]},
 {name:'schedule', label: "Schedule",type:'group',validate:(v:unknown)=> scheduleErrors(v as Parameters<typeof scheduleErrors>[0]).join(', ') || true,fields:[
  {name:'paymentRequiresDates', label: "Require announced dates before payment",type:'checkbox',defaultValue:false,admin:{description:'Blocks checkout until dates are announced and a valid start is configured. Leave off for legacy or self-paced courses.'}},
  {name:'datesAnnounced', label: "Dates announced",type:'checkbox',defaultValue:false}, {name:'startsAt', label: "Starts at",type:'date'}, {name:'endsAt', label: "Ends at",type:'date'},
  {name:'introEveningAt', label: "Introductory evening at",type:'date'}, {name:'introEveningCutoff', label: "Introductory evening cutoff",type:'date'}, {name:'timeZone', label: "Time zone",type:'text',defaultValue:'Asia/Jerusalem'},
 ]},
 {name:'landing', label: "Landing",type:'group',fields:[
  {name:'enabled', label: "Enabled",type:'checkbox',defaultValue:false}, {name:'published', label: "Published",type:'checkbox',defaultValue:false},
  {name:'template', label: "Template",type:'select',admin:{hidden:true},defaultValue:'generic',options:[{value:'generic',label:"Generic"},{value:'legacyJourney',label:"Legacy journey"}]},
  {name:'heroTitle', label: "Hero title",type:'text'}, {name:'lead', label: "Lead text",type:'textarea'},
  {name:'sections', label: "Sections",type:'json'}, {name:'faqs', label: "FAQs",type:'json'},
  {name:'hero', label: "Hero image",type:'upload',relationTo:'site-article-media'},
  {name:'seoTitle', label: "SEO title",type:'text'}, {name:'seoDescription', label: "SEO description",type:'textarea'}, {name:'shareImage', label: "Share image",type:'upload',relationTo:'site-article-media'},
  {name:'consentRevision', label: "Consent revision",type:'text',admin:{description:'Published approved revision key; evidence is immutable.'}},
  {name:'screeningPolicy', label: "Screening policy",type:'text',admin:{description:'Published approved screening policy key, independent of learner surveys.'}},
  {name:'whatsAppUrl', label: "Whats app URL",type:'text',validate:(v:unknown)=> !v || (typeof v === 'string' && /^https:\/\/(?:chat\.whatsapp\.com|wa\.me)\/[a-zA-Z0-9]+$/.test(v)) || 'Approved WhatsApp URL required'},
 ]},
]
