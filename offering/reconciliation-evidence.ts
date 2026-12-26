import {isDeepStrictEqual} from 'node:util'
import {decimalToMinor} from './domain.ts'
import {reconciliationManifest} from './approved-manifests.ts'
import type {approvedManifest} from './approved-manifests.ts'
import type {Reconciliation} from './store.ts'

type Failure={ok:false;code:'evidence_required'|'evidence_conflict';reason:'repeat'|'missing'|'price'|'candidate'|'hashes'}
const object=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value)
/** Shared evidence boundary; only explicit captured JSON null can use reviewed pricing. */
export function reconciliationEvidence(courseId:number,reconciled:unknown,journal:Record<string,unknown>|null,candidate:Reconciliation|undefined,reviewed:Awaited<ReturnType<typeof approvedManifest>>,requireReviewed=false):Failure|{ok:true;manifest:Reconciliation} {
 const fail=(code:Failure['code'],reason:Failure['reason']):Failure=>({ok:false,code,reason})
 if(journal?.reconciliation)return fail('evidence_conflict','repeat')
 if(!journal||(requireReviewed&&!reviewed)||!candidate)return fail('evidence_required','missing')
 const prices=journal.prices
 if(!object(prices)||!Object.hasOwn(prices,'verification'))return fail('evidence_conflict','price')
 let manifest=candidate
 if(prices.verification===null) {
  if(!reviewed)return fail('evidence_required','missing')
  const parsed=reconciliationManifest.safeParse(candidate)
  if(reconciled===true||!parsed.success||parsed.data.courseId!==courseId||!isDeepStrictEqual(parsed.data,reviewed.manifest))return fail('evidence_conflict','candidate')
  manifest=reviewed.manifest
 } else if(decimalToMinor(prices.verification)===null)return fail('evidence_conflict','price')
 // Null projections must match explicit captured nulls on every price path.
 if(manifest.growPageId===null&&(manifest.policy!=='legacyGrandfathered'||!object(journal.original_course)||!Object.hasOwn(journal.original_course,'grow_page_id')||journal.original_course.grow_page_id!==null))return fail('evidence_conflict','candidate')
 if(manifest.effectiveConfig===null&&(manifest.policy!=='legacyGrandfathered'||!Object.hasOwn(journal,'original_effective_config')||journal.original_effective_config!==null))return fail('evidence_conflict','candidate')
 const hashes=journal.hashes
 if(!object(hashes)||['verification','landing','journey'].some(key=>typeof hashes[key]!=='string'||hashes[key]!==manifest.hashes[key]))return fail('evidence_conflict','hashes')
 return {ok:true,manifest}
}
